/**
 * #746 / #751 回归：队列里有展示字段类型不对的歌（插件条目、0.x 迁移来的歌单）时，下发给原生的只有合法字段，
 * 点歌、自然续播、补充元数据都不再被原生拒掉
 * 假原生按 Android NativeAudioEngineModule.toSlotItem 的规则校验类型：string 字段必须是字符串、duration 必须是数字，
 * 否则以 E_BAD_ITEM 拒绝整次调用
 */
const mockNative = { playWhenReady: false, stopped: false, state: 'idle' };

function mockRejectIfMalformed(item: unknown): void {
    if (item === null || item === undefined) {
        return;
    }
    const m = item as Record<string, unknown>;
    const ok = (key: string, type: 'string' | 'number') =>
        m[key] === undefined || m[key] === null || typeof m[key] === type;
    const valid =
        typeof m.platform === 'string' &&
        typeof m.id === 'string' &&
        ['cacheKey', 'streamType', 'title', 'artist', 'album', 'artwork'].every(
            key => ok(key, 'string'),
        ) &&
        ok('duration', 'number') &&
        ok('slotId', 'number');
    if (!valid) {
        throw Object.assign(new Error('malformed item'), {
            code: 'E_BAD_ITEM',
        });
    }
}

jest.mock('@/infra/device', () => ({ os: 'android' }));
jest.mock('@/native/audioEngine', () => ({
    audioEngine: {
        setup: jest.fn(async () => undefined),
        setAudio: jest.fn(
            async (item: unknown, autoPlay: boolean, next: unknown) => {
                mockRejectIfMalformed(item);
                mockRejectIfMalformed(next);
                mockNative.playWhenReady = autoPlay;
                mockNative.stopped = false;
                mockNative.state = autoPlay ? 'playing' : 'paused';
            },
        ),
        setNext: jest.fn(async (next: unknown) => {
            mockRejectIfMalformed(next);
        }),
        updateMeta: jest.fn(async (item: unknown) => {
            mockRejectIfMalformed(item);
        }),
        reset: jest.fn(async () => undefined),
        play: jest.fn(async () => undefined),
        pause: jest.fn(async () => undefined),
        stop: jest.fn(async () => undefined),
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
jest.mock('@/infra/timer', () => ({
    delay: () => new Promise<void>(() => undefined),
}));
// slots → sourceCache → infra/storage 全是原生依赖；slots 只用到其中一个纯函数
jest.mock('./sourceCache', () => ({
    sourceCacheKey: (item: { platform: string; id: string }, quality: string) =>
        `${item.platform}:${item.id}:${quality}`,
}));

import { audioEngine } from '@/native/audioEngine';

import { nativeDisplayFields } from './nativeDisplay';
import { PlayQueue } from './queue';
import { SlotController } from './slots';
import { RepeatMode } from './types';

import type { SlotHooks } from './slots';
import type { SourceResolver } from './sourceResolver';
import type { AudioItem } from '@/native/audioEngine';
import type { MusicItem } from '@/types';

const engine = audioEngine as jest.Mocked<typeof audioEngine>;

/** 构造一首歌；extra 可以塞类型不对的字段，模拟插件 / 0.x 迁移来的脏数据 */
const track = (id: string, extra: Record<string, unknown> = {}): MusicItem =>
    ({ platform: 'demo', id, title: `曲 ${id}`, ...extra } as MusicItem);

function makeController(items: MusicItem[]) {
    const queue = new PlayQueue();
    queue.replace(items);
    const hooks: SlotHooks = {
        getRepeatMode: () => RepeatMode.Queue,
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
        resolver: {} as SourceResolver,
        cache: {
            getStreamType: () => undefined,
            invalidate: jest.fn(),
        } as never,
        queue,
        hooks,
    });
    return { controller, hooks };
}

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

function lastSetAudio() {
    const call = engine.setAudio.mock.calls.at(-1);
    if (!call) {
        throw new Error('setAudio 未调用');
    }
    return { item: call[0], next: call[2] };
}

async function flush(): Promise<void> {
    for (let i = 0; i < 20; i++) {
        await Promise.resolve();
    }
}

beforeEach(() => {
    jest.clearAllMocks();
    Object.assign(mockNative, {
        playWhenReady: false,
        stopped: false,
        state: 'idle',
    });
});

describe('nativeDisplayFields', () => {
    it('只保留类型合法的展示字段', () => {
        const item = track('a', {
            title: 123,
            artist: ['x', 'y'],
            album: '',
            artwork: { url: 'x' },
            duration: '245',
        });
        expect(nativeDisplayFields(item)).toEqual({
            title: undefined,
            artist: undefined,
            album: '',
            artwork: undefined,
            duration: undefined,
        });
    });

    it('合法字段原样带出，非有限数的时长丢掉', () => {
        const item = track('a', {
            artist: '歌手',
            album: '专辑',
            artwork: 'https://x/cover.jpg',
            duration: 245,
        });
        expect(nativeDisplayFields(item)).toEqual({
            title: '曲 a',
            artist: '歌手',
            album: '专辑',
            artwork: 'https://x/cover.jpg',
            duration: 245,
        });
        expect(
            nativeDisplayFields(track('b', { duration: Number.NaN })).duration,
        ).toBeUndefined();
    });
});

describe('SlotController 下发给原生的展示字段', () => {
    it('下一首字段类型不对时，点歌照常起播', async () => {
        const A = track('a');
        const B = track('b', { artist: ['x', 'y'], duration: '245' });
        const { controller, hooks } = makeController([A, B]);
        await controller.setup();
        await controller.play(A);

        await expect(
            engine.setAudio.mock.results.at(-1)?.value,
        ).resolves.toBeUndefined();
        expect(hooks.onCurrentChange).toHaveBeenLastCalledWith(A);
        const { next } = lastSetAudio();
        expect(next).toMatchObject({ id: 'b', title: '曲 b' });
        expect(next?.artist).toBeUndefined();
        expect(next?.duration).toBeUndefined();
        // 队列里存的原数据不动
        expect(B.duration).toBe('245');
    });

    it('点的歌自身字段类型不对，也能起播', async () => {
        const A = track('a', { title: 2012, artwork: { url: 'x' } });
        const { controller, hooks } = makeController([A, track('b')]);
        await controller.setup();
        await controller.play(A);

        expect(hooks.onCurrentChange).toHaveBeenLastCalledWith(A);
        const { item } = lastSetAudio();
        expect(item.title).toBeUndefined();
        expect(item.artwork).toBeUndefined();
    });

    it('自然续播到字段类型不对的歌，不会静默停住', async () => {
        const A = track('a');
        const B = track('b');
        const C = track('c', { duration: '245', title: 123 });
        const { controller, hooks } = makeController([A, B, C, track('d')]);
        await controller.setup();
        await controller.play(A);
        const { item: a, next: b } = lastSetAudio();
        if (!b) {
            throw new Error('应带下一首');
        }

        // A 播完，原生晋升 B；JS 补下一首 C
        capturedAudioEnd()(a, b);
        await flush();
        await expect(
            engine.setNext.mock.results.at(-1)?.value,
        ).resolves.toBeUndefined();
        const c = engine.setNext.mock.calls.at(-1)?.[0];
        if (!c) {
            throw new Error('应补下一首');
        }
        expect(c).toMatchObject({ id: 'c' });

        // B 播完，原生晋升 C
        capturedAudioEnd()(b, c);
        await flush();
        expect(hooks.onCurrentChange).toHaveBeenLastCalledWith(C);
        expect(hooks.onError).not.toHaveBeenCalled();
    });

    it('补充元数据时类型不对的字段不下发', async () => {
        const A = track('a');
        const { controller } = makeController([A, track('b')]);
        await controller.setup();
        await controller.play(A);

        await controller.updateCurrentMeta(
            track('a', { title: '新标题', artwork: { url: 'x' } }),
        );
        await expect(
            engine.updateMeta.mock.results.at(-1)?.value,
        ).resolves.toBeUndefined();
        expect(engine.updateMeta.mock.calls.at(-1)?.[0]).toMatchObject({
            title: '新标题',
            artwork: undefined,
        });
    });
});
