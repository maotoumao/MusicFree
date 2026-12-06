/**
 * 歌词行的分块与选型：每行用哪种渲染、当前行变化时哪些块重渲染、换成整行渲染的行要不要淡入
 */
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { FADE_OUT_LINGER_MS } from '../hooks/useAnimatedLines';
import { chunkOf, LYRIC_CHUNK_SIZE } from '../lib/lyricChunks';
import { planClockedWindow, type ClockedWindow } from '../lib/lyricTiming';

import { LyricLines } from './LyricLines';

import type { LyricLine } from '@/types';
import type { SharedValue } from 'react-native-reanimated';

type Kind = 'clocked' | 'plain' | 'static';

interface LineRender {
    kind: Kind;
    index: number;
    active: boolean;
    fadeIn: boolean | undefined;
    dimColor: string;
    attached: boolean;
}

// 每次渲染记一笔；三种行组件都不带 memo，所以「这一块重渲染了」= 块里每一行都多一笔
const mockRenders: LineRender[] = [];

jest.mock('./LyricLineView', () => {
    const make = (kind: string) =>
        function MockLine(props: Record<string, unknown>) {
            mockRenders.push({ ...props, kind } as unknown as LineRender);
            return null;
        };
    return {
        ClockedLyricLine: make('clocked'),
        PlainLyricLine: make('plain'),
        StaticLyricLine: make('static'),
    };
});
jest.mock('@/design', () => ({ duration: { base: 250 } }));

const SIZE = LYRIC_CHUNK_SIZE;
const DIM = '#aaa';
const BACKGROUND_DIM = '#777';

const shared = {
    clock: { value: 0 } as SharedValue<number>,
    showTranslation: false,
    showRomanization: false,
    dimColor: DIM,
    activeColor: '#f80',
    backgroundDimColor: BACKGROUND_DIM,
    backgroundActiveColor: '#c60',
    sizes: {
        main: { fontSize: 17, lineHeight: 24 },
        romanization: { fontSize: 15, lineHeight: 21 },
        background: { fontSize: 15, lineHeight: 21 },
        backgroundRomanization: { fontSize: 13, lineHeight: 18 },
    },
    onLineLayout: () => {},
    onChunkLayout: () => {},
};

function makeLines(count: number): LyricLine[] {
    return Array.from({ length: count }, (_, i) => ({
        time: i,
        text: `第 ${i} 行`,
    }));
}

let renderer!: ReactTestRenderer;

function element(
    lines: LyricLine[],
    activeIndex: number,
    clockedWindow: ClockedWindow | null = null,
    overrides: Partial<typeof shared> = {},
) {
    return (
        <LyricLines
            {...shared}
            {...overrides}
            lines={lines}
            activeIndex={activeIndex}
            clockedWindow={clockedWindow}
        />
    );
}

function mount(...args: Parameters<typeof element>) {
    act(() => {
        renderer = create(element(...args));
    });
}

function update(...args: Parameters<typeof element>) {
    act(() => renderer.update(element(...args)));
}

/** 每一行此刻的渲染（取最后一笔） */
const current = new Map<number, LineRender>();

/** 把上次调用以来的渲染记录并进 current，返回这期间重渲染过的块号（升序） */
function settle(): number[] {
    const chunks = new Set<number>();
    for (const render of mockRenders) {
        current.set(render.index, render);
        chunks.add(chunkOf(render.index));
    }
    mockRenders.length = 0;
    return [...chunks].sort((a, b) => a - b);
}

/** 用某种渲染的行号（升序） */
function linesOf(kind: Kind): number[] {
    return [...current.values()]
        .filter(render => render.kind === kind)
        .map(render => render.index)
        .sort((a, b) => a - b);
}

function chunkViews() {
    const tree = renderer.toJSON();
    return (Array.isArray(tree) ? tree : tree ? [tree] : []) as unknown as {
        type: string;
        props: {
            collapsable?: boolean;
            style?: unknown;
            onLayout: (event: unknown) => void;
        };
    }[];
}

beforeEach(() => {
    jest.useFakeTimers();
    mockRenders.length = 0;
    current.clear();
});

afterEach(() => {
    act(() => renderer.unmount());
    jest.useRealTimers();
});

describe('分块', () => {
    it('每 LYRIC_CHUNK_SIZE 行一块，每行恰好渲染一次；块不带样式、不被拍平', () => {
        const count = SIZE * 3 + 8;
        mount(makeLines(count), 10);
        expect(settle()).toEqual([0, 1, 2, 3]);
        expect([...current.keys()].sort((a, b) => a - b)).toEqual(
            Array.from({ length: count }, (_, i) => i),
        );
        const views = chunkViews();
        expect(views).toHaveLength(4);
        for (const view of views) {
            expect(view.type).toBe('View');
            expect(view.props.style).toBeUndefined();
            expect(view.props.collapsable).toBe(false);
        }
    });

    it('空歌词：一块也没有；单行歌词：一块一行', () => {
        mount([], -1);
        expect(chunkViews()).toHaveLength(0);
        update(makeLines(1), 0);
        expect(chunkViews()).toHaveLength(1);
        settle();
        expect(linesOf('plain')).toEqual([0]);
    });

    it('块的布局回调带上块号与块的 y', () => {
        const onChunkLayout = jest.fn();
        mount(makeLines(SIZE * 2), -1, null, { onChunkLayout });
        const event = { nativeEvent: { layout: { y: 3372, height: 3072 } } };
        chunkViews()[1]?.props.onLayout(event);
        expect(onChunkLayout).toHaveBeenCalledWith(1, 3372);
    });

    it('行拿到的是全曲行号；背景行用背景色、贴上一行（首行除外）', () => {
        const lines = makeLines(SIZE + 2);
        lines[0] = { time: 0, text: '和声', isBackground: true };
        lines[SIZE] = { time: SIZE, text: '和声', isBackground: true };
        mount(lines, -1);
        settle();
        expect(current.get(0)).toMatchObject({
            dimColor: BACKGROUND_DIM,
            attached: false,
        });
        // 块首的背景行照样贴着上一块的末行
        expect(current.get(SIZE)).toMatchObject({
            dimColor: BACKGROUND_DIM,
            attached: true,
        });
        expect(current.get(SIZE + 1)).toMatchObject({
            dimColor: DIM,
            attached: false,
        });
    });
});

describe('每行用哪种渲染（不带结构化信息的歌词）', () => {
    const lines = makeLines(SIZE * 3 + 8);

    it('当前行附近是整行渲染，其余全是静态行', () => {
        mount(lines, 10);
        settle();
        expect(linesOf('plain')).toEqual([8, 9, 10, 11, 12]);
        expect(linesOf('clocked')).toEqual([]);
        expect(linesOf('static')).toHaveLength(lines.length - 5);
        expect(current.get(10)?.active).toBe(true);
        expect(current.get(11)?.active).toBe(false);
    });

    it('没有当前行（纯文本歌词）：全部是静态行', () => {
        mount(lines, -1);
        settle();
        expect(linesOf('static')).toHaveLength(lines.length);
    });

    it('动画行跨块边界：两块各管各的', () => {
        mount(lines, SIZE);
        settle();
        expect(linesOf('plain')).toEqual([
            SIZE - 2,
            SIZE - 1,
            SIZE,
            SIZE + 1,
            SIZE + 2,
        ]);
    });

    it('跳转：原来的当前行留着整行渲染，淡出走完才降成静态行', () => {
        mount(lines, 10);
        update(lines, SIZE * 2 + 5);
        settle();
        const around = [0, 1, 2, 3, 4].map(i => SIZE * 2 + 3 + i);
        expect(linesOf('plain')).toEqual([10, ...around]);
        expect(current.get(10)?.active).toBe(false);
        act(() => {
            jest.advanceTimersByTime(FADE_OUT_LINGER_MS);
        });
        settle();
        expect(linesOf('plain')).toEqual(around);
    });

    it('同一次提交里歌词原地换了一份 + 跳行：原来的当前行不被截断，淡出走完才降级', () => {
        mount(lines, 10);
        settle();
        const replaced = makeLines(lines.length);
        update(replaced, SIZE * 2 + 5);
        // 歌词引用变了：所有块都重渲染
        expect(settle()).toEqual([0, 1, 2, 3]);
        const around = [0, 1, 2, 3, 4].map(i => SIZE * 2 + 3 + i);
        expect(linesOf('plain')).toEqual([10, ...around]);
        expect(current.get(10)).toMatchObject({ kind: 'plain', active: false });
        act(() => {
            jest.advanceTimersByTime(FADE_OUT_LINGER_MS);
        });
        expect(settle()).toEqual([0]);
        expect(linesOf('plain')).toEqual(around);
    });

    it('歌词原地换了一份、当前行没变：还在淡出的行留着', () => {
        mount(lines, 10);
        update(lines, 100);
        update(makeLines(lines.length), 100);
        settle();
        expect(linesOf('plain')).toEqual([10, 98, 99, 100, 101, 102]);
    });

    it('快速连跳 A→B→C：A、B 都留到各自淡出走完', () => {
        mount(lines, 10);
        update(lines, 100);
        act(() => {
            jest.advanceTimersByTime(100);
        });
        update(lines, 180);
        settle();
        expect(linesOf('plain')).toEqual([10, 100, 178, 179, 180, 181, 182]);
        act(() => {
            jest.advanceTimersByTime(FADE_OUT_LINGER_MS - 100);
        });
        settle();
        expect(linesOf('plain')).toEqual([100, 178, 179, 180, 181, 182]);
        act(() => {
            jest.advanceTimersByTime(100);
        });
        settle();
        expect(linesOf('plain')).toEqual([178, 179, 180, 181, 182]);
    });
});

describe('挂载时要不要淡入（fadeIn）', () => {
    const lines = makeLines(SIZE * 3);

    it('随列表首次渲染挂载的行：不淡入（打开页面当前行直接高亮）', () => {
        mount(lines, 10);
        settle();
        for (const index of [8, 9, 10, 11, 12]) {
            expect(current.get(index)?.fadeIn).toBe(false);
        }
    });

    it('之后才从静态行换过来的行：淡入——跳转的目标行、新进当前行附近的行', () => {
        mount(lines, 10);
        settle();
        update(lines, 11);
        settle();
        expect(current.get(13)).toMatchObject({ kind: 'plain', fadeIn: true });
        update(lines, 150);
        settle();
        expect(current.get(150)).toMatchObject({
            kind: 'plain',
            active: true,
            fadeIn: true,
        });
    });

    it('首次渲染时没有当前行、之后才有：首行淡入', () => {
        mount(lines, -1);
        settle();
        update(lines, 0);
        settle();
        expect(current.get(0)).toMatchObject({
            kind: 'plain',
            active: true,
            fadeIn: true,
        });
    });

    it('列表重挂（切歌 / 重新加载歌词）：又是首次渲染，不淡入', () => {
        mount(lines, 10);
        update(lines, 150);
        act(() => renderer.unmount());
        settle();
        mount(lines, 150);
        settle();
        expect(current.get(150)).toMatchObject({
            kind: 'plain',
            active: true,
            fadeIn: false,
        });
    });
});

describe('时钟窗口（带结构化信息的歌词）', () => {
    const lines: LyricLine[] = makeLines(SIZE * 3).map(line => ({
        ...line,
        end: line.time + 1,
    }));

    it('窗口里的行由时钟驱动，优先于整行渲染；窗口外全是静态行', () => {
        mount(lines, 100, planClockedWindow(lines, 100, false));
        settle();
        expect(linesOf('clocked')).toEqual([
            97, 98, 99, 100, 101, 102, 103, 104,
        ]);
        expect(linesOf('plain')).toEqual([]);
        expect(current.get(100)?.active).toBe(true);
    });

    it('窗口跨块边界：两块里的行都换成时钟驱动', () => {
        mount(lines, SIZE, planClockedWindow(lines, SIZE, false));
        expect(settle()).toEqual([0, 1, 2]);
        expect(linesOf('clocked')).toEqual(
            Array.from({ length: 8 }, (_, i) => SIZE - 3 + i),
        );
    });

    it('窗口里时间不可用的行：是动画行就整行渲染，否则静态行', () => {
        const broken = lines.map((line, i) =>
            i === 99 || i === 104
                ? ({ ...line, time: NaN } as LyricLine)
                : line,
        );
        mount(broken, 100, planClockedWindow(broken, 100, false));
        settle();
        expect(current.get(99)?.kind).toBe('plain');
        expect(current.get(104)?.kind).toBe('static');
    });

    it('跳转：离开窗口的行直接变回普通色（原来的当前行是进度为 0 的整行渲染，其余是静态行）', () => {
        mount(lines, 20, planClockedWindow(lines, 20, false));
        update(lines, 150, planClockedWindow(lines, 150, false));
        settle();
        expect(current.get(20)).toMatchObject({ kind: 'plain', active: false });
        expect(current.get(19)?.kind).toBe('static');
        expect(current.get(150)).toMatchObject({
            kind: 'clocked',
            active: true,
        });
    });
});

describe('当前行变化时只重渲染内容变了的块', () => {
    const lines = makeLines(SIZE * 4);

    it('同一块里前进一行：只有这一块', () => {
        mount(lines, 10);
        settle();
        update(lines, 11);
        expect(settle()).toEqual([0]);
    });

    it('跳到另一块：只有离开的块与到达的块；淡出到期只有离开的那块', () => {
        mount(lines, 10);
        settle();
        update(lines, SIZE * 2 + 5);
        expect(settle()).toEqual([0, 2]);
        act(() => {
            jest.advanceTimersByTime(FADE_OUT_LINGER_MS);
        });
        expect(settle()).toEqual([0]);
    });

    it('时钟窗口挪动：只有窗口碰到的块', () => {
        const timed = lines.map(line => ({ ...line, end: line.time + 1 }));
        mount(
            timed,
            SIZE * 3 + 10,
            planClockedWindow(timed, SIZE * 3 + 10, false),
        );
        settle();
        update(
            timed,
            SIZE * 3 + 11,
            planClockedWindow(timed, SIZE * 3 + 11, false),
        );
        expect(settle()).toEqual([3]);
        // 跳走：离开的块要把时钟驱动的行换回去，到达的块要挂上
        update(timed, 5, planClockedWindow(timed, 5, false));
        expect(settle()).toEqual([0, 3]);
    });

    it('props 都没变（上层因拖动等原因重渲染）：一行都不重渲染', () => {
        mount(lines, 10);
        settle();
        update(lines, 10);
        expect(settle()).toEqual([]);
    });

    it('3000 行：换一行只重渲染一块的行数', () => {
        const many = makeLines(3000);
        mount(many, 1500);
        settle();
        update(many, 1501);
        const chunks = new Set(mockRenders.map(r => chunkOf(r.index)));
        expect(chunks.size).toBe(1);
        expect(mockRenders.length).toBeLessThanOrEqual(SIZE);
    });

    it('全局开关 / 颜色变了：所有块都重渲染（静态行用新的普通色）', () => {
        mount(lines, 10);
        settle();
        update(lines, 10, null, { dimColor: '#bbb' });
        expect(settle()).toEqual([0, 1, 2, 3]);
        expect(current.get(SIZE * 3)).toMatchObject({
            kind: 'static',
            dimColor: '#bbb',
        });
        update(lines, 10, null, { dimColor: '#bbb', showTranslation: true });
        expect(settle()).toEqual([0, 1, 2, 3]);
    });
});
