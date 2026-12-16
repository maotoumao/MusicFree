/**
 * similarOnly：本插件给的地址已确认播不了时的重解析——不再问本插件 / 内嵌直链，只走相似歌兜底，
 * 且仍受「播放失败时尝试更换音源」开关约束
 */
import { SourceResolver } from './sourceResolver';

import type { SourceCache } from './sourceCache';
import type { IConfig } from '@/core/config';
import type { IMediaMeta } from '@/core/mediaMeta';
import type { IPluginManager, Plugin } from '@/core/plugin';
import type { MusicItem } from '@/types';

// resolver 只用到 StreamType 这个纯枚举；桥本体在测试环境注册不了
jest.mock('@/native/audioEngine', () => ({
    StreamType: { Progressive: 'progressive', Hls: 'hls', Dash: 'dash' },
}));
// sourceCache 构造即开 MMKV（ESM，Jest 不转译）；本用例用假 cache，切断这条 import 链即可
jest.mock('@/infra/storage', () => ({
    getOrCreateMMKV: () => ({}),
    getObject: () => undefined,
    setObject: () => true,
}));
jest.mock('@/infra/network', () => ({
    getNetworkClass: async () => 'nonCellular',
    onNetworkClassChange: () => () => undefined,
}));
jest.mock('@dr.pogodin/react-native-fs', () => ({
    exists: async () => false,
}));
jest.mock('@/infra/timer', () => {
    class TimeoutError extends Error {}
    return {
        TimeoutError,
        delay: () => Promise.resolve(),
        withTimeout: <T>(promise: Promise<T>) => promise,
    };
});

/** 带内嵌直链的歌：不跳过第 2 步的话会被它截走 */
const item = {
    platform: 'demo',
    id: 's1',
    title: 't',
    url: 'https://demo/embedded.mp3',
} as MusicItem;

function pluginWith(platform: string, url: string): Plugin {
    return {
        platform,
        supportedMethods: new Set(['search', 'getMediaSource']),
        methods: {
            search: jest.fn().mockResolvedValue({
                data: [{ platform, id: 'x', title: 't' }],
            }),
            getMediaSource: jest.fn().mockResolvedValue({ url }),
        },
        definition: {},
    } as unknown as Plugin;
}

function createResolver(similarEnabled: boolean) {
    const origin = pluginWith('demo', 'https://demo/bad.mp3');
    const foreign = pluginWith('other', 'https://other/x.mp3');
    const config = {
        get: (key: string) => {
            if (key === 'basic.useCelluarNetworkPlay') {
                return true;
            }
            if (key === 'basic.tryChangeSourceWhenPlayFail') {
                return similarEnabled;
            }
            return undefined;
        },
    } as unknown as IConfig;
    const cache = {
        rememberStreamType: jest.fn(),
        resolveWith: async (
            _key: string,
            factory: () => Promise<{ resolved: unknown } | null>,
        ) => (await factory())?.resolved ?? null,
    } as unknown as SourceCache;
    const resolver = new SourceResolver({
        pluginManager: {
            pickSourcePlugin: () => origin,
            getAll: () => [origin, foreign],
            isEnabled: () => true,
        } as unknown as IPluginManager,
        mediaMeta: { getLocalFiles: () => [] } as unknown as IMediaMeta,
        config,
        cache,
    });
    return { resolver, origin };
}

describe('SourceResolver similarOnly', () => {
    it('跳过本插件与内嵌直链，直接拿相似歌', async () => {
        const { resolver, origin } = createResolver(true);

        const outcome = await resolver.resolve(item, 'standard', {
            allowSimilarFallback: true,
            similarOnly: true,
        });

        expect(origin.methods.getMediaSource).not.toHaveBeenCalled();
        expect(outcome).toMatchObject({
            ok: true,
            source: {
                source: { url: 'https://other/x.mp3' },
                approximate: true,
            },
        });
    });

    it('开关关：不换源，返回不可用', async () => {
        const { resolver, origin } = createResolver(false);

        const outcome = await resolver.resolve(item, 'standard', {
            allowSimilarFallback: true,
            similarOnly: true,
        });

        expect(origin.methods.getMediaSource).not.toHaveBeenCalled();
        expect(outcome).toEqual({ ok: false, reason: 'unavailable' });
        expect(resolver.similarFallbackEnabled()).toBe(false);
    });

    it('不带 similarOnly 时照旧先问本插件', async () => {
        const { resolver, origin } = createResolver(true);

        const outcome = await resolver.resolve(item, 'standard', {
            allowSimilarFallback: true,
        });

        expect(origin.methods.getMediaSource).toHaveBeenCalled();
        expect(outcome).toMatchObject({
            ok: true,
            source: { source: { url: 'https://demo/bad.mp3' } },
        });
    });
});
