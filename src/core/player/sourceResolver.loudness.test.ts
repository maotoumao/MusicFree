/**
 * 响度元数据随播放解析结果透传：插件 getMediaSource 与 MusicItem.source[q] 内嵌两条路径
 */
import { SourceResolver } from './sourceResolver';

import type { SourceCache } from './sourceCache';
import type { IConfig } from '@/core/config';
import type { IMediaMeta } from '@/core/mediaMeta';
import type { IPluginManager, Plugin } from '@/core/plugin';
import type { MediaSource, MusicItem, QualityKey } from '@/types';

jest.mock('@/native/audioEngine', () => ({
    StreamType: { Progressive: 'progressive', Hls: 'hls', Dash: 'dash' },
}));

jest.mock('@/infra/storage', () => ({
    getOrCreateMMKV: () => ({}),
    getObject: () => undefined,
    setObject: () => true,
}));

// 网络恒为非流量，流量闸放行
jest.mock('@/infra/network', () => ({
    getNetworkClass: () => Promise.resolve('nonCellular'),
    onNetworkClassChange: (cb: (n: string) => void) => {
        cb('nonCellular');
        return () => undefined;
    },
}));

jest.mock('@dr.pogodin/react-native-fs', () => ({
    exists: () => Promise.resolve(false),
}));

jest.mock('@/infra/timer', () => {
    class TimeoutError extends Error {}
    return {
        TimeoutError,
        delay: () => Promise.resolve(),
        withTimeout: <T>(promise: Promise<T>) => promise,
    };
});

const baseItem = { platform: 'demo', id: 's1', title: 't' } as MusicItem;

function createResolver(
    getMediaSource?: (q: QualityKey) => MediaSource | null,
) {
    const plugin = getMediaSource
        ? ({
              supportedMethods: new Set(['getMediaSource']),
              methods: {
                  getMediaSource: async (_m: MusicItem, q: QualityKey) =>
                      getMediaSource(q),
              },
          } as unknown as Plugin)
        : undefined;
    const cache = {
        rememberStreamType: () => undefined,
        resolveWith: async (
            _key: string,
            factory: () => Promise<{ resolved: unknown } | null>,
        ) => (await factory())?.resolved ?? null,
    } as unknown as SourceCache;
    return new SourceResolver({
        pluginManager: {
            pickSourcePlugin: () => plugin,
            getAll: () => [],
            isEnabled: () => true,
        } as unknown as IPluginManager,
        mediaMeta: { getLocalFiles: () => [] } as unknown as IMediaMeta,
        config: {
            get: (key: string) =>
                key === 'basic.useCelluarNetworkPlay' ? true : undefined,
        } as unknown as IConfig,
        cache,
    });
}

describe('插件 getMediaSource 结果', () => {
    it('合法的 loudness / peak 带到解析结果', async () => {
        const resolver = createResolver(() => ({
            url: 'https://x/a.flac',
            loudness: -9.4,
            peak: -0.3,
        }));
        expect(await resolver.resolve(baseItem, 'standard')).toEqual({
            ok: true,
            source: {
                source: { url: 'https://x/a.flac' },
                streamType: 'progressive',
                quality: 'standard',
                loudness: -9.4,
                peak: -0.3,
            },
        });
    });

    it('非法字段不进解析结果，另一字段照常', async () => {
        const resolver = createResolver(() => ({
            url: 'https://x/a.flac',
            loudness: 1,
            peak: -1,
        }));
        const outcome = await resolver.resolve(baseItem, 'standard');
        expect(outcome.ok && outcome.source).toEqual({
            source: { url: 'https://x/a.flac' },
            streamType: 'progressive',
            quality: 'standard',
            peak: -1,
        });
    });

    it('音质回退的结果照旧标不精确，并带上实际命中档的值', async () => {
        const resolver = createResolver(q =>
            q === 'high'
                ? { url: 'https://x/h.flac', loudness: -8, peak: 0 }
                : null,
        );
        const outcome = await resolver.resolve(baseItem, 'standard');
        expect(outcome.ok && outcome.source).toEqual({
            source: { url: 'https://x/h.flac' },
            streamType: 'progressive',
            quality: 'high',
            loudness: -8,
            peak: 0,
            approximate: true,
        });
    });
});

describe('MusicItem.source[q] 内嵌', () => {
    it('合法值带到解析结果，非法值丢掉', async () => {
        const resolver = createResolver();
        const item = {
            ...baseItem,
            source: {
                standard: {
                    url: 'https://x/s.mp3',
                    loudness: -9.6,
                    peak: Number.NaN,
                },
            },
        } as unknown as MusicItem;
        const outcome = await resolver.resolve(item, 'standard');
        expect(outcome.ok && outcome.source).toEqual({
            source: { url: 'https://x/s.mp3' },
            streamType: 'progressive',
            quality: 'standard',
            loudness: -9.6,
        });
    });

    it('没给就不出现', async () => {
        const resolver = createResolver();
        const item = {
            ...baseItem,
            source: { standard: { url: 'https://x/s.mp3' } },
        } as MusicItem;
        const outcome = await resolver.resolve(item, 'standard');
        expect(outcome.ok && outcome.source).toEqual({
            source: { url: 'https://x/s.mp3' },
            streamType: 'progressive',
            quality: 'standard',
        });
    });
});
