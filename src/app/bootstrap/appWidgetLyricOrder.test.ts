/**
 * 真实装配顺序的回归：歌词模块先于小部件订阅当前曲（见 bootstrap），切歌时它先把内容清空，
 * 这一刻推给原生的空行必须记在新曲名下，上一首的两行原样留着（原生在等新曲封面期间仍显示上一首）
 * 用真实的 Lyric（连同其内部 store）与 AppWidget，只替换播放器、插件与原生桥
 */
import { AppState } from 'react-native';

import { AppWidget } from '@/core/appWidget';
import { Lyric } from '@/core/lyric';

import type { IConfig } from '@/core/config';
import type { IMediaMeta } from '@/core/mediaMeta';
import type { IPlayer } from '@/core/player';
import type { IPlaylist } from '@/core/playlist';
import type { IPluginManager, Plugin } from '@/core/plugin';
import type { MusicItem, RawLyric } from '@/types';

jest.mock('@/native/appWidget', () => {
    let presenceCb: ((present: boolean) => void) | null = null;
    return {
        appWidget: {
            supported: true,
            setFavorite: jest.fn(),
            setLyricLines: jest.fn(),
            hasLyricWidget: jest.fn(async () => true),
            onLyricWidgetPresenceChange: jest.fn(
                (cb: (present: boolean) => void) => {
                    presenceCb = cb;
                    return () => undefined;
                },
            ),
            onFavoriteRequest: jest.fn(() => () => undefined),
            emitPresence: (present: boolean) => presenceCb?.(present),
        },
    };
});
jest.mock('@/core/lyric/legacyUploadedLyric', () => ({
    readLegacyUploadedLyric: jest.fn(async () => null),
    removeLegacyUploadedLyric: jest.fn(async () => undefined),
}));
jest.mock('@/core/lyric/fileStore', () => ({
    readCachedLyric: jest.fn(async () => ({ kind: 'absent' })),
    readCustomLyric: jest.fn(async () => null),
    writeCustomLyric: jest.fn(async () => undefined),
    writeCachedLyric: jest.fn(async () => undefined),
    writeCachedMiss: jest.fn(async () => undefined),
    deleteCustomLyric: jest.fn(async () => undefined),
    pruneLyricCache: jest.fn(async () => undefined),
    pruneCustomLyricTemps: jest.fn(async () => undefined),
}));
jest.mock('@/infra/timer', () => ({
    delay: () => new Promise<void>(() => {}),
    withTimeout: <T>(promise: Promise<T>) => promise,
}));

/** 歌词状态经 uiMirror 发布，它首次发布时才挂前后台监听 */
jest.spyOn(AppState, 'addEventListener').mockImplementation(((
    _event: string,
) => ({ remove: jest.fn() })) as unknown as typeof AppState.addEventListener);

const native = jest.requireMock('@/native/appWidget').appWidget as {
    setLyricLines: jest.Mock;
    emitPresence: (present: boolean) => void;
};

const song = (id: string): MusicItem => ({
    platform: 'p',
    id,
    title: id,
    artist: 'a',
    album: '',
    artwork: '',
    duration: 0,
});

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

it('切歌时歌词模块先清空：只推出新曲的空行，上一首的两行不被覆盖', async () => {
    let current: MusicItem | null = null;
    let position = 0;
    const currentListeners: ((item: MusicItem | null) => void)[] = [];
    const progressListeners: ((p: { position: number }) => void)[] = [];
    const player = {
        // 与真实 player 一致：先更新当前曲，再按注册顺序通知；订阅即回放
        subscribeCurrentMusic: (cb: (item: MusicItem | null) => void) => {
            currentListeners.push(cb);
            cb(current);
            return () => undefined;
        },
        subscribeProgress: (cb: (p: { position: number }) => void) => {
            progressListeners.push(cb);
            return () => undefined;
        },
        getProgress: () => ({ position, duration: 0, buffered: 0 }),
        getCurrentMusic: () => current,
    } as unknown as IPlayer;
    const switchTo = (item: MusicItem) => {
        current = item;
        position = 0;
        currentListeners.forEach(cb => cb(item));
    };
    const emitProgress = (pos: number) => {
        position = pos;
        progressListeners.forEach(cb => cb({ position: pos }));
    };

    const getLyric = jest.fn(
        (item: MusicItem): Promise<RawLyric | null> =>
            item.id === 'a'
                ? Promise.resolve({
                      rawLrc: '[00:00.00]A 第一句\n[00:05.00]A 第二句',
                  })
                : new Promise(() => {}),
    );
    const plugin = {
        platform: 'p',
        supportedMethods: new Set(['getLyric']),
        methods: { getLyric },
    } as unknown as Plugin;
    const lyric = new Lyric({
        config: {
            get: () => false,
            subscribe: () => () => undefined,
        } as unknown as IConfig,
        player,
        pluginManager: {
            getByMediaItem: () => plugin,
            getSearchablePlugins: () => [],
        } as unknown as IPluginManager,
        mediaMeta: {
            getLyricOffset: () => 0,
            getLyricOverride: () => undefined,
        } as unknown as IMediaMeta,
    });
    const widget = new AppWidget({
        lyric,
        player,
        playlist: {
            isFavorite: () => false,
            subscribeFavoriteChange: () => () => undefined,
        } as unknown as IPlaylist,
    });

    // bootstrap 的顺序：歌词先、小部件后
    lyric.setup();
    widget.setup();
    native.emitPresence(true);

    switchTo(song('a'));
    for (let i = 0; i < 5; i++) {
        await flush();
    }
    emitProgress(1);
    expect(native.setLyricLines).toHaveBeenLastCalledWith(
        'p',
        'a',
        'A 第一句',
        'A 第二句',
    );

    native.setLyricLines.mockClear();
    switchTo(song('c'));

    const pushedIds = native.setLyricLines.mock.calls.map(call => call[1]);
    expect(pushedIds).not.toContain('a');
    expect(native.setLyricLines).toHaveBeenCalledWith('p', 'c', '', '');
});
