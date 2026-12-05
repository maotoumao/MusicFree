import { atomStore } from '@/utils/atomStore';

import { hasEmbeddedLyric } from './legacyCompat';
import { lyricAtom } from './store';

import { Lyric } from '.';

import type { IConfig } from '@/core/config';
import type { IMediaMeta } from '@/core/mediaMeta';
import type { IPlayer } from '@/core/player';
import type { IPluginManager, Plugin } from '@/core/plugin';
import type { MusicItem, RawLyric } from '@/types';

/** 文件缓存恒 miss、写入恒成功、无自定义词（与 index.test.ts 同一套桩） */
jest.mock('./fileStore', () => ({
    readCachedLyric: jest.fn(async () => ({ kind: 'absent' })),
    readCustomLyric: jest.fn(async () => null),
    writeCustomLyric: jest.fn(async () => undefined),
    writeCachedLyric: jest.fn(async () => undefined),
    writeCachedMiss: jest.fn(async () => undefined),
    deleteCustomLyric: jest.fn(async () => undefined),
    pruneLyricCache: jest.fn(async () => undefined),
    pruneCustomLyricTemps: jest.fn(async () => undefined),
}));

// 0.x 上传歌词兼容要读盘：这里恒当没有，另见 legacyUploadedLyric.test.ts
jest.mock('./legacyUploadedLyric', () => ({
    readLegacyUploadedLyric: jest.fn(async () => null),
    removeLegacyUploadedLyric: jest.fn(async () => undefined),
}));

// 超时走原生 background timer；这里不触发，等同直通
jest.mock('@/infra/timer', () => ({
    delay: () => new Promise<void>(() => {}),
    withTimeout: <T>(promise: Promise<T>) => promise,
}));

function music(id: string): MusicItem {
    return {
        platform: 'p',
        id,
        title: '',
        artist: '',
        album: '',
        artwork: '',
        duration: 0,
    };
}

/** 让 fire-and-forget 的取词 promise 链跑完 */
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

/** 用可控的 player / pluginManager mock 驱动一个 Lyric 实例（index.test.ts 同名 harness 的精简版） */
function makeHarness(
    getLyric: (item: MusicItem) => Promise<RawLyric | null>,
    supportsLyric = true,
) {
    let currentCb: ((item: MusicItem | null) => void) | undefined;
    const player = {
        subscribeCurrentMusic: (cb: (item: MusicItem | null) => void) => {
            currentCb = cb;
            cb(null);
            return () => {};
        },
        subscribeProgress: () => () => {},
        getProgress: () => ({ position: 0, duration: 0, buffered: 0 }),
    } as unknown as IPlayer;
    const currentPlugin = {
        platform: 'p',
        supportedMethods: new Set(supportsLyric ? ['getLyric'] : []),
        methods: { getLyric: jest.fn(getLyric) },
    } as unknown as Plugin;
    const pluginManager = {
        getByMediaItem: (item: MusicItem) =>
            item.platform === currentPlugin.platform
                ? currentPlugin
                : undefined,
        getSearchablePlugins: () => [],
    } as unknown as IPluginManager;
    const mediaMeta = {
        getLyricOffset: () => 0,
        setLyricOffset: () => {},
        getLyricOverride: () => undefined,
        setLyricOverride: () => true,
        clearLyricOverride: () => {},
    } as unknown as IMediaMeta;
    const config = {
        get: () => undefined,
        subscribe: () => () => undefined,
    } as unknown as IConfig;
    const lyric = new Lyric({ config, player, pluginManager, mediaMeta });
    lyric.setup();
    return {
        setCurrent: (item: MusicItem | null) => {
            currentCb?.(item);
        },
    };
}

describe('Lyric 管理器', () => {
    it('插件没实现取词、但条目自带歌词：照样走插件归口取词（归口负责用上条目歌词）', async () => {
        const getLyric = jest.fn(async () => ({ rawLrc: '[00:01.00]a' }));
        const h = makeHarness(getLyric, false);
        h.setCurrent({ ...music('1'), rawLrc: '[00:01.00]a' } as MusicItem);
        await flush();
        expect(getLyric).toHaveBeenCalledTimes(1);
        expect(atomStore.get(lyricAtom).status).toBe('loaded');
    });
});

describe('hasEmbeddedLyric', () => {
    const base = { platform: 'p', id: '1', title: 't' } as MusicItem;
    it.each([
        [{ rawLrc: '[00:01.00]a' }, true],
        [{ rawLrc: '   ' }, false],
        [{ lrc: 'https://ex.com/a.lrc' }, true],
        [{ lrc: 'HTTP://ex.com/a.lrc' }, true],
        [{ lrc: '/sdcard/a.lrc' }, false],
        [{}, false],
    ])('%j → %s', (extra, expected) => {
        expect(hasEmbeddedLyric({ ...base, ...extra } as MusicItem)).toBe(
            expected,
        );
    });
});
