/**
 * 「播放失败时尝试更换音源」接到播放错误上：插件给了地址、地址本身却播不了（403 / 过期 / 地区限制）时，
 * 同插件重解析一次仍失败就跳过本插件、只走相似歌再发一次；开关关、E_RESOLVE、相似歌那一发再失败时照旧停 / 跳
 * 原生桥被 mock；resolver / cache / queue / hooks 用最小 fake
 */
const mockNative = { playWhenReady: false, stopped: false, state: 'idle' };

jest.mock('@/infra/device', () => ({ os: 'android' }));
jest.mock('@/native/audioEngine', () => ({
    audioEngine: {
        setup: jest.fn(async () => undefined),
        setAudio: jest.fn(async (_item: unknown, autoPlay: boolean) => {
            mockNative.playWhenReady = autoPlay;
            mockNative.stopped = false;
            mockNative.state = autoPlay ? 'playing' : 'paused';
        }),
        setNext: jest.fn(async () => undefined),
        reset: jest.fn(async () => undefined),
        play: jest.fn(async () => undefined),
        pause: jest.fn(async () => undefined),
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
// 出错后的延迟跳歌永不结算：只断言「进了停 / 跳策略」（onError 上报），不关心跳到哪
jest.mock('@/infra/timer', () => ({
    delay: () => new Promise<void>(() => undefined),
}));
// slots → sourceCache → infra/storage 全是原生依赖；slots 只用到其中一个纯函数
jest.mock('./sourceCache', () => ({
    sourceCacheKey: (item: { platform: string; id: string }, quality: string) =>
        `${item.platform}:${item.id}:${quality}`,
}));

import { audioEngine } from '@/native/audioEngine';
import { LOCAL_MEDIA_PLATFORM } from '@/utils/media';

import { PlayQueue } from './queue';
import { SlotController } from './slots';
import { RepeatMode } from './types';

import type { SlotHooks } from './slots';
import type { SourceResolver } from './sourceResolver';
import type { AudioItem } from '@/native/audioEngine';
import type { MusicItem } from '@/types';

const engine = audioEngine as jest.Mocked<typeof audioEngine>;

const A = { platform: 'demo', id: 'a', title: '曲 a' } as MusicItem;
const B = { platform: 'demo', id: 'b', title: '曲 b' } as MusicItem;

function makeController(similarEnabled: boolean, items = [A, B]) {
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
    const resolve = jest.fn(async (..._args: unknown[]) => ({
        ok: true as const,
        source: {
            source: { url: 'https://demo/a.mp3' },
            streamType: 'progressive',
            quality: 'standard',
        },
    }));
    const invalidate = jest.fn();
    const controller = new SlotController({
        resolver: {
            resolve,
            similarFallbackEnabled: () => similarEnabled,
        } as unknown as SourceResolver,
        cache: { getStreamType: () => undefined, invalidate } as never,
        queue,
        hooks,
    });
    return { controller, hooks, resolve, invalidate };
}

function current(): AudioItem {
    const call = engine.setAudio.mock.calls.at(-1);
    if (!call) {
        throw new Error('setAudio 未调用');
    }
    return call[0];
}

/** 模拟原生给当前曲报错 */
async function failCurrent(code: string): Promise<void> {
    const onError = engine.onError.mock.calls.at(-1)?.[0] as
        | ((error: { code: string; item: AudioItem }) => void)
        | undefined;
    onError?.({ code, item: current() });
    for (let i = 0; i < 30; i++) {
        await Promise.resolve();
    }
}

/** 模拟原生来要当前槽的音源，返回本次传给 resolver 的选项 */
async function pullCurrent(resolve: jest.Mock): Promise<unknown> {
    const pull = engine.setSourceResolver.mock.calls.at(-1)?.[0];
    await pull?.(current());
    for (let i = 0; i < 30; i++) {
        await Promise.resolve();
    }
    return resolve.mock.calls.at(-1)?.[2];
}

beforeEach(() => {
    jest.clearAllMocks();
    Object.assign(mockNative, {
        playWhenReady: false,
        stopped: false,
        state: 'idle',
    });
});

describe('播放出错后的相似歌换源', () => {
    it('开关开：地址重试一次仍播不了，跳过本插件只走相似歌再发一次', async () => {
        const { controller, hooks, resolve, invalidate } = makeController(true);
        await controller.setup();
        await controller.play(A);
        expect(await pullCurrent(resolve)).toMatchObject({
            similarOnly: undefined,
        });

        await failCurrent('E_SOURCE'); // 第一次：同插件重解析
        expect(await pullCurrent(resolve)).toMatchObject({
            similarOnly: undefined,
        });
        await failCurrent('E_SOURCE'); // 第二次：换相似歌
        expect(engine.setAudio).toHaveBeenCalledTimes(3);
        expect(current().id).toBe(A.id);
        expect(invalidate).toHaveBeenCalledTimes(2);
        expect(await pullCurrent(resolve)).toMatchObject({
            allowSimilarFallback: true,
            similarOnly: true,
        });
        expect(hooks.onError).not.toHaveBeenCalled();
    });

    it('相似歌那一发也播不了：不再重复换源，照旧停 / 跳', async () => {
        const { controller, hooks } = makeController(true);
        await controller.setup();
        await controller.play(A);
        await failCurrent('E_SOURCE');
        await failCurrent('E_SOURCE');
        await failCurrent('E_SOURCE');
        expect(engine.setAudio).toHaveBeenCalledTimes(3);
        expect(hooks.onError).toHaveBeenCalledTimes(1);
    });

    it('开关关：与原先一致，重试一次后停 / 跳', async () => {
        const { controller, hooks } = makeController(false);
        await controller.setup();
        await controller.play(A);
        await failCurrent('E_SOURCE');
        await failCurrent('E_SOURCE');
        expect(engine.setAudio).toHaveBeenCalledTimes(2);
        expect(hooks.onError).toHaveBeenCalledTimes(1);
    });

    it('E_RESOLVE 不再换源：解析阶段已试过相似歌', async () => {
        const { controller, hooks } = makeController(true);
        await controller.setup();
        await controller.play(A);
        await failCurrent('E_RESOLVE');
        expect(engine.setAudio).toHaveBeenCalledTimes(1);
        expect(hooks.onError).toHaveBeenCalledTimes(1);
    });

    it('E_DECODE（地址返回的不是音频）不重试同插件，直接走相似歌', async () => {
        const { controller, hooks, resolve } = makeController(true);
        await controller.setup();
        await controller.play(A);
        await failCurrent('E_DECODE');
        expect(engine.setAudio).toHaveBeenCalledTimes(2);
        expect(await pullCurrent(resolve)).toMatchObject({
            similarOnly: true,
        });
        expect(hooks.onError).not.toHaveBeenCalled();
    });

    it('相似歌那一发报 E_SOURCE：重试仍只走相似歌，不回到已知坏源', async () => {
        const { controller, hooks, resolve } = makeController(true);
        await controller.setup();
        await controller.play(A);
        await failCurrent('E_DECODE'); // 直接换相似歌
        await failCurrent('E_SOURCE'); // 相似歌的地址重试一次
        expect(engine.setAudio).toHaveBeenCalledTimes(3);
        expect(await pullCurrent(resolve)).toMatchObject({
            similarOnly: true,
        });
        await failCurrent('E_SOURCE');
        expect(engine.setAudio).toHaveBeenCalledTimes(3);
        expect(hooks.onError).toHaveBeenCalledTimes(1);
    });

    it('相似歌流类型不同、按正确类型重发时仍只走相似歌', async () => {
        const { controller, resolve } = makeController(true);
        await controller.setup();
        await controller.play(A);
        await failCurrent('E_DECODE');
        resolve.mockImplementation(async () => ({
            ok: true as const,
            source: {
                source: { url: 'https://other/a.m3u8' },
                streamType: 'hls',
                quality: 'standard',
            },
        }));
        await pullCurrent(resolve); // 类型不符 → 重发该槽
        expect(engine.setAudio).toHaveBeenCalledTimes(3);
        expect(await pullCurrent(resolve)).toMatchObject({
            similarOnly: true,
        });
    });

    it('本地歌不换源：联网找相似歌会绕过流量闸', async () => {
        const local = {
            platform: LOCAL_MEDIA_PLATFORM,
            id: 'l',
            title: '本地曲',
        } as MusicItem;
        const { controller, hooks } = makeController(true, [local, B]);
        await controller.setup();
        await controller.play(local);
        await failCurrent('E_DECODE');
        expect(engine.setAudio).toHaveBeenCalledTimes(1);
        expect(hooks.onError).toHaveBeenCalledTimes(1);
    });
});
