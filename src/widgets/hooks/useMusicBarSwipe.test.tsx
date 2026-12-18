/**
 * 播放条横滑切歌：手势识别本身在 jest 里跑不了，这里截下交给 RNGH 的回调直接驱动，
 * 动画改成手动结束。核心不变量：过渡中任何一步，屏上那一格显示的歌都不会跳成别的歌，也不会露出空格
 */
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useMusicBarSwipe } from './useMusicBarSwipe';

import type { MusicItem } from '@/types';

type Handler = (e: Record<string, unknown>) => void;
interface PanConfig {
    onActivate: () => void;
    onUpdate: Handler;
    onDeactivate: Handler;
    onFinalize: () => void;
}
interface Shared {
    value: number;
}

const mockPan: { config?: PanConfig } = {};
/** 进行中的 withTiming：结束时把 target 写成 to */
const mockTiming: { target?: Shared; to?: number } = {};
let mockQueue: MusicItem[] = [];
/** 置上时 useAdjacentMusic 直接返回它（模拟 UI 线程已判定可切、JS 侧邻格却没了的竞态） */
let mockAdjacentOverride: {
    prev: MusicItem | null;
    next: MusicItem | null;
} | null = null;
const mockSkipNext = jest.fn<Promise<void>, []>();
const mockSkipPrev = jest.fn<Promise<void>, []>();

jest.mock('react-native-gesture-handler', () => ({
    usePanGesture: (config: PanConfig) => {
        mockPan.config = config;
        return config;
    },
}));
jest.mock('react-native-reanimated', () => {
    const { useRef } = jest.requireActual('react');
    /** withTiming 的返回值：赋给共享值时不立即生效，等 finishAnimation */
    class Timing {
        readonly to: number;
        constructor(target: number) {
            this.to = target;
        }
    }
    function shared(initial: unknown) {
        let v = initial;
        const sv = {
            get value() {
                return v;
            },
            set value(next: unknown) {
                if (next instanceof Timing) {
                    mockTiming.target = sv as Shared;
                    mockTiming.to = next.to;
                    return;
                }
                // 直接赋值会打断进行中的动画
                if (mockTiming.target === (sv as Shared)) {
                    mockTiming.target = undefined;
                }
                v = next;
            },
        };
        return sv;
    }
    return {
        Easing: { out: (f: unknown) => f, cubic: (x: number) => x },
        // 平移不经 React 重渲：每次读样式时现求值
        useAnimatedStyle: (fn: () => { transform: unknown }) => ({
            get transform() {
                return fn().transform;
            },
        }),
        useSharedValue: (value: unknown) => useRef(shared(value)).current,
        withSpring: (value: number) => value,
        withTiming: (value: number) => new Timing(value),
    };
});
// 只用到格间留白；整包 design 会在加载时调用 mock 里没有的 Easing 方法
jest.mock('@/design', () => ({ space: { xl: 24 } }));
jest.mock('react-native-worklets', () => ({
    scheduleOnRN: (fn: (...args: unknown[]) => void, ...args: unknown[]) =>
        fn(...args),
    scheduleOnUI: (fn: () => void) => fn(),
}));
/** 环绕取前后两首（规则本身在 core/player 的 queue.adjacent.test 里测） */
function mockAdjacent(pivot: MusicItem | null) {
    if (mockAdjacentOverride) {
        return mockAdjacentOverride;
    }
    const n = mockQueue.length;
    const i = pivot ? mockQueue.findIndex(m => m.id === pivot.id) : -1;
    if (n < 2 || i < 0) {
        return { prev: null, next: null };
    }
    return {
        prev: mockQueue[(i - 1 + n) % n] ?? null,
        next: mockQueue[(i + 1) % n] ?? null,
    };
}

jest.mock('@/core/player', () => {
    const { useMemo } = jest.requireActual('react');
    return {
        player: {
            skipToNext: () => mockSkipNext(),
            skipToPrevious: () => mockSkipPrev(),
        },
        useAdjacentMusic: (pivot: MusicItem | null) =>
            useMemo(() => mockAdjacent(pivot), [pivot]),
    };
});

function song(id: string): MusicItem {
    return { platform: 'p', id, title: id } as MusicItem;
}

const [a, b, c, d] = ['a', 'b', 'c', 'd'].map(song) as [
    MusicItem,
    MusicItem,
    MusicItem,
    MusicItem,
];

const WIDTH = 300;
const GAP = 24;
const PITCH = WIDTH + GAP;

let latest!: ReturnType<typeof useMusicBarSwipe>;
let renderer!: ReactTestRenderer;

function Harness({ current }: { current: MusicItem | null }) {
    latest = useMusicBarSwipe(current);
    return null;
}

function mount(current: MusicItem | null) {
    act(() => {
        renderer = create(<Harness current={current} />);
    });
    act(() => {
        latest.onMainLayout({
            nativeEvent: { layout: { width: WIDTH } },
        } as never);
    });
}

function setCurrent(current: MusicItem | null) {
    act(() => {
        renderer.update(<Harness current={current} />);
    });
}

/** 轨道当前平移量 */
function offset(): number {
    const style = latest.trackStyle as unknown as {
        transform: [{ translateX: number }];
    };
    return style.transform[0].translateX;
}

/** 平移对齐到整格时屏上那一格的歌（第 slot 格在 slot × 格宽处）；落在没有内容的格位 = 空白 */
function visible(): string {
    const slot = Math.round(-offset() / PITCH);
    const p = latest.panes;
    const item =
        slot === latest.base
            ? p?.center
            : slot === latest.base - 1
            ? p?.prev
            : slot === latest.base + 1
            ? p?.next
            : null;
    return item?.id ?? 'BLANK';
}

/** 拖到 dx 并松手；可指定松手速度 */
async function swipe(dx: number, vx = 0, vy = 0) {
    const pan = mockPan.config!;
    // 异步 act：切歌命令结算（finally）也在 act 内跑完
    await act(async () => {
        pan.onActivate();
        pan.onUpdate({ translationX: dx });
        pan.onDeactivate({
            canceled: false,
            translationX: dx,
            velocityX: vx,
            velocityY: vy,
        });
        pan.onFinalize();
    });
}

/** 滑入动画播完 */
function finishAnimation() {
    const { target, to } = mockTiming;
    mockTiming.target = undefined;
    if (target && to !== undefined) {
        target.value = to;
    }
}

function names() {
    const p = latest.panes;
    return p && [p.prev?.id ?? null, p.center.id, p.next?.id ?? null];
}

/** 可从外面结算的切歌命令 */
function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>(r => {
        resolve = r;
    });
    return { promise, resolve };
}

beforeEach(() => {
    mockQueue = [a, b, c, d];
    mockAdjacentOverride = null;
    // 默认切歌一直在途：真实播放器里命令结束时当前曲已经发布，测试里由 setCurrent 手动模拟
    mockSkipNext.mockReset().mockReturnValue(new Promise(() => {}));
    mockSkipPrev.mockReset().mockReturnValue(new Promise(() => {}));
    mockTiming.target = undefined;
    mockTiming.to = undefined;
});

describe('判定', () => {
    it('三格是当前曲与它在队列里的前后两首', () => {
        mount(b);
        expect(names()).toEqual(['a', 'b', 'c']);
        expect(visible()).toBe('b');
        expect(latest.canSkip).toBe(true);
    });

    it('左滑过阈值：切下一首，滑到下一格', async () => {
        mount(b);
        await swipe(-100);
        expect(mockSkipNext).toHaveBeenCalledTimes(1);
        finishAnimation();
        expect(visible()).toBe('c');
        expect(offset()).toBe(-PITCH);
    });

    it('右滑过阈值：切上一首', async () => {
        mount(b);
        await swipe(100);
        expect(mockSkipPrev).toHaveBeenCalledTimes(1);
        finishAnimation();
        expect(visible()).toBe('a');
    });

    it('距离不够但甩得快也算', async () => {
        mount(b);
        await swipe(-30, -900);
        expect(mockSkipNext).toHaveBeenCalledTimes(1);
    });

    it('松手那一帧的位移没经过 onUpdate（Android 快甩）：按松手事件判定', async () => {
        mount(b);
        await act(async () => {
            mockPan.config!.onActivate();
            mockPan.config!.onUpdate({ translationX: 0 });
            mockPan.config!.onDeactivate({
                canceled: false,
                translationX: -30,
                velocityX: -900,
                velocityY: 0,
            });
            mockPan.config!.onFinalize();
        });
        expect(mockSkipNext).toHaveBeenCalledTimes(1);
        finishAnimation();
        expect(visible()).toBe('c');
    });

    it('距离不够、速度也不够：回弹不切', async () => {
        mount(b);
        await swipe(-40, -100);
        expect(mockSkipNext).not.toHaveBeenCalled();
        expect(offset()).toBe(0);
    });

    it('拖过阈值后往回甩：放弃', async () => {
        mount(b);
        await swipe(-120, 900);
        expect(mockSkipNext).not.toHaveBeenCalled();
        expect(mockSkipPrev).not.toHaveBeenCalled();
        expect(offset()).toBe(0);
    });

    it('竖向速度占优：不切', async () => {
        mount(b);
        await swipe(-100, -300, 600);
        expect(mockSkipNext).not.toHaveBeenCalled();
    });

    it('跟手平移不超过一格', () => {
        mount(b);
        act(() => {
            mockPan.config!.onActivate();
            mockPan.config!.onUpdate({ translationX: -900 });
        });
        expect(offset()).toBe(-PITCH);
    });

    it('队列只有一首：强阻尼跟手、松手回弹，不切歌', async () => {
        mockQueue = [a];
        mount(a);
        expect(names()).toEqual([null, 'a', null]);
        expect(latest.canSkip).toBe(false);
        act(() => {
            mockPan.config!.onActivate();
            mockPan.config!.onUpdate({ translationX: -100 });
        });
        expect(offset()).toBeCloseTo(-15);
        await swipe(-100, -900);
        expect(mockSkipNext).not.toHaveBeenCalled();
        expect(offset()).toBe(0);
    });
});

describe('过渡不跳歌', () => {
    it('松手瞬间与动画结束：屏上那一格始终是对的歌', async () => {
        mount(b);
        act(() => {
            mockPan.config!.onActivate();
            mockPan.config!.onUpdate({ translationX: -100 });
        });
        expect(visible()).toBe('b');
        await act(async () => {
            mockPan.config!.onDeactivate({
                canceled: false,
                translationX: -100,
                velocityX: 0,
                velocityY: 0,
            });
            mockPan.config!.onFinalize();
        });
        // 已提交：格位 +1 与偏移补回一格相抵，平移量不变
        expect(offset()).toBe(-100);
        expect(visible()).toBe('b');
        // 播放器切好、当前曲已变，动画还没播完：画面不动
        setCurrent(c);
        expect(offset()).toBe(-100);
        expect(visible()).toBe('b');
        finishAnimation();
        expect(visible()).toBe('c');
        expect(names()).toEqual(['b', 'c', 'd']);
    });

    it('同一首歌切歌前后在同一格位（可作 key，封面不重载）', async () => {
        mount(b);
        const nextSlot = latest.base + 1;
        await swipe(-100);
        setCurrent(c);
        finishAnimation();
        expect(latest.base).toBe(nextSlot);
        expect(latest.panes?.center).toBe(c);
    });

    it('动画途中再抓住：从当时的位置接着跟手，再切一首', async () => {
        mount(b);
        await swipe(-100);
        // 动画没播完就再抓住：此刻偏移还剩 224（相对新格位），再左拖 400 → -176，过阈值
        await swipe(-400);
        expect(mockSkipNext).toHaveBeenCalledTimes(2);
        finishAnimation();
        expect(visible()).toBe('d');
    });

    it('动画途中只是点一下（手势没激活）：不打断滑入', async () => {
        mount(b);
        await swipe(-100);
        const target = mockTiming.target;
        act(() => mockPan.config!.onFinalize());
        expect(mockTiming.target).toBe(target);
        finishAnimation();
        expect(visible()).toBe('c');
    });

    it('当前曲是补全过封面的对象：切走后滑出的那一格仍用它，不退回队列快照', async () => {
        const enriched = { ...b, artwork: 'cover-x' } as MusicItem;
        mount(enriched);
        expect(latest.panes?.center).toBe(enriched);
        await swipe(-100);
        // 切歌在途：中格是 c，滑出的上一格是补全过的 b
        expect(latest.panes?.prev).toBe(enriched);
        // 播放器切好、动画还没播完：上一格仍是补全过的 b
        setCurrent(c);
        expect(latest.panes?.prev).toBe(enriched);
        finishAnimation();
        expect(visible()).toBe('c');
    });

    it('滑到队尾的下一首会环绕到队首', async () => {
        mount(d);
        expect(names()).toEqual(['c', 'd', 'a']);
        await swipe(-100);
        setCurrent(a);
        finishAnimation();
        expect(visible()).toBe('a');
        expect(names()).toEqual(['d', 'a', 'b']);
    });

    it('来回切：上一首、下一首交替', async () => {
        mount(b);
        await swipe(100);
        finishAnimation();
        setCurrent(a);
        expect(visible()).toBe('a');
        await swipe(-100);
        finishAnimation();
        setCurrent(b);
        expect(visible()).toBe('b');
        expect(offset()).toBe(0);
    });
});

describe('切歌在途（网络卡）', () => {
    it('切歌迟迟不落地：先显示将切到的那首，并能接着再滑', async () => {
        const first = deferred();
        const second = deferred();
        mockSkipNext
            .mockReturnValueOnce(first.promise)
            .mockReturnValueOnce(second.promise);
        mount(b);

        await swipe(-100);
        finishAnimation();
        // 当前曲还是 b，画面已经以 c 为中心
        expect(visible()).toBe('c');
        expect(names()).toEqual(['b', 'c', 'd']);

        await swipe(-100);
        finishAnimation();
        expect(mockSkipNext).toHaveBeenCalledTimes(2);
        expect(visible()).toBe('d');

        // 第一条落地：还有一条在途，画面不动
        setCurrent(c);
        await act(async () => first.resolve());
        expect(visible()).toBe('d');

        // 全部落地：回到播放器的真实当前曲
        setCurrent(d);
        await act(async () => second.resolve());
        expect(visible()).toBe('d');
        expect(latest.panes?.center).toBe(d);
    });

    it('切歌没成功（当前曲没变）：结束后回到原曲', async () => {
        const pending = deferred();
        mockSkipNext.mockReturnValueOnce(pending.promise);
        mount(b);
        await swipe(-100);
        finishAnimation();
        expect(visible()).toBe('c');
        await act(async () => pending.resolve());
        expect(visible()).toBe('b');
        expect(names()).toEqual(['a', 'b', 'c']);
    });

    it('切歌命令抛错也会结束在途', async () => {
        mockSkipNext.mockRejectedValueOnce(new Error('boom'));
        mount(b);
        await swipe(-100);
        finishAnimation();
        await act(async () => undefined);
        expect(visible()).toBe('b');
    });
});

describe('其它', () => {
    it('没有当前曲：不出三格', () => {
        mount(null);
        expect(latest.panes).toBeNull();
    });

    it('队列缩到一首后：不再切歌', async () => {
        mount(b);
        mockQueue = [b];
        setCurrent({ ...b });
        await swipe(-100, -900);
        expect(mockSkipNext).not.toHaveBeenCalled();
        expect(offset()).toBe(0);
    });

    it('JS 侧拿不到目标（松手瞬间邻格没了）：退回原格位，不切歌', async () => {
        mockAdjacentOverride = { prev: null, next: c };
        mount(b);
        await swipe(100);
        expect(mockSkipPrev).not.toHaveBeenCalled();
        expect(latest.base).toBe(0);
        expect(offset()).toBe(0);
        expect(visible()).toBe('b');
    });

    it('外部切歌（通知栏 / 自动播下一首）：原地换内容，不滑动', () => {
        mount(b);
        setCurrent(c);
        expect(offset()).toBe(0);
        expect(visible()).toBe('c');
        expect(names()).toEqual(['b', 'c', 'd']);
    });
});
