/**
 * SlotController「播完当前曲即停」单测：撤 / 补原生 next 槽、曲终落到暂停而非续播、
 * 一次性清零、Single 循环下标志优先，以及未置位时原生未晋升的续播回归
 * 原生桥 @/native/audioEngine 被 mock；resolver / cache / queue / hooks 用最小 fake
 */
/**
 * 假原生：只模拟播放意图（playWhenReady）、停止标记与状态，供 getPlayWhenReady / getState 回读
 * 远程控制在真机上绕过 JS 直接改原生，用例里直接改这里来模拟；setAudio 的 keepIntent 两端同语义：沿用此刻意图
 */
const mockNative = { playWhenReady: false, stopped: false, state: 'idle' };
const mockDevice = { os: 'android' };
jest.mock('@/infra/device', () => ({
    get os() {
        return mockDevice.os;
    },
}));
jest.mock('@/native/audioEngine', () => ({
    audioEngine: {
        setup: jest.fn(async () => undefined),
        setAudio: jest.fn(
            async (
                _item: unknown,
                autoPlay: boolean,
                _next: unknown,
                keepIntent?: boolean,
            ) => {
                if (keepIntent && mockNative.stopped) {
                    // 与 Android 一致：停止态拒绝沿用意图的重建，停止态不变
                    throw Object.assign(new Error('stopped'), {
                        code: 'E_STOPPED',
                    });
                }
                const play = keepIntent
                    ? mockNative.playWhenReady && !mockNative.stopped
                    : autoPlay;
                mockNative.playWhenReady = play;
                mockNative.stopped = false;
                mockNative.state = play ? 'playing' : 'paused';
            },
        ),
        setNext: jest.fn(async () => undefined),
        reset: jest.fn(async () => {
            mockNative.state = 'idle';
        }),
        play: jest.fn(async () => {
            mockNative.playWhenReady = true;
            mockNative.stopped = false;
            mockNative.state = 'playing';
        }),
        pause: jest.fn(async () => {
            mockNative.playWhenReady = false;
            mockNative.state = 'paused';
        }),
        stop: jest.fn(async () => {
            mockNative.stopped = true;
            mockNative.state = 'stopped';
        }),
        getPlayWhenReady: jest.fn(
            async () => mockNative.playWhenReady && !mockNative.stopped,
        ),
        getState: jest.fn(async () => mockNative.state),
        seekTo: jest.fn(async () => undefined),
        setRate: jest.fn(async () => undefined),
        setSourceResolver: jest.fn(() => () => undefined),
        onAudioEnd: jest.fn(() => () => undefined),
        onStarted: jest.fn(() => () => undefined),
        onError: jest.fn(() => () => undefined),
        onEmbeddedArtwork: jest.fn(() => () => undefined),
        onRemote: jest.fn(() => () => undefined),
        onStateChange: jest.fn(() => () => undefined),
        onProgress: jest.fn(() => () => undefined),
    },
    AudioErrorCode: {
        Source: 'E_SOURCE',
        Unsupported: 'E_UNSUPPORTED',
        Resolve: 'E_RESOLVE',
        Decode: 'E_DECODE',
        Unknown: 'E_UNKNOWN',
    },
    isStoppedRejection: (e: unknown) =>
        (e as { code?: unknown } | null)?.code === 'E_STOPPED',
    PlaybackState: {
        Idle: 'idle',
        Playing: 'playing',
        Paused: 'paused',
        Stopped: 'stopped',
    },
    RemoteCommand: {
        Next: 'next',
        Prev: 'prev',
        Stop: 'stop',
        Play: 'play',
        Pause: 'pause',
    },
    StreamType: { Progressive: 'progressive', Hls: 'hls', Dash: 'dash' },
}));
const mockDelays: number[] = [];
const mockPendingDelays: Array<{
    resolve: () => void;
    signal?: AbortSignal;
}> = [];
jest.mock('@/infra/timer', () => ({
    delay: (ms: number, options?: { signal?: AbortSignal }) => {
        mockDelays.push(ms);
        return new Promise<void>((resolve, reject) => {
            const signal = options?.signal;
            mockPendingDelays.push({ resolve, signal });
            if (signal?.aborted) {
                reject(new Error('aborted'));
                return;
            }
            signal?.addEventListener(
                'abort',
                () => reject(new Error('aborted')),
                {
                    once: true,
                },
            );
        });
    },
}));
// slots → sourceCache → infra/storage → MMKV / react-native-fs 全是原生依赖；
// slots 只用到其中一个纯函数，mock 这一层即可切断整条链
jest.mock('./sourceCache', () => ({
    sourceCacheKey: (item: { platform: string; id: string }, quality: string) =>
        `${item.platform}:${item.id}:${quality}`,
}));

import { audioEngine, StreamType } from '@/native/audioEngine';
import { LOCAL_MEDIA_PLATFORM } from '@/utils/media';

import { PlayQueue } from './queue';
import { SlotController } from './slots';
import { RepeatMode } from './types';

import type { SlotHooks } from './slots';
import type { SourceResolver } from './sourceResolver';
import type { AudioItem } from '@/native/audioEngine';
import type { MusicItem, QualityKey } from '@/types';

const engine = audioEngine as jest.Mocked<typeof audioEngine>;

const track = (id: string): MusicItem =>
    ({ platform: 'demo', id, title: `曲 ${id}` } as MusicItem);

const A = track('a');
const B = track('b');

function makeQueue(items: MusicItem[] = [A, B]): PlayQueue {
    const queue = new PlayQueue();
    queue.replace(items);
    return queue;
}

function makeController(
    repeatMode = RepeatMode.Queue,
    resolver: Partial<SourceResolver> = {},
    queue = makeQueue(),
) {
    const hooks: SlotHooks = {
        getRepeatMode: () => repeatMode,
        getPreferredQuality: () => 'standard',
        stopOnError: () => false,
        onCurrentChange: jest.fn(),
        onPlaybackStarted: jest.fn(),
        onEmbeddedArtwork: jest.fn(),
        onStateChange: jest.fn(),
        onProgress: jest.fn(),
        onPauseAfterCurrentChange: jest.fn(),
        onError: jest.fn(),
    };
    const controller = new SlotController({
        // 默认关「播放失败时尝试更换音源」；用例按需覆盖
        resolver: {
            similarFallbackEnabled: () => false,
            ...resolver,
        } as SourceResolver,
        cache: {
            getStreamType: () => undefined,
            invalidate: jest.fn(),
        } as never,
        queue,
        hooks,
    });
    return { controller, hooks };
}

/** setup 时注册的曲终回调（用它模拟原生「本曲播完」） */
function capturedAudioEnd(): (
    ended: AudioItem,
    promoted: AudioItem | null,
) => void {
    const call = engine.onAudioEnd.mock.calls.at(-1);
    if (!call) {
        throw new Error('onAudioEnd 未注册');
    }
    return call[0];
}

/** 最近一次下发给原生的 current AudioItem 与 autoPlay */
function lastSetAudio() {
    const call = engine.setAudio.mock.calls.at(-1);
    if (!call) {
        throw new Error('setAudio 未调用');
    }
    return { item: call[0], autoPlay: call[1], next: call[2] };
}

/** setup 时注册的 pull 回调（原生来要音源） */
function capturedResolveSource(): (item: AudioItem) => Promise<unknown | null> {
    const call = engine.setSourceResolver.mock.calls.at(-1);
    if (!call) {
        throw new Error('setSourceResolver 未注册');
    }
    return call[0];
}

/** setup 时注册的内嵌封面回调 */
function capturedEmbeddedArtwork(): (item: AudioItem, uri: string) => void {
    const call = engine.onEmbeddedArtwork.mock.calls.at(-1);
    if (!call) {
        throw new Error('onEmbeddedArtwork 未注册');
    }
    return call[0];
}

/** setup 时注册的错误回调（用它模拟原生上报播放错误） */
function capturedError(): (error: { code: string; item: AudioItem }) => void {
    const call = engine.onError.mock.calls.at(-1);
    if (!call) {
        throw new Error('onError 未注册');
    }
    return call[0] as (error: { code: string; item: AudioItem }) => void;
}

function capturedStarted(): (item: AudioItem) => void {
    const call = engine.onStarted.mock.calls.at(-1);
    if (!call) {
        throw new Error('onStarted 未注册');
    }
    return call[0];
}

/** setup 时注册的进度回调；返回 Promise 表示该样本已穿过 reconciler 完成消费 */
function capturedProgress(): (
    progress: { position: number; duration: number; buffered: number },
    slotId: number,
) => void | Promise<void> {
    const call = engine.onProgress.mock.calls.at(-1);
    if (!call) {
        throw new Error('onProgress 未注册');
    }
    return call[0];
}

/** setup 时注册的远程控制回调（用它模拟耳机 / 通知等原生侧命令） */
function capturedRemote(): (action: { command: string }) => void {
    const call = engine.onRemote.mock.calls.at(-1);
    if (!call) {
        throw new Error('onRemote 未注册');
    }
    return call[0] as (action: { command: string }) => void;
}

/** 模拟原生先自行执行了远程播放 / 暂停，再把事件发给 JS */
function remotePlayPause(command: 'play' | 'pause'): void {
    mockNative.playWhenReady = command === 'play';
    if (command === 'play') {
        mockNative.stopped = false;
        mockNative.state = 'playing';
    } else if (!mockNative.stopped) {
        mockNative.state = 'paused'; // 停止态下暂停：原生仍是停止态
    }
    capturedRemote()({ command });
}

/** 让 controller 的 reconciler 排空（op 是内部入队的，没有句柄可 await） */
const flush = (): Promise<void> => new Promise(r => setImmediate(r));

async function finishAutoSkip(): Promise<void> {
    const pending = mockPendingDelays.shift();
    if (!pending) {
        throw new Error('没有待完成的自动跳歌');
    }
    pending.resolve();
    await flush();
}

beforeEach(() => {
    jest.clearAllMocks();
    mockNative.playWhenReady = false;
    mockNative.stopped = false;
    mockNative.state = 'idle';
    mockDevice.os = 'android';
    mockDelays.length = 0;
    mockPendingDelays.length = 0;
});

describe('SlotController · 连续失败的节奏', () => {
    it('前五首失败仍尝试第六首，等待时间最多四秒', async () => {
        const items = [A, B, track('c'), track('d'), track('e'), track('f')];
        const { controller, hooks } = makeController(
            RepeatMode.Queue,
            {},
            makeQueue(items),
        );
        await controller.setup();
        await controller.play(A);
        engine.stop.mockClear();

        for (const item of items.slice(0, 5)) {
            expect(lastSetAudio().item.id).toBe(item.id);
            capturedError()({ code: 'E_RESOLVE', item: lastSetAudio().item });
            await flush();
            await finishAutoSkip();
        }
        expect(lastSetAudio().item.id).toBe('f');
        expect(mockDelays).toEqual([500, 1000, 2000, 4000, 4000]);
        capturedStarted()(lastSetAudio().item);
        await flush();
        expect(hooks.onPlaybackStarted).toHaveBeenCalledWith(items[5]);
        expect(engine.stop).not.toHaveBeenCalled();
    });

    it('两首歌曲都最终失败后停止，不重复尝试第一首', async () => {
        const { controller, hooks } = makeController();
        await controller.setup();
        await controller.play(A);
        capturedError()({ code: 'E_RESOLVE', item: lastSetAudio().item });
        await flush();
        await finishAutoSkip();
        expect(lastSetAudio().item.id).toBe(B.id);

        capturedError()({ code: 'E_RESOLVE', item: lastSetAudio().item });
        await flush();
        expect(engine.stop).toHaveBeenCalledTimes(1);
        expect(mockDelays).toEqual([500]);
        expect(engine.setAudio).toHaveBeenCalledTimes(2);
        expect(hooks.onError).toHaveBeenCalledTimes(2);
    });

    it.each([RepeatMode.Queue, RepeatMode.Shuffle, RepeatMode.Single])(
        '%s 从队列中间开始，绕回队首尝试剩余歌曲后才停止',
        async mode => {
            const queue = makeQueue([A, B, track('c'), track('d')]);
            if (mode === RepeatMode.Shuffle) {
                const random = jest.spyOn(Math, 'random').mockReturnValue(0);
                queue.shuffle();
                random.mockRestore();
            }
            const order = [...queue.items.slice(2), ...queue.items.slice(0, 2)];
            const { controller } = makeController(mode, {}, queue);
            await controller.setup();
            await controller.play(order[0]!);

            for (const [index, item] of order.entries()) {
                expect(lastSetAudio().item.id).toBe(item.id);
                capturedError()({
                    code: 'E_RESOLVE',
                    item: lastSetAudio().item,
                });
                await flush();
                if (index < order.length - 1) {
                    expect(engine.stop).not.toHaveBeenCalled();
                    await finishAutoSkip();
                }
            }
            expect(engine.setAudio.mock.calls.map(call => call[0].id)).toEqual(
                order.map(item => item.id),
            );
            expect(engine.stop).toHaveBeenCalledTimes(1);
        },
    );

    it('同一曲重复报错不重复记账、不重排等待，也不重新加载', async () => {
        const { controller, hooks } = makeController();
        await controller.setup();
        await controller.play(A);
        const current = lastSetAudio().item;
        for (const code of ['E_RESOLVE', 'E_RESOLVE', 'E_SOURCE', 'E_DECODE']) {
            capturedError()({ code, item: current });
            await flush();
        }
        expect(mockDelays).toEqual([500]);
        expect(mockPendingDelays[0]?.signal?.aborted).toBe(false);
        expect(engine.setAudio).toHaveBeenCalledTimes(1);
        expect(hooks.onError).toHaveBeenCalledTimes(1);
        await finishAutoSkip();
        expect(lastSetAudio().item.id).toBe(B.id);
    });

    it('只记录最终失败，保留当前曲原有的一次音源重试', async () => {
        const { controller, hooks } = makeController();
        await controller.setup();
        await controller.play(A);
        const old = lastSetAudio().item;
        capturedError()({ code: 'E_SOURCE', item: old });
        await flush();
        expect(lastSetAudio().item.slotId).not.toBe(old.slotId);
        expect(hooks.onError).not.toHaveBeenCalled();
        expect(mockDelays).toEqual([]);

        capturedError()({ code: 'E_RESOLVE', item: old });
        await flush();
        expect(hooks.onError).not.toHaveBeenCalled();
        capturedError()({ code: 'E_SOURCE', item: lastSetAudio().item });
        await flush();
        expect(hooks.onError).toHaveBeenCalledTimes(1);
        expect(mockDelays).toEqual([500]);
        await finishAutoSkip();
        expect(lastSetAudio().item.id).toBe(B.id);
    });

    it('下一首预加载失败不提前计入整队失败', async () => {
        const { controller, hooks } = makeController();
        await controller.setup();
        await controller.play(A);
        capturedError()({ code: 'E_RESOLVE', item: lastSetAudio().next! });
        await flush();
        expect(hooks.onError).not.toHaveBeenCalled();
        capturedError()({ code: 'E_RESOLVE', item: lastSetAudio().item });
        await flush();
        await finishAutoSkip();
        expect(lastSetAudio().item.id).toBe(B.id);
        expect(engine.stop).not.toHaveBeenCalled();
    });

    it('成功出声后清空失败记录和等待档位，之前失败的歌可重新尝试', async () => {
        const { controller } = makeController();
        await controller.setup();
        await controller.play(A);
        capturedError()({ code: 'E_RESOLVE', item: lastSetAudio().item });
        await flush();
        await finishAutoSkip();
        capturedStarted()(lastSetAudio().item);
        await flush();
        capturedError()({ code: 'E_RESOLVE', item: lastSetAudio().item });
        await flush();
        expect(mockDelays).toEqual([500, 500]);
        await finishAutoSkip();
        expect(lastSetAudio().item.id).toBe(A.id);
        expect(engine.stop).not.toHaveBeenCalled();
    });

    it('等待期间当前曲成功出声，取消已经排好的跳歌', async () => {
        const { controller } = makeController();
        await controller.setup();
        await controller.play(A);
        capturedError()({ code: 'E_RESOLVE', item: lastSetAudio().item });
        await flush();
        capturedStarted()(lastSetAudio().item);
        await flush();
        expect(mockPendingDelays[0]?.signal?.aborted).toBe(true);
        await finishAutoSkip();
        expect(engine.setAudio).toHaveBeenCalledTimes(1);
        expect(engine.stop).not.toHaveBeenCalled();
    });

    it('开启失败停止设置时，当前曲重试后失败就停止', async () => {
        const { controller, hooks } = makeController();
        hooks.stopOnError = () => true;
        await controller.setup();
        await controller.play(A);
        capturedError()({ code: 'E_SOURCE', item: lastSetAudio().item });
        await flush();
        expect(engine.stop).not.toHaveBeenCalled();
        capturedError()({ code: 'E_SOURCE', item: lastSetAudio().item });
        await flush();
        expect(engine.stop).toHaveBeenCalledTimes(1);
        expect(mockDelays).toEqual([]);
        expect(lastSetAudio().item.id).toBe(A.id);
    });

    it.each(['pause', 'stop', 'seek', 'next', 'dispose'])(
        '等待期间用户操作 %s，不再执行旧跳歌',
        async action => {
            const { controller } = makeController();
            await controller.setup();
            await controller.play(A);
            capturedError()({ code: 'E_RESOLVE', item: lastSetAudio().item });
            await flush();
            const actions: Record<string, () => void | Promise<void>> = {
                pause: () => controller.pause(),
                stop: () => controller.stop(),
                seek: () => controller.seekTo(10),
                next: () => controller.skipToNext(),
                dispose: () => controller.dispose(),
            };
            await actions[action]!();
            expect(mockPendingDelays[0]?.signal?.aborted).toBe(true);
            const calls = engine.setAudio.mock.calls.length;
            await finishAutoSkip();
            expect(engine.setAudio).toHaveBeenCalledTimes(calls);
        },
    );

    it.each(['play', 'resume', 'quality'])(
        '主动操作 %s 后重新尝试已失败的歌曲',
        async action => {
            const { controller, hooks } = makeController();
            await controller.setup();
            await controller.play(A);
            capturedError()({ code: 'E_RESOLVE', item: lastSetAudio().item });
            await flush();
            await finishAutoSkip();
            capturedError()({ code: 'E_RESOLVE', item: lastSetAudio().item });
            await flush();
            expect(engine.stop).toHaveBeenCalledTimes(1);

            if (action === 'play') {
                await controller.play(B);
            } else if (action === 'resume') {
                await controller.resume();
            } else {
                await controller.resume();
                capturedError()({
                    code: 'E_RESOLVE',
                    item: lastSetAudio().item,
                });
                await flush();
                hooks.getPreferredQuality = () => 'high';
                await controller.reloadCurrentWithPreferredQuality();
                await finishAutoSkip();
            }
            capturedError()({ code: 'E_RESOLVE', item: lastSetAudio().item });
            await flush();
            expect(mockDelays.at(-1)).toBe(500);
            await finishAutoSkip();
            expect(lastSetAudio().item.id).toBe(A.id);
            expect(engine.stop).toHaveBeenCalledTimes(1);
        },
    );

    it('等待期间新加入的歌曲仍会被尝试', async () => {
        const queue = makeQueue();
        const { controller } = makeController(RepeatMode.Queue, {}, queue);
        await controller.setup();
        await controller.play(A);
        capturedError()({ code: 'E_RESOLVE', item: lastSetAudio().item });
        await flush();
        queue.append([track('c')]);
        await controller.refreshNext();
        await finishAutoSkip();
        capturedError()({ code: 'E_RESOLVE', item: lastSetAudio().item });
        await flush();
        expect(engine.stop).not.toHaveBeenCalled();
        await finishAutoSkip();
        expect(lastSetAudio().item.id).toBe('c');
        capturedError()({ code: 'E_RESOLVE', item: lastSetAudio().item });
        await flush();
        expect(engine.stop).toHaveBeenCalledTimes(1);
    });

    it('删除已失败歌曲后，不把失败集合大小当作剩余队列的覆盖数', async () => {
        const queue = makeQueue([A, B, track('c')]);
        const { controller } = makeController(RepeatMode.Queue, {}, queue);
        await controller.setup();
        await controller.play(A);
        capturedError()({ code: 'E_RESOLVE', item: lastSetAudio().item });
        await flush();
        await finishAutoSkip();
        queue.remove(A);
        await controller.refreshNext();
        capturedError()({ code: 'E_RESOLVE', item: lastSetAudio().item });
        await flush();
        expect(engine.stop).not.toHaveBeenCalled();
        await finishAutoSkip();
        expect(lastSetAudio().item.id).toBe('c');
    });

    it('等待期间删除最后一首未失败歌曲，到期后停止而不重复播放', async () => {
        const queue = makeQueue();
        const { controller } = makeController(RepeatMode.Queue, {}, queue);
        await controller.setup();
        await controller.play(A);
        capturedError()({ code: 'E_RESOLVE', item: lastSetAudio().item });
        await flush();
        queue.remove(B);
        await controller.refreshNext();
        await finishAutoSkip();
        expect(engine.stop).toHaveBeenCalledTimes(1);
        expect(engine.setAudio).toHaveBeenCalledTimes(1);
    });

    it('重新排序后跳过已失败歌曲，继续找尚未尝试的歌曲', async () => {
        const queue = makeQueue([A, B, track('c')]);
        const { controller } = makeController(RepeatMode.Queue, {}, queue);
        await controller.setup();
        await controller.play(A);
        capturedError()({ code: 'E_RESOLVE', item: lastSetAudio().item });
        await flush();
        await finishAutoSkip();
        capturedError()({ code: 'E_RESOLVE', item: lastSetAudio().item });
        await flush();
        queue.insertAfter(B, [A]);
        await controller.refreshNext();
        await finishAutoSkip();
        expect(lastSetAudio().item.id).toBe('c');
        capturedError()({ code: 'E_RESOLVE', item: lastSetAudio().item });
        await flush();
        expect(engine.stop).toHaveBeenCalledTimes(1);
        expect(engine.setAudio.mock.calls.map(call => call[0].id)).toEqual([
            'a',
            'b',
            'c',
        ]);
    });

    it('切入再退出随机模式只改变顺序，不清空失败记录', async () => {
        const queue = makeQueue([A, B, track('c')]);
        const { controller, hooks } = makeController(
            RepeatMode.Queue,
            {},
            queue,
        );
        await controller.setup();
        await controller.play(A);
        capturedError()({ code: 'E_RESOLVE', item: lastSetAudio().item });
        await flush();
        const random = jest.spyOn(Math, 'random').mockReturnValue(0);
        queue.shuffle();
        random.mockRestore();
        hooks.getRepeatMode = () => RepeatMode.Shuffle;
        await controller.refreshNext();
        await finishAutoSkip();
        expect(lastSetAudio().item.id).toBe(B.id);
        capturedError()({ code: 'E_RESOLVE', item: lastSetAudio().item });
        await flush();
        queue.restoreOrder();
        hooks.getRepeatMode = () => RepeatMode.Queue;
        await controller.refreshNext();
        await finishAutoSkip();
        expect(lastSetAudio().item.id).toBe('c');
        capturedError()({ code: 'E_RESOLVE', item: lastSetAudio().item });
        await flush();
        expect(engine.stop).toHaveBeenCalledTimes(1);
    });

    it('不同音源的同名 id 分别尝试，不合并失败记录', async () => {
        const other = { ...A, platform: 'demo2' };
        const { controller } = makeController(
            RepeatMode.Queue,
            {},
            makeQueue([A, other]),
        );
        await controller.setup();
        await controller.play(A);
        capturedError()({ code: 'E_RESOLVE', item: lastSetAudio().item });
        await flush();
        await finishAutoSkip();
        expect(lastSetAudio().item.platform).toBe('demo2');
        capturedError()({ code: 'E_RESOLVE', item: lastSetAudio().item });
        await flush();
        expect(engine.stop).toHaveBeenCalledTimes(1);
    });

    it('队列只有一首且最终失败时立即停止', async () => {
        const { controller } = makeController(
            RepeatMode.Single,
            {},
            makeQueue([A]),
        );
        await controller.setup();
        await controller.play(A);
        capturedError()({ code: 'E_RESOLVE', item: lastSetAudio().item });
        await flush();
        expect(engine.stop).toHaveBeenCalledTimes(1);
        expect(mockDelays).toEqual([]);
    });
});

const okSource = {
    source: { url: 'https://cdn/x.mp3' },
    streamType: 'progressive',
    quality: 'standard',
};

describe('SlotController · 流量闸拦下', () => {
    const blocked = {
        resolve: async () => ({ ok: false, reason: 'cellularBlocked' }),
    } as unknown as Partial<SourceResolver>;

    it('当前曲被拦：停在本曲、不翻下一首', async () => {
        const { controller, hooks } = makeController(RepeatMode.Queue, blocked);
        await controller.setup();
        await controller.play(A);
        const current = lastSetAudio().item;
        engine.setAudio.mockClear();

        await capturedResolveSource()(current);
        await flush();

        expect(hooks.onError).toHaveBeenCalledWith({
            code: 'cellularBlocked',
            item: A,
        });
        expect(engine.stop).toHaveBeenCalled();
        // 关键：没有翻到 B —— 队列里其余联网曲目同样过不去
        expect(engine.setAudio).not.toHaveBeenCalled();
    });

    it('原生随后补发的解析错误被既有 stopped 守卫吃掉，不重复上报', async () => {
        const { controller, hooks } = makeController(RepeatMode.Queue, blocked);
        await controller.setup();
        await controller.play(A);
        const current = lastSetAudio().item;

        await capturedResolveSource()(current);
        await flush();
        capturedError()({ code: 'E_RESOLVE', item: current });
        await flush();

        // 只有被拦那一次；不会再冒一个 sourceUnavailable（次数与原因都要对，
        // 只断言次数的话「没拦住、只报了 sourceUnavailable」同样是 1 次，会假绿）
        expect(hooks.onError).toHaveBeenCalledTimes(1);
        expect(hooks.onError).toHaveBeenCalledWith({
            code: 'cellularBlocked',
            item: A,
        });
    });

    it('预取的下一首被拦：不上报、不停播', async () => {
        const { controller, hooks } = makeController(RepeatMode.Queue, blocked);
        await controller.setup();
        await controller.play(A);
        const next = lastSetAudio().next as AudioItem;
        engine.stop.mockClear();

        await capturedResolveSource()(next);
        await flush();

        expect(hooks.onError).not.toHaveBeenCalled();
        expect(engine.stop).not.toHaveBeenCalled();
        expect(engine.setNext).toHaveBeenLastCalledWith(null);
    });

    it('被拦的预取槽随后被原生晋升：补发的解析错误按流量策略停在本曲，不自动切歌', async () => {
        const { controller, hooks } = makeController(
            RepeatMode.Queue,
            blocked,
            makeQueue([A, B, track('c')]),
        );
        await controller.setup();
        await controller.play(A);
        const current = lastSetAudio().item;
        const next = lastSetAudio().next as AudioItem;

        await capturedResolveSource()(next);
        await flush();
        capturedAudioEnd()(current, next);
        capturedError()({ code: 'E_RESOLVE', item: next });
        await flush();
        engine.setAudio.mockClear();

        expect(hooks.onError).toHaveBeenCalledTimes(1);
        expect(hooks.onError).toHaveBeenCalledWith({
            code: 'cellularBlocked',
            item: B,
        });
        expect(engine.stop).toHaveBeenCalled();
        expect(mockPendingDelays).toHaveLength(0);
        expect(engine.setAudio).not.toHaveBeenCalled();
    });

    it('拦截标记在该槽随后真正开播过后清除：之后的错误按普通恢复处理', async () => {
        const { controller, hooks } = makeController(
            RepeatMode.Queue,
            blocked,
            makeQueue([A, B, track('c')]),
        );
        await controller.setup();
        await controller.play(A);
        const current = lastSetAudio().item;
        const next = lastSetAudio().next as AudioItem;
        await capturedResolveSource()(next);
        await flush();

        capturedAudioEnd()(current, next);
        await flush();
        capturedStarted()(next);
        await flush();
        engine.setAudio.mockClear();
        capturedError()({ code: 'E_SOURCE', item: next });
        await flush();

        // 普通恢复：可重试码先按新 slotId 重载本曲，不按流量策略停播
        expect(hooks.onError).not.toHaveBeenCalled();
        expect(engine.setAudio).toHaveBeenCalledTimes(1);
        expect(lastSetAudio().item.id).toBe(B.id);
    });

    it('用户切到被拦过的预取槽：原生按该身份重新加载，之后的错误按普通恢复处理', async () => {
        const resolve = jest
            .fn()
            .mockResolvedValueOnce({ ok: true, source: okSource })
            .mockResolvedValueOnce({ ok: false, reason: 'cellularBlocked' })
            .mockResolvedValue({ ok: true, source: okSource });
        const { controller, hooks } = makeController(
            RepeatMode.Queue,
            { resolve } as unknown as Partial<SourceResolver>,
            makeQueue([A, B, track('c')]),
        );
        await controller.setup();
        await controller.play(A);
        await capturedResolveSource()(lastSetAudio().item);
        const next = lastSetAudio().next as AudioItem;
        await capturedResolveSource()(next); // 被拦
        await flush();

        await controller.skipToNext(); // 复用该 slotId 下发
        expect(lastSetAudio().item.slotId).toBe(next.slotId);
        engine.setAudio.mockClear();
        capturedError()({ code: 'E_SOURCE', item: next });
        await flush();

        expect(hooks.onError).not.toHaveBeenCalled();
        expect(engine.setAudio).toHaveBeenCalledTimes(1);
    });

    it('同一 next 重新下发时换新身份：原生已晋升的旧加载仍按流量策略处理', async () => {
        const { controller, hooks } = makeController(
            RepeatMode.Queue,
            blocked,
            makeQueue([A, B, track('c')]),
        );
        await controller.setup();
        await controller.play(A);
        const current = lastSetAudio().item;
        const next = lastSetAudio().next as AudioItem;
        await capturedResolveSource()(next); // 被拦，记在旧身份上
        await flush();

        await controller.setPauseAfterCurrent(true);
        await controller.setPauseAfterCurrent(false); // 补发 next
        const resent = engine.setNext.mock.calls.at(-1)?.[0] as AudioItem;
        expect(resent.id).toBe(B.id);
        expect(resent.slotId).not.toBe(next.slotId);

        // 原生在补发前已晋升了旧加载，事件此刻才到
        capturedAudioEnd()(current, next);
        capturedError()({ code: 'E_RESOLVE', item: next });
        await flush();

        expect(hooks.onError).toHaveBeenCalledWith({
            code: 'cellularBlocked',
            item: expect.objectContaining({ id: B.id }),
        });
        expect(mockPendingDelays).toHaveLength(0);
    });

    it('换新身份后旧加载的开播事件仍撤掉它的拦截记录：之后的普通错误按普通恢复处理', async () => {
        const { controller, hooks } = makeController(
            RepeatMode.Queue,
            blocked,
            makeQueue([A, B, track('c')]),
        );
        await controller.setup();
        await controller.play(A);
        const current = lastSetAudio().item;
        const next = lastSetAudio().next as AudioItem;
        await capturedResolveSource()(next); // 被拦，记在旧身份上
        await flush();
        await controller.setPauseAfterCurrent(true);
        await controller.setPauseAfterCurrent(false); // 补发换了新身份

        // 原生其实已晋升旧加载并出声：开播事件先于晋升事件到达
        capturedStarted()(next);
        capturedAudioEnd()(current, next);
        await flush();
        engine.setAudio.mockClear();
        capturedError()({ code: 'E_SOURCE', item: next });
        await flush();

        expect(hooks.onError).not.toHaveBeenCalled();
        expect(engine.setAudio).toHaveBeenCalledTimes(1);
    });

    it('迟到的拦截结果不撤掉切歌后新的预取槽', async () => {
        const C = track('c');
        const D = track('d');
        let finishBlocked: (value: unknown) => void = () => undefined;
        const resolve = jest.fn(
            () =>
                new Promise(r => {
                    finishBlocked = r;
                }),
        );
        const { controller, hooks } = makeController(
            RepeatMode.Queue,
            { resolve } as unknown as Partial<SourceResolver>,
            makeQueue([A, B, C, D]),
        );
        await controller.setup();
        await controller.play(A);
        const staleNext = lastSetAudio().next as AudioItem;
        const pending = capturedResolveSource()(staleNext);

        // 解析 B 期间切到 C：新的预取槽是 D
        await controller.play(C);
        expect(lastSetAudio().next).toMatchObject({ id: 'd' });
        engine.setNext.mockClear();

        finishBlocked({ ok: false, reason: 'cellularBlocked' });
        await pending;
        await flush();

        expect(engine.setNext).not.toHaveBeenCalled();
        expect(engine.stop).not.toHaveBeenCalled();
        expect(hooks.onError).not.toHaveBeenCalled();
    });

    it('解析期间预取槽已晋升为当前曲：按当前曲拦下', async () => {
        let finishBlocked: (value: unknown) => void = () => undefined;
        const resolve = jest.fn(
            () =>
                new Promise(r => {
                    finishBlocked = r;
                }),
        );
        const { controller, hooks } = makeController(
            RepeatMode.Queue,
            { resolve } as unknown as Partial<SourceResolver>,
            makeQueue([A, B, track('c')]),
        );
        await controller.setup();
        await controller.play(A);
        const prefetched = lastSetAudio().next as AudioItem;
        const pending = capturedResolveSource()(prefetched);

        // 用户切到已预取的 B：复用同一 slotId
        await controller.skipToNext();
        expect(lastSetAudio().item.slotId).toBe(prefetched.slotId);

        finishBlocked({ ok: false, reason: 'cellularBlocked' });
        await pending;
        await flush();

        expect(hooks.onError).toHaveBeenCalledWith({
            code: 'cellularBlocked',
            item: B,
        });
        expect(engine.stop).toHaveBeenCalled();
    });

    it('源不可用仍走原有策略，不被流量闸分支截走', async () => {
        const unavailable = {
            resolve: async () => ({ ok: false, reason: 'unavailable' }),
        } as unknown as Partial<SourceResolver>;
        const { controller, hooks } = makeController(
            RepeatMode.Queue,
            unavailable,
        );
        await controller.setup();
        await controller.play(A);
        const current = lastSetAudio().item;

        await capturedResolveSource()(current);
        await flush();

        // 解析返空本身不上报（等原生报错走既有恢复链），更不该报成 cellularBlocked
        expect(hooks.onError).not.toHaveBeenCalled();
        expect(engine.stop).not.toHaveBeenCalled();
    });
});

describe('SlotController · 本次首选文件', () => {
    it.each([
        { name: '单曲循环', mode: RepeatMode.Single, items: [A, B] },
        { name: '单首列表循环', mode: RepeatMode.Queue, items: [A] },
    ])(
        '$name的后续 occurrence 独立解析同一身份，不继承临时路径',
        async ({ mode, items }) => {
            const resolve = jest.fn(async (item: MusicItem) => ({
                ok: true as const,
                source: {
                    source: { url: `file:///scanned/${item.id}.mp3` },
                    streamType: StreamType.Progressive,
                    quality: 'standard' as const,
                },
            }));
            const { controller } = makeController(
                mode,
                { resolve },
                makeQueue(items),
            );
            await controller.setup();
            await controller.play(A, {
                preferredLocalPath: '/chosen/a.flac',
            });
            const { item: current, next } = lastSetAudio();
            if (!next) {
                throw new Error('missing next occurrence');
            }

            await capturedResolveSource()(current);
            expect(await capturedResolveSource()(next)).toEqual({
                url: 'file:///scanned/a.mp3',
            });
            expect(next.slotId).not.toBe(current.slotId);
            expect(resolve).toHaveBeenNthCalledWith(2, A, 'standard', {
                allowSimilarFallback: true,
                preferredLocalPath: undefined,
            });

            capturedAudioEnd()(current, next);
            await controller.setRate(1);
            const subsequent = engine.setNext.mock.calls.at(-1)?.[0];
            if (!subsequent) {
                throw new Error('missing subsequent occurrence');
            }
            expect(await capturedResolveSource()(subsequent)).toEqual({
                url: 'file:///scanned/a.mp3',
            });
            expect(resolve).toHaveBeenLastCalledWith(A, 'standard', {
                allowSimilarFallback: true,
                preferredLocalPath: undefined,
            });
        },
    );

    it('只把路径交给当前 occurrence，预取的下一首不继承', async () => {
        const resolve = jest.fn(async () => ({
            ok: true as const,
            source: {
                source: { url: 'file:///music/a.flac' },
                streamType: 'progressive' as never,
                quality: 'standard' as const,
            },
        }));
        const { controller } = makeController(RepeatMode.Queue, { resolve });
        await controller.setup();
        await controller.play(A, {
            preferredLocalPath: '/music/a.flac',
        });
        const { item: current, next } = lastSetAudio();

        await capturedResolveSource()(current);
        await capturedResolveSource()(next as AudioItem);

        expect(resolve).toHaveBeenNthCalledWith(1, A, 'standard', {
            allowSimilarFallback: true,
            preferredLocalPath: '/music/a.flac',
        });
        expect(resolve).toHaveBeenNthCalledWith(2, B, 'standard', {
            allowSimilarFallback: true,
            preferredLocalPath: undefined,
        });
    });

    it('当前 occurrence 重试重建后仍保留路径', async () => {
        const resolve = jest.fn(async () => ({
            ok: true as const,
            source: {
                source: { url: 'file:///music/a.flac' },
                streamType: 'progressive' as never,
                quality: 'standard' as const,
            },
        }));
        const { controller } = makeController(RepeatMode.Queue, { resolve });
        await controller.setup();
        await controller.play(A, {
            preferredLocalPath: '/music/a.flac',
        });
        const first = lastSetAudio().item;

        capturedError()({ code: 'E_SOURCE', item: first });
        await flush();
        const retried = lastSetAudio().item;
        await capturedResolveSource()(retried);

        expect(resolve).toHaveBeenCalledWith(A, 'standard', {
            allowSimilarFallback: true,
            preferredLocalPath: '/music/a.flac',
        });
    });

    it('重新点播但未指定路径时开启新 occurrence 并清除旧值', async () => {
        const resolve = jest.fn(async () => ({
            ok: true as const,
            source: {
                source: { url: 'https://example.invalid/a.mp3' },
                streamType: 'progressive' as never,
                quality: 'standard' as const,
            },
        }));
        const { controller } = makeController(RepeatMode.Queue, { resolve });
        await controller.setup();
        await controller.play(A, {
            preferredLocalPath: '/music/a.flac',
        });

        await controller.play(A);
        await capturedResolveSource()(lastSetAudio().item);

        expect(resolve).toHaveBeenCalledWith(A, 'standard', {
            allowSimilarFallback: true,
            preferredLocalPath: undefined,
        });
    });
});

describe('SlotController · 自然晋升', () => {
    it('补 next 未结算或失败都不阻断 current 发布，随后仍可从逻辑 next 续播', async () => {
        const { controller, hooks } = makeController();
        const onCurrentChange = hooks.onCurrentChange as jest.Mock;
        await controller.setup();
        await controller.play(A);
        const ended = lastSetAudio().item;
        const promoted = lastSetAudio().next as AudioItem;
        onCurrentChange.mockClear();

        let rejectNext = (_error: Error) => undefined as void;
        engine.setNext.mockImplementationOnce(
            () =>
                new Promise<void>((_resolve, reject) => {
                    rejectNext = reject;
                }),
        );
        capturedAudioEnd()(ended, promoted);
        await flush();

        expect(onCurrentChange).toHaveBeenCalledWith(B);

        rejectNext(new Error('bridge down'));
        await controller.setRate(1);

        // 原生没装上逻辑 next，B 曲终时会回带 promoted=null；现有降级路径重新加载 A
        capturedAudioEnd()(promoted, null);
        await controller.setRate(1);
        expect(lastSetAudio().item).toMatchObject({ id: 'a' });
        expect(onCurrentChange).toHaveBeenLastCalledWith(A);
    });
});

describe('SlotController · 晋升失败的时序', () => {
    it('onError 紧跟 onAudioEnd 到达：按前移后的账本判为 current 并进入恢复，不被当成 next 吞掉', async () => {
        const { controller, hooks } = makeController();
        await controller.setup();
        await controller.play(A);
        const ended = lastSetAudio().item;
        const promoted = lastSetAudio().next as AudioItem;

        // 原生在同一帧里先报晋升、再报晋升项的解析错（Android：次曲 prepare 错延迟到它成为 playing period 才抛）
        capturedAudioEnd()(ended, promoted);
        capturedError()({ code: 'E_RESOLVE', item: promoted });
        await flush();

        // 若 onError 同步判槽，此时账本还没前移，promoted 会被判成 next → 只失效缓存、不恢复，B 就卡死在错误态
        expect(hooks.onError).toHaveBeenCalledWith({
            code: 'sourceUnavailable',
            item: B,
        });
    });

    it('可重试码走同一时序：失效缓存并用新 slotId 重发晋升项，用户才听得到声音', async () => {
        const { controller, hooks } = makeController();
        await controller.setup();
        await controller.play(A);
        const ended = lastSetAudio().item;
        const promoted = lastSetAudio().next as AudioItem;
        engine.setAudio.mockClear();

        capturedAudioEnd()(ended, promoted);
        capturedError()({ code: 'E_SOURCE', item: promoted });
        await flush();

        const reloaded = lastSetAudio();
        expect(reloaded.item).toMatchObject({ id: 'b' });
        expect(reloaded.item.slotId).not.toBe(promoted.slotId);
        expect(reloaded.autoPlay).toBe(true);
        expect(hooks.onError).not.toHaveBeenCalled();
    });
});

describe('SlotController · 内嵌封面', () => {
    it('按 slotId 找回完整曲目交给 Player；对不上账本的迟到事件忽略', async () => {
        const { controller, hooks } = makeController();
        await controller.setup();
        await controller.play(A);
        const current = lastSetAudio().item;

        capturedEmbeddedArtwork()(
            current,
            'file:///cache/embeddedArtwork/a.jpg',
        );
        await flush();
        expect(hooks.onEmbeddedArtwork).toHaveBeenCalledWith(
            A,
            'file:///cache/embeddedArtwork/a.jpg',
        );

        capturedEmbeddedArtwork()(
            { ...current, slotId: 9999 },
            'file:///cache/embeddedArtwork/stale.jpg',
        );
        await flush();
        expect(hooks.onEmbeddedArtwork).toHaveBeenCalledTimes(1);
    });
});

describe('SlotController · 内嵌封面提取开关', () => {
    it('下发原生的 AudioItem：联网曲目 true，本地歌 false（封面另有 TagLib 链路）', async () => {
        const { controller } = makeController();
        await controller.setup();
        await controller.play(A);
        expect(lastSetAudio().item.extractEmbeddedArtwork).toBe(true);

        await controller.play({
            ...A,
            platform: LOCAL_MEDIA_PLATFORM,
        } as MusicItem);
        expect(lastSetAudio().item.extractEmbeddedArtwork).toBe(false);
    });
});

describe('SlotController · 进度消费完成时机', () => {
    const progress = { position: 12, duration: 180, buffered: 24 };

    it('当前 slot 的样本发布完成后才结算', async () => {
        const { controller, hooks } = makeController();
        await controller.setup();
        await controller.play(A);
        const current = lastSetAudio().item;

        await capturedProgress()(progress, current.slotId!);

        expect(hooks.onProgress).toHaveBeenCalledWith(progress);
    });

    it('旧 slot 的样本不发布但仍正常结算', async () => {
        const { controller, hooks } = makeController();
        await controller.setup();
        await controller.play(A);

        await capturedProgress()(progress, 999_999);

        expect(hooks.onProgress).not.toHaveBeenCalled();
    });
});

describe('SlotController · 播完当前曲即停', () => {
    it('置位后撤走原生 next 槽（本曲播完无处可晋升）', async () => {
        const { controller } = makeController();
        await controller.setup();
        await controller.play(A);
        expect(lastSetAudio().next).not.toBeNull(); // 常态下 B 已预取

        await controller.setPauseAfterCurrent(true);
        expect(engine.setNext).toHaveBeenLastCalledWith(null);
    });

    it('撤销后把逻辑 next 补发回原生（无需重算队列）', async () => {
        const { controller } = makeController();
        await controller.setup();
        await controller.play(A);
        await controller.setPauseAfterCurrent(true);

        await controller.setPauseAfterCurrent(false);
        const pushed = engine.setNext.mock.calls.at(-1)?.[0];
        expect(pushed).toMatchObject({ id: 'b' });
    });

    it('重复置同值不重复下发', async () => {
        const { controller } = makeController();
        await controller.setup();
        await controller.play(A);
        await controller.setPauseAfterCurrent(true);
        const calls = engine.setNext.mock.calls.length;

        await controller.setPauseAfterCurrent(true);
        expect(engine.setNext.mock.calls.length).toBe(calls);
    });

    it('曲终暂停在下一首（不出声），标志一次性清零', async () => {
        const { controller, hooks } = makeController();
        await controller.setup();
        await controller.play(A);
        await controller.setPauseAfterCurrent(true);
        const endedItem = lastSetAudio().item;

        // 原生：本曲播完、因无 next 槽故未晋升
        capturedAudioEnd()(endedItem, null);
        await controller.setRate(1); // 借 reconciler 排空队列

        const after = lastSetAudio();
        expect(after.item).toMatchObject({ id: 'b' });
        expect(after.autoPlay).toBe(false); // 载入但不出声
        expect(hooks.onCurrentChange).toHaveBeenLastCalledWith(
            expect.objectContaining({ id: 'b' }),
        );
    });

    it('置位期间主动换曲：新 current 同样不带 next（否则要晚一首才停）', async () => {
        const { controller } = makeController();
        await controller.setup();
        await controller.play(A);
        await controller.setPauseAfterCurrent(true);

        await controller.play(B); // 用户主动切歌
        expect(lastSetAudio().next).toBeNull();

        // 新 current 自然结束 → 仍暂停在其逻辑 next
        capturedAudioEnd()(lastSetAudio().item, null);
        await controller.setRate(1);
        const after = lastSetAudio();
        expect(after.item).toMatchObject({ id: 'a' });
        expect(after.autoPlay).toBe(false);
    });

    it('曲终后标志真正清零：第二次曲终不再拦截', async () => {
        const { controller } = makeController();
        await controller.setup();
        await controller.play(A);
        await controller.setPauseAfterCurrent(true);

        capturedAudioEnd()(lastSetAudio().item, null);
        await controller.setRate(1);
        expect(lastSetAudio().autoPlay).toBe(false); // 第一次：暂停

        // 第二次曲终（标志已消费）→ 走原有续播路径
        capturedAudioEnd()(lastSetAudio().item, null);
        await controller.setRate(1);
        expect(lastSetAudio().autoPlay).toBe(true);
    });

    it('桥调用失败时回滚标志，允许重试', async () => {
        const { controller } = makeController();
        await controller.setup();
        await controller.play(A);
        engine.setNext.mockRejectedValueOnce(new Error('bridge down'));

        await controller.setPauseAfterCurrent(true); // reconciler 吞掉异常
        engine.setNext.mockClear();

        // 标志已回滚 → 同值不会被短路，重试真正下发 null
        await controller.setPauseAfterCurrent(true);
        expect(engine.setNext).toHaveBeenLastCalledWith(null);
    });

    it('撤 next 没赶上（原生仍晋升）时优雅降级：晚一首停，不会失效', async () => {
        const { controller } = makeController();
        await controller.setup();
        await controller.play(A);
        await controller.setPauseAfterCurrent(true);
        engine.setNext.mockClear();

        // 竞态：setNext(null) 未在曲尾前落到原生，A 播完后 B 被晋升并出声
        const promotedB = {
            platform: 'demo',
            id: 'b',
            slotId: 999,
            cacheKey: 'demo:b:standard',
        } as unknown as AudioItem;
        capturedAudioEnd()(lastSetAudio().item, promotedB);
        await controller.setRate(1);

        // 标志在 promoted 分支未被消费 → 立刻把 B 的 next 也压成 null
        expect(engine.setNext).toHaveBeenLastCalledWith(null);

        // B 播完时已无处可晋升 → 落到暂停，整体只是晚一首
        capturedAudioEnd()(promotedB, null);
        await controller.setRate(1);
        expect(lastSetAudio().autoPlay).toBe(false);
    });

    it('标志变化对外广播：置位、被曲终消费各发一次，同值不重发', async () => {
        const { controller, hooks } = makeController();
        const onChange = hooks.onPauseAfterCurrentChange as jest.Mock;
        await controller.setup();
        await controller.play(A);
        onChange.mockClear();

        await controller.setPauseAfterCurrent(true);
        expect(onChange.mock.calls).toEqual([[true]]);

        await controller.setPauseAfterCurrent(true); // 同值
        expect(onChange.mock.calls).toEqual([[true]]);

        // 曲终消费 → 广播 false，消费方据此给「等待当前曲结束」收口
        capturedAudioEnd()(lastSetAudio().item, null);
        await controller.setRate(1);
        expect(onChange.mock.calls).toEqual([[true], [false]]);
    });

    it('竞态降级路径下标志不提前释放：原生仍晋升时不广播 false', async () => {
        const { controller, hooks } = makeController();
        const onChange = hooks.onPauseAfterCurrentChange as jest.Mock;
        await controller.setup();
        await controller.play(A);
        await controller.setPauseAfterCurrent(true);
        onChange.mockClear();

        const promotedB = {
            platform: 'demo',
            id: 'b',
            slotId: 999,
            cacheKey: 'demo:b:standard',
        } as unknown as AudioItem;
        capturedAudioEnd()(lastSetAudio().item, promotedB);
        await controller.setRate(1);

        // 标志还要管下一首，此刻不能说「已消费」，否则消费方会早收一首
        expect(onChange).not.toHaveBeenCalled();

        capturedAudioEnd()(promotedB, null);
        await controller.setRate(1);
        expect(onChange).toHaveBeenLastCalledWith(false);
    });

    it('桥失败时不广播假变更（否则与「被曲终消费」同形无从分辨）', async () => {
        const { controller, hooks } = makeController();
        const onChange = hooks.onPauseAfterCurrentChange as jest.Mock;
        await controller.setup();
        await controller.play(A);
        onChange.mockClear();
        engine.setNext.mockRejectedValueOnce(new Error('bridge down'));

        await controller.setPauseAfterCurrent(true);
        expect(onChange).not.toHaveBeenCalled(); // 没落地就不该说变了

        await controller.setPauseAfterCurrent(true); // 已回滚 → 重试能真下发
        expect(onChange.mock.calls).toEqual([[true]]);
    });

    it('reset 清场时一并清标志（队列空了不会再有曲终事件）', async () => {
        const { controller, hooks } = makeController();
        const onChange = hooks.onPauseAfterCurrentChange as jest.Mock;
        await controller.setup();
        await controller.play(A);
        await controller.setPauseAfterCurrent(true);
        onChange.mockClear();

        await controller.reset();
        expect(onChange).toHaveBeenLastCalledWith(false);
    });

    it('Single 循环下标志优先：放完这一遍即停，不再循环', async () => {
        const { controller } = makeController(RepeatMode.Single);
        await controller.setup();
        await controller.play(A);
        await controller.setPauseAfterCurrent(true);
        expect(engine.setNext).toHaveBeenLastCalledWith(null);

        const endedItem = lastSetAudio().item;
        capturedAudioEnd()(endedItem, null);
        await controller.setRate(1);

        // Single 的逻辑 next 是同曲 → 载入自身但不出声
        const after = lastSetAudio();
        expect(after.item).toMatchObject({ id: 'a' });
        expect(after.autoPlay).toBe(false);
    });

    it('未置位时原生未晋升仍续播（回归：装载失败恢复路径不受影响）', async () => {
        const { controller } = makeController();
        await controller.setup();
        await controller.play(A);
        const endedItem = lastSetAudio().item;

        capturedAudioEnd()(endedItem, null);
        await controller.setRate(1);

        const after = lastSetAudio();
        expect(after.item).toMatchObject({ id: 'b' });
        expect(after.autoPlay).toBe(true);
    });
});

describe('SlotController · 原生侧的播放 / 暂停', () => {
    it('耳机暂停后换音质：按暂停意图重载，不自己响起来', async () => {
        const { controller, hooks } = makeController();
        await controller.setup();
        await controller.play(A);

        remotePlayPause('pause');
        await flush();
        engine.pause.mockClear();
        hooks.getPreferredQuality = () => 'high';
        await controller.reloadCurrentWithPreferredQuality();

        expect(lastSetAudio().autoPlay).toBe(false);
        // 只同步意图，不回头命令原生
        expect(engine.pause).not.toHaveBeenCalled();
    });

    it('App 内暂停后用耳机恢复，再遇源错误仍自动跳歌', async () => {
        const { controller } = makeController();
        await controller.setup();
        await controller.play(A);
        await controller.pause();
        engine.play.mockClear();

        remotePlayPause('play');
        await flush();
        expect(engine.play).not.toHaveBeenCalled();

        capturedError()({ code: 'E_RESOLVE', item: lastSetAudio().item });
        await flush();
        await finishAutoSkip();
        expect(lastSetAudio().item.id).toBe(B.id);
    });

    it('停止态收到远程暂停仍保持停止：之后的恢复重建当前槽', async () => {
        const { controller } = makeController();
        await controller.setup();
        await controller.play(A);
        await controller.stop();
        engine.setAudio.mockClear();

        remotePlayPause('pause');
        await flush();
        await controller.resume();

        expect(engine.setAudio).toHaveBeenCalledTimes(1);
        expect(engine.play).not.toHaveBeenCalled();
    });
});

describe('SlotController · 重建当前槽沿用原生实际意图（Android）', () => {
    /** 换音质重建当前槽，返回原生最终是否在出声 */
    async function reloadSounding(
        controller: SlotController,
        hooks: SlotHooks,
        quality: QualityKey,
    ): Promise<boolean> {
        hooks.getPreferredQuality = () => quality;
        await controller.reloadCurrentWithPreferredQuality();
        return mockNative.playWhenReady && !mockNative.stopped;
    }

    it('重建交给原生沿用意图（keepIntent）', async () => {
        const { controller, hooks } = makeController();
        await controller.setup();
        await controller.play(A);

        await reloadSounding(controller, hooks, 'high');

        expect(engine.setAudio.mock.calls.at(-1)?.[3]).toBe(true);
    });

    it('暂停命令在桥上同步抛错（原生仍在播）：继续出声；随后远程暂停则不出声', async () => {
        const { controller, hooks } = makeController();
        await controller.setup();
        await controller.play(A);
        engine.pause.mockImplementationOnce(() => {
            throw new Error('bridge');
        });
        await controller.pause();

        expect(await reloadSounding(controller, hooks, 'high')).toBe(true);

        remotePlayPause('pause');
        await flush();
        expect(await reloadSounding(controller, hooks, 'super')).toBe(false);
    });

    it('远程暂停先在原生执行、App 内恢复在后、暂停事件迟到：继续出声', async () => {
        const { controller, hooks } = makeController();
        await controller.setup();
        await controller.play(A);
        mockNative.playWhenReady = false; // 原生已执行远程暂停，事件尚未送达

        await controller.resume();
        capturedRemote()({ command: 'pause' }); // 迟到的事件
        await flush();

        expect(await reloadSounding(controller, hooks, 'high')).toBe(true);
    });

    it('App 内恢复在前、远程暂停在后：不出声', async () => {
        const { controller, hooks } = makeController();
        await controller.setup();
        await controller.play(A);
        await controller.pause();

        await controller.resume();
        remotePlayPause('pause');
        await flush();

        expect(await reloadSounding(controller, hooks, 'high')).toBe(false);
    });

    it('远程暂停插在 JS 决定重建之后、原生执行 setAudio 之前：不出声', async () => {
        const { controller, hooks } = makeController();
        await controller.setup();
        await controller.play(A);
        const apply = engine.setAudio.getMockImplementation();
        engine.setAudio.mockImplementationOnce(async (...args) => {
            mockNative.playWhenReady = false; // 耳机暂停先在原生生效
            await apply?.(...args);
        });

        expect(await reloadSounding(controller, hooks, 'high')).toBe(false);
    });

    it('切歌的 setAudio 被拒、账本回滚：重建仍沿用原生实际意图', async () => {
        const { controller, hooks } = makeController();
        await controller.setup();
        await controller.play(A);
        mockNative.playWhenReady = false; // 远程暂停，事件丢失
        engine.setAudio.mockRejectedValueOnce(new Error('rejected'));
        await controller.skipToNext();

        expect(await reloadSounding(controller, hooks, 'high')).toBe(false);
    });

    it('原生已远程停止、停止事件到达前执行的出错重载：不出声', async () => {
        const { controller } = makeController();
        await controller.setup();
        await controller.play(A);
        mockNative.stopped = true; // 原生已自行停止，事件尚未送达
        mockNative.state = 'stopped';

        capturedError()({ code: 'E_SOURCE', item: lastSetAudio().item });
        await flush();

        expect(mockNative.playWhenReady && !mockNative.stopped).toBe(false);
    });

    it('JS 停止后迟到的远程播放事件：换音质不自响', async () => {
        const { controller, hooks } = makeController();
        await controller.setup();
        await controller.play(A); // 远程播放早已在原生生效（本就在播）
        await controller.stop();
        engine.setAudio.mockClear();

        capturedRemote()({ command: 'play' }); // 迟到
        await flush();
        expect(await reloadSounding(controller, hooks, 'high')).toBe(false);
    });

    it('JS 记为停止、远程播放已让原生重新出声（事件丢失）：按原生纠偏，恢复不从头重建', async () => {
        const { controller, hooks } = makeController();
        await controller.setup();
        await controller.play(A);
        await controller.stop();
        mockNative.playWhenReady = true;
        mockNative.stopped = false;
        mockNative.state = 'playing';
        engine.setAudio.mockClear();

        await controller.resume();
        expect(engine.setAudio).not.toHaveBeenCalled();

        expect(await reloadSounding(controller, hooks, 'high')).toBe(true);
        expect(engine.setAudio).toHaveBeenCalledTimes(1);
    });

    it('出错重载当前槽：沿用原生意图', async () => {
        const { controller } = makeController();
        await controller.setup();
        await controller.play(A);
        mockNative.playWhenReady = false;

        capturedError()({ code: 'E_SOURCE', item: lastSetAudio().item });
        await flush();

        expect(engine.setAudio.mock.calls.at(-1)?.[3]).toBe(true);
        expect(mockNative.playWhenReady).toBe(false);
    });

    it('流类型纠正重发当前槽：沿用原生意图', async () => {
        const resolve = jest.fn(async () => ({
            ok: true as const,
            source: {
                source: { url: 'https://cdn/a.m3u8' },
                streamType: StreamType.Hls,
                quality: 'standard' as const,
            },
        }));
        const { controller } = makeController(RepeatMode.Queue, { resolve });
        await controller.setup();
        await controller.play(A);
        const first = lastSetAudio().item;
        mockNative.playWhenReady = false;

        await capturedResolveSource()(first);
        await flush();

        expect(lastSetAudio().item.slotId).not.toBe(first.slotId);
        expect(engine.setAudio.mock.calls.at(-1)?.[3]).toBe(true);
        expect(mockNative.playWhenReady).toBe(false);
    });

    it('出错待跳期间远程暂停（事件丢失）：不自动跳歌', async () => {
        const { controller } = makeController();
        await controller.setup();
        await controller.play(A);

        capturedError()({ code: 'E_RESOLVE', item: lastSetAudio().item });
        await flush();
        mockNative.playWhenReady = false;
        await finishAutoSkip();

        expect(lastSetAudio().item.id).toBe(A.id);
    });

    it('自动跳歌判断在播之后用户才暂停：跳过去的那首不出声', async () => {
        const { controller } = makeController();
        await controller.setup();
        await controller.play(A);
        capturedError()({ code: 'E_RESOLVE', item: lastSetAudio().item });
        await flush();
        const apply = engine.setAudio.getMockImplementation();
        engine.setAudio.mockImplementationOnce(async (...args) => {
            mockNative.playWhenReady = false;
            await apply?.(...args);
        });

        await finishAutoSkip();

        expect(lastSetAudio().item.id).toBe(B.id);
        expect(mockNative.playWhenReady).toBe(false);
    });

    it('自动跳歌前查询失败：回退 JS 意图照常跳', async () => {
        const { controller } = makeController();
        await controller.setup();
        await controller.play(A);
        capturedError()({ code: 'E_RESOLVE', item: lastSetAudio().item });
        await flush();
        engine.getPlayWhenReady.mockRejectedValueOnce(new Error('bridge'));

        await finishAutoSkip();

        expect(lastSetAudio().item.id).toBe(B.id);
    });
});

describe('SlotController · 原生停止态与意图校正（Android）', () => {
    it('原生已远程停止、排队的出错重载被原生拒绝：保持停止，之后恢复走停止后重建', async () => {
        const { controller } = makeController();
        await controller.setup();
        await controller.play(A);
        const first = lastSetAudio().item;
        mockNative.stopped = true; // 远程停止已在原生生效，事件尚未处理
        mockNative.state = 'stopped';

        capturedError()({ code: 'E_SOURCE', item: first });
        await flush();
        expect(mockNative.stopped).toBe(true);
        expect(mockNative.state).toBe('stopped');

        engine.setAudio.mockClear();
        engine.play.mockClear();
        await controller.resume();

        // 停止后恢复：按当前曲重建并出声，而不是原位 play
        expect(engine.play).not.toHaveBeenCalled();
        expect(lastSetAudio()).toMatchObject({
            item: { id: A.id },
            autoPlay: true,
        });
        expect(engine.setAudio.mock.calls.at(-1)?.[3]).toBeFalsy();
    });

    it('出错待跳期间原生被远程停止：不跳，停止态不被改写', async () => {
        const { controller } = makeController();
        await controller.setup();
        await controller.play(A);
        capturedError()({ code: 'E_DECODE', item: lastSetAudio().item });
        await flush();
        mockNative.stopped = true;
        mockNative.state = 'stopped';
        engine.setAudio.mockClear();

        await finishAutoSkip();

        expect(engine.setAudio).not.toHaveBeenCalled();
        expect(mockNative.stopped).toBe(true);
    });

    it('读到「在播」后紧接着远程停止：重建被拒，不出声并记为停止', async () => {
        const { controller, hooks } = makeController();
        await controller.setup();
        await controller.play(A);
        engine.getPlayWhenReady.mockImplementationOnce(async () => {
            mockNative.stopped = true; // 读完立刻被远程停止
            mockNative.state = 'stopped';
            return true;
        });

        hooks.getPreferredQuality = () => 'high';
        await controller.reloadCurrentWithPreferredQuality();
        expect(mockNative.stopped).toBe(true);

        engine.setAudio.mockClear();
        engine.play.mockClear();
        await controller.resume();
        expect(engine.play).not.toHaveBeenCalled();
        expect(engine.setAudio).toHaveBeenCalledTimes(1);
    });

    it('读到「暂停」后紧接着远程播放：重建沿用原生意图照常出声', async () => {
        const { controller, hooks } = makeController();
        await controller.setup();
        await controller.play(A);
        await controller.pause();
        engine.getPlayWhenReady.mockImplementationOnce(async () => {
            mockNative.playWhenReady = true; // 读完立刻被远程播放
            mockNative.state = 'playing';
            return false;
        });

        hooks.getPreferredQuality = () => 'high';
        await controller.reloadCurrentWithPreferredQuality();

        expect(mockNative.playWhenReady && !mockNative.stopped).toBe(true);
    });
});

describe('SlotController · iOS 语义（重建沿用原生意图，远程意图按事件同步）', () => {
    beforeEach(() => {
        mockDevice.os = 'ios';
    });

    it('出错重载不静音', async () => {
        const { controller } = makeController();
        await controller.setup();
        await controller.play(A);

        capturedError()({ code: 'E_SOURCE', item: lastSetAudio().item });
        await flush();

        expect(lastSetAudio()).toMatchObject({
            item: { id: A.id },
            autoPlay: true,
        });
        expect(engine.setAudio.mock.calls.at(-1)?.[3]).toBe(true);
    });

    it('换音质已入队后锁屏暂停：重建沿用原生意图，最终不出声', async () => {
        const { controller, hooks } = makeController();
        await controller.setup();
        await controller.play(A);

        hooks.getPreferredQuality = () => 'high';
        const reload = controller.reloadCurrentWithPreferredQuality();
        remotePlayPause('pause'); // 原生已暂停，事件排在重建之后
        await reload;
        await flush();

        expect(mockNative.playWhenReady && !mockNative.stopped).toBe(false);
    });

    it('原生先暂停、App 内恢复、旧暂停事件迟到，再出 E_RESOLVE：照常跳下一首', async () => {
        const { controller } = makeController();
        await controller.setup();
        await controller.play(A);
        mockNative.playWhenReady = false; // 原生已执行远程暂停，事件尚未送达

        await controller.resume();
        capturedRemote()({ command: 'pause' }); // 迟到的事件
        await flush();
        capturedError()({ code: 'E_RESOLVE', item: lastSetAudio().item });
        await flush();
        await finishAutoSkip();

        expect(lastSetAudio()).toMatchObject({
            item: { id: B.id },
            autoPlay: true,
        });
    });

    it('出错自动跳歌照常', async () => {
        const { controller } = makeController();
        await controller.setup();
        await controller.play(A);

        capturedError()({ code: 'E_RESOLVE', item: lastSetAudio().item });
        await flush();
        await finishAutoSkip();

        expect(lastSetAudio()).toMatchObject({
            item: { id: B.id },
            autoPlay: true,
        });
    });

    it('暂停载入后出错重载、换音质都不自响', async () => {
        const { controller, hooks } = makeController();
        await controller.setup();
        await controller.load(A);

        capturedError()({ code: 'E_SOURCE', item: lastSetAudio().item });
        await flush();
        expect(lastSetAudio().autoPlay).toBe(false);

        hooks.getPreferredQuality = () => 'high';
        await controller.reloadCurrentWithPreferredQuality();
        expect(lastSetAudio().autoPlay).toBe(false);
    });

    it('锁屏暂停后换音质仍暂停', async () => {
        const { controller, hooks } = makeController();
        await controller.setup();
        await controller.play(A);

        remotePlayPause('pause');
        await flush();
        hooks.getPreferredQuality = () => 'high';
        await controller.reloadCurrentWithPreferredQuality();

        expect(lastSetAudio().autoPlay).toBe(false);
    });

    it('锁屏播放后换音质照常出声', async () => {
        const { controller, hooks } = makeController();
        await controller.setup();
        await controller.load(A);

        remotePlayPause('play');
        await flush();
        hooks.getPreferredQuality = () => 'high';
        await controller.reloadCurrentWithPreferredQuality();

        expect(lastSetAudio().autoPlay).toBe(true);
    });
});

describe('SlotController · 远程停止', () => {
    it('Android：原生仍是停止态才收尾，之后恢复会重建当前槽', async () => {
        const { controller } = makeController();
        await controller.setup();
        await controller.play(A);
        mockNative.stopped = true; // 原生已自行停止
        mockNative.state = 'stopped';
        engine.stop.mockClear();

        capturedRemote()({ command: 'stop' });
        await flush();
        engine.setAudio.mockClear();
        await controller.resume();

        expect(engine.stop).not.toHaveBeenCalled();
        expect(engine.setAudio).toHaveBeenCalledTimes(1);
    });

    it('Android：停止事件迟到、App 已恢复播放：不再停播', async () => {
        const { controller, hooks } = makeController();
        await controller.setup();
        await controller.play(A);
        mockNative.stopped = true;
        mockNative.state = 'stopped';
        await controller.resume(); // 原生恢复
        engine.stop.mockClear();

        capturedRemote()({ command: 'stop' });
        await flush();

        expect(engine.stop).not.toHaveBeenCalled();
        // 意图未被改成停止：换音质照常重建并出声
        engine.setAudio.mockClear();
        hooks.getPreferredQuality = () => 'high';
        await controller.reloadCurrentWithPreferredQuality();
        expect(engine.setAudio).toHaveBeenCalledTimes(1);
        expect(lastSetAudio().autoPlay).toBe(true);
    });

    it('iOS：原生不自停，照旧由 JS 执行 stop', async () => {
        mockDevice.os = 'ios';
        const { controller } = makeController();
        await controller.setup();
        await controller.play(A);
        engine.stop.mockClear();

        capturedRemote()({ command: 'stop' });
        await flush();

        expect(engine.stop).toHaveBeenCalledTimes(1);
    });
});

describe('SlotController · 当前曲不在队列时切歌', () => {
    const C = track('c');

    it('下一首回落到队首', async () => {
        const { controller } = makeController();
        await controller.setup();
        await controller.play(C);
        expect(lastSetAudio().next).toBeNull();

        await controller.skipToNext();
        expect(lastSetAudio().item.id).toBe(A.id);
    });

    it('上一首回落到队首', async () => {
        const { controller } = makeController();
        await controller.setup();
        await controller.play(C);

        await controller.skipToPrevious();
        expect(lastSetAudio().item.id).toBe(A.id);
    });

    it('远程下一首同样生效', async () => {
        const { controller } = makeController();
        await controller.setup();
        await controller.play(C);

        capturedRemote()({ command: 'next' });
        await flush();
        expect(lastSetAudio().item.id).toBe(A.id);
    });
});

describe('SlotController · 字节缓存键', () => {
    it.each([
        [true, { url: 'https://cdn/a.mp3', cacheByKey: false }],
        [undefined, { url: 'https://cdn/a.mp3' }],
    ])('approximate=%s 时交给原生的源为 %j', async (approximate, expected) => {
        const resolve = jest.fn(async () => ({
            ok: true as const,
            source: {
                source: { url: 'https://cdn/a.mp3' },
                streamType: StreamType.Progressive,
                quality: 'high' as const,
                approximate,
            },
        }));
        const { controller } = makeController(RepeatMode.Queue, { resolve });
        await controller.setup();
        await controller.play(A);

        expect(await capturedResolveSource()(lastSetAudio().item)).toEqual(
            expected,
        );
    });
});

describe('SlotController · 外部控制器点播', () => {
    it('有效：在事务内先改队列再以暂停意图装入两槽，回报本次 slotId', async () => {
        const { controller } = makeController(
            RepeatMode.Queue,
            {},
            makeQueue([A, B]),
        );
        await controller.setup();
        const prepare = jest.fn(() => A);
        const result = await controller.loadForController({
            prepare,
            isValid: () => true,
            isStillValid: () => true,
        });
        const { item, autoPlay, next } = lastSetAudio();
        expect(prepare).toHaveBeenCalledTimes(1);
        expect(item).toMatchObject({ id: A.id });
        expect(autoPlay).toBe(false);
        expect(next).toMatchObject({ id: B.id });
        expect(result).toEqual({ status: 'loaded', slotId: item.slotId });
    });

    it('前序命令阻塞期间失效：轮到它时队列与当前曲都不动', async () => {
        const { controller } = makeController(
            RepeatMode.Queue,
            {},
            makeQueue([A, B]),
        );
        await controller.setup();
        await controller.play(A);
        const callsBefore = engine.setAudio.mock.calls.length;
        let release: () => void = () => {};
        engine.setAudio.mockImplementationOnce(
            () => new Promise<void>(resolve => (release = resolve)),
        );
        const blocking = controller.play(B);
        let valid = true;
        const prepare = jest.fn(() => A);
        const pending = controller.loadForController({
            prepare,
            isValid: () => valid,
            isStillValid: () => valid,
        });
        // 等前序命令真正卡在原生调用上，再让点播过期
        for (
            let i = 0;
            i < 50 && engine.setAudio.mock.calls.length === callsBefore;
            i++
        ) {
            await new Promise(resolve => setTimeout(resolve, 0));
        }
        valid = false;
        release();
        await blocking;
        expect(await pending).toEqual({ status: 'cancelled' });
        expect(prepare).not.toHaveBeenCalled();
        expect(engine.setAudio).toHaveBeenCalledTimes(callsBefore + 1);
        expect(lastSetAudio().item).toMatchObject({ id: B.id });
    });

    it('原生拒绝装槽（重选当前曲被拒）：回报失败、账本回滚', async () => {
        const { controller } = makeController(
            RepeatMode.Queue,
            {},
            makeQueue([A, B]),
        );
        await controller.setup();
        await controller.play(A);
        engine.setAudio.mockRejectedValueOnce(new Error('E_BAD_ITEM'));
        const result = await controller.loadForController({
            prepare: () => A,
            isValid: () => true,
            isStillValid: () => true,
        });
        expect(result).toEqual({ status: 'failed' });
    });

    it('起播位置：同一事务里装槽后紧接着定位并记恢复点', async () => {
        const { controller } = makeController(
            RepeatMode.Queue,
            {},
            makeQueue([A, B]),
        );
        await controller.setup();
        const order: string[] = [];
        engine.setAudio.mockImplementationOnce(async () => {
            order.push('setAudio');
        });
        engine.seekTo.mockImplementationOnce(async (seconds: number) => {
            order.push(`seekTo:${seconds}`);
        });
        const onPositioned = jest.fn((seconds: number) =>
            order.push(`positioned:${seconds}`),
        );
        const result = await controller.loadForController({
            prepare: () => A,
            isValid: () => true,
            isStillValid: () => true,
            startPosition: 12.5,
            onPositioned,
        });
        expect(result.status).toBe('loaded');
        expect(order).toEqual(['setAudio', 'seekTo:12.5', 'positioned:12.5']);
    });

    it('装好后定位前失效（如引擎被停止）：不定位、不记恢复点，仍报已装入', async () => {
        const { controller } = makeController(
            RepeatMode.Queue,
            {},
            makeQueue([A, B]),
        );
        await controller.setup();
        let valid = true;
        engine.setAudio.mockImplementationOnce(async () => {
            valid = false;
        });
        engine.seekTo.mockClear();
        const onPositioned = jest.fn();
        const result = await controller.loadForController({
            prepare: () => A,
            isValid: () => true,
            isStillValid: () => valid,
            startPosition: 12.5,
            onPositioned,
        });
        expect(result.status).toBe('loaded');
        expect(engine.seekTo).not.toHaveBeenCalled();
        expect(onPositioned).not.toHaveBeenCalled();
    });

    it('装好时已过开始余量、未到实际截止：照常定位并报已装入；过了实际截止：不定位、仍报已装入', async () => {
        const { controller } = makeController(
            RepeatMode.Queue,
            {},
            makeQueue([A, B]),
        );
        await controller.setup();
        // 开始装时两项都有效；装槽返回时开始余量已过（isValid 假）但实际截止未到（isStillValid 真）
        let canStart = true;
        let stillValid = true;
        engine.setAudio.mockImplementationOnce(async () => {
            canStart = false;
        });
        engine.seekTo.mockClear();
        const onPositioned = jest.fn();
        const inTime = await controller.loadForController({
            prepare: () => A,
            isValid: () => canStart,
            isStillValid: () => stillValid,
            startPosition: 12.5,
            onPositioned,
        });
        expect(inTime.status).toBe('loaded');
        expect(engine.seekTo).toHaveBeenCalledWith(12.5);
        expect(onPositioned).toHaveBeenCalledWith(12.5);

        canStart = true;
        engine.setAudio.mockImplementationOnce(async () => {
            stillValid = false;
        });
        engine.seekTo.mockClear();
        onPositioned.mockClear();
        const late = await controller.loadForController({
            prepare: () => B,
            isValid: () => canStart,
            isStillValid: () => stillValid,
            startPosition: 12.5,
            onPositioned,
        });
        expect(late.status).toBe('loaded');
        expect(engine.seekTo).not.toHaveBeenCalled();
        expect(onPositioned).not.toHaveBeenCalled();
    });

    it('装好后定位失败：尽力而为，仍报已装入', async () => {
        const { controller } = makeController(
            RepeatMode.Queue,
            {},
            makeQueue([A, B]),
        );
        await controller.setup();
        engine.seekTo.mockRejectedValueOnce(new Error('seek failed'));
        const onPositioned = jest.fn();
        const result = await controller.loadForController({
            prepare: () => A,
            isValid: () => true,
            isStillValid: () => true,
            startPosition: 12.5,
            onPositioned,
        });
        expect(result.status).toBe('loaded');
        expect(onPositioned).not.toHaveBeenCalled();
    });

    it('事务内出错（改队列抛错）：报失败而不是已失效', async () => {
        const { controller } = makeController(
            RepeatMode.Queue,
            {},
            makeQueue([A, B]),
        );
        await controller.setup();
        const result = await controller.loadForController({
            prepare: () => {
                throw new Error('boom');
            },
            isValid: () => true,
            isStillValid: () => true,
        });
        expect(result).toEqual({ status: 'failed' });
    });
});

describe('SlotController · 预取拉源失败', () => {
    function prefetchFails() {
        return jest
            .fn()
            .mockResolvedValueOnce({ ok: true, source: okSource })
            .mockResolvedValueOnce({ ok: false, reason: 'unavailable' })
            .mockResolvedValue({ ok: true, source: okSource });
    }

    it('用户切到预取失败的下一首：不复用那次失败，换新身份重拉源', async () => {
        const resolve = prefetchFails();
        const { controller, hooks } = makeController(
            RepeatMode.Queue,
            { resolve } as unknown as Partial<SourceResolver>,
            makeQueue([A, B, track('c')]),
        );
        await controller.setup();
        await controller.play(A);
        await capturedResolveSource()(lastSetAudio().item);
        const next = lastSetAudio().next as AudioItem;
        await capturedResolveSource()(next); // 预取失败
        await flush();

        await controller.skipToNext();
        const current = lastSetAudio().item;
        expect(current).toMatchObject({ id: 'b' });
        expect(current.slotId).not.toBe(next.slotId);
        await expect(capturedResolveSource()(current)).resolves.toBeTruthy();
        expect(resolve).toHaveBeenCalledTimes(3);
        expect(hooks.onError).not.toHaveBeenCalled();
    });

    it('自然晋升到预取失败的那首：原生补发的解析错误重拉一次，不直接判失败', async () => {
        const resolve = prefetchFails();
        const { controller, hooks } = makeController(
            RepeatMode.Queue,
            { resolve } as unknown as Partial<SourceResolver>,
            makeQueue([A, B, track('c')]),
        );
        await controller.setup();
        await controller.play(A);
        const ended = lastSetAudio().item;
        await capturedResolveSource()(ended);
        const promoted = lastSetAudio().next as AudioItem;
        await capturedResolveSource()(promoted); // 预取失败
        await flush();
        engine.setAudio.mockClear();

        capturedAudioEnd()(ended, promoted);
        capturedError()({ code: 'E_RESOLVE', item: promoted });
        await flush();

        const reloaded = lastSetAudio();
        expect(reloaded.item).toMatchObject({ id: 'b' });
        expect(reloaded.item.slotId).not.toBe(promoted.slotId);
        expect(hooks.onError).not.toHaveBeenCalled();

        // 重拉后仍失败：只重拉一次，照常按出错策略处理
        capturedError()({ code: 'E_RESOLVE', item: reloaded.item });
        await flush();
        expect(hooks.onError).toHaveBeenCalledWith({
            code: 'sourceUnavailable',
            item: B,
        });
    });
});
