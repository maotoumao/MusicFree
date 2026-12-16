/**
 * #762：追加恢复按 id / 唯一同名合入已有歌单，反复恢复同一份备份不再多出重复歌单
 * 规划与写盘细节见 restoreTargets.test.ts；这里只验 Playlist 的装配：落盘、index、读模型、回滚
 */
import { getOrCreateMMKV } from '@/infra/storage';
import { atomStore } from '@/utils/atomStore';

import { PLAYLIST_INDEX_STORE_ID, playlistStoreId } from './storage';
import { loadedDetailsAtom } from './store';
import { PlaylistMusicSortMode } from './types';

import { Playlist } from '.';

import type { StoredPlaylistSummary } from './storage';
import type { LocalPlaylistTransferItem } from './types';
import type { IConfig } from '@/core/config';
import type { IErrorLog } from '@/core/errorLog';
import type { MusicItem } from '@/types';

jest.mock('@/infra/storage', () => {
    const stores = new Map<string, Map<string, string | number>>();
    // 同一 id 复用同一个假 store 对象，用例才能替换它的 set 来注入写盘失败
    const handles = new Map<string, unknown>();
    return {
        __stores: stores,
        __handles: handles,
        getOrCreateMMKV: (id: string) => {
            let data = stores.get(id);
            if (!data) {
                data = new Map();
                stores.set(id, data);
            }
            const store = data;
            const cached = handles.get(id);
            if (cached) {
                return cached;
            }
            const handle = {
                getString: (key: string) => {
                    const value = store.get(key);
                    return typeof value === 'string' ? value : undefined;
                },
                getNumber: (key: string) => {
                    const value = store.get(key);
                    return typeof value === 'number' ? value : undefined;
                },
                set: (key: string, value: string | number) =>
                    store.set(key, value),
                remove: (key: string) => store.delete(key),
                clearAll: () => store.clear(),
            };
            handles.set(id, handle);
            return handle;
        },
        getStoreVersion: (mmkv: {
            getNumber(key: string): number | undefined;
        }) => mmkv.getNumber('$version') ?? 0,
        setStoreVersion: (
            mmkv: { set(key: string, value: number): void },
            version: number,
        ) => mmkv.set('$version', version),
    };
});

jest.mock('./artworkStore', () => ({
    locateLegacyArtwork: jest.fn(),
    persistArtwork: jest.fn(),
    persistLegacyArtwork: jest.fn(),
    removeArtwork: jest.fn(),
}));

const { __stores: stores, __handles: handles } = jest.requireMock(
    '@/infra/storage',
) as {
    __stores: Map<string, Map<string, string | number>>;
    __handles: Map<string, unknown>;
};

const errorLog = { capture: jest.fn() } as unknown as IErrorLog;
const config = {
    get: jest.fn(),
    isValid: (_key: unknown, value: unknown) =>
        Object.values(PlaylistMusicSortMode).includes(
            value as PlaylistMusicSortMode,
        ),
} as unknown as IConfig;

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

function summary(
    id: string,
    kind: 'favorite' | 'user',
    title = id,
): StoredPlaylistSummary {
    return {
        id,
        kind,
        title: kind === 'favorite' ? '' : title,
        hasCustomArtwork: false,
        musicCount: 0,
        createdAt: 1,
    } as StoredPlaylistSummary;
}

function seed(summaries: StoredPlaylistSummary[]): void {
    const index = getOrCreateMMKV(PLAYLIST_INDEX_STORE_ID);
    index.set('data', JSON.stringify(summaries));
    index.set('$version', 1);
}

function seedMusic(id: string, ids: string[]): void {
    getOrCreateMMKV(playlistStoreId(id)).set(
        'data',
        JSON.stringify(
            ids.map((musicId, i) => ({
                item: music(musicId),
                addedAt: 1,
                batchRank: i,
            })),
        ),
    );
}

/** A 机导出的备份：favorite + 一个普通歌单 */
function backupFromA(ids: string[]): LocalPlaylistTransferItem[] {
    return [
        { id: 'favorite', title: '', musicList: [] },
        { id: 'mj3k2x1a-5', title: '通勤', musicList: ids.map(music) },
    ];
}

async function setup(): Promise<Playlist> {
    const playlist = new Playlist({ config, errorLog });
    await playlist.setup();
    return playlist;
}

beforeEach(() => {
    stores.clear();
    handles.clear();
});

describe('追加恢复：合入已有歌单（#762）', () => {
    it('反复恢复同一份备份不新增歌单，新歌合入、本地歌保留', async () => {
        seed([summary('favorite', 'favorite')]);
        const playlist = await setup();

        const first = await playlist.restoreLocalPlaylists(
            backupFromA(['a', 'b']),
            'append',
        );
        expect(first.localPlaylistsCreated).toBe(1);
        // 新建沿用备份 id，下次才对得上
        expect(playlist.getLocalPlaylists().map(p => p.id)).toEqual([
            'favorite',
            'mj3k2x1a-5',
        ]);

        await playlist.addMusicToLocalPlaylist('mj3k2x1a-5', [music('mine')]);
        const second = await playlist.restoreLocalPlaylists(
            backupFromA(['a', 'b', 'c']),
            'append',
        );
        expect(second).toMatchObject({
            localPlaylistsCreated: 0,
            localPlaylistsMerged: 1,
            musicAdded: 1,
            musicDuplicatesSkipped: 2,
        });
        const snap = await playlist.snapshotLocalPlaylists();
        expect(snap.map(p => p.title)).toEqual(['', '通勤']);
        expect(snap[1]!.musicList.map(m => m.id).sort()).toEqual([
            'a',
            'b',
            'c',
            'mine',
        ]);
        expect(
            playlist.getLocalPlaylists().find(p => p.id === 'mj3k2x1a-5')
                ?.musicCount,
        ).toBe(4);
    });

    it('以前恢复出的新 id 副本：按唯一同名合入，并刷新已加载的详情', async () => {
        seed([
            summary('favorite', 'favorite'),
            summary('old-copy', 'user', '通勤'),
        ]);
        seedMusic('old-copy', ['a']);
        const playlist = await setup();
        await playlist.loadLocalPlaylist('old-copy');

        const result = await playlist.restoreLocalPlaylists(
            backupFromA(['a', 'b']),
            'append',
        );
        expect(result.localPlaylistsMerged).toBe(1);
        expect(playlist.getLocalPlaylists()).toHaveLength(2);
        expect(
            atomStore
                .get(loadedDetailsAtom)
                .get('old-copy')
                ?.musicList.map(m => m.id),
        ).toEqual(['b', 'a']);
    });

    it('index 写盘失败：合入歌单的曲目还原、整体 reject', async () => {
        seed([
            summary('favorite', 'favorite'),
            summary('old-copy', 'user', '通勤'),
        ]);
        seedMusic('old-copy', ['a']);
        const playlist = await setup();
        const before = getOrCreateMMKV(playlistStoreId('old-copy')).getString(
            'data',
        );
        getOrCreateMMKV(PLAYLIST_INDEX_STORE_ID).set = () => {
            throw new Error('disk full');
        };

        await expect(
            playlist.restoreLocalPlaylists(backupFromA(['b']), 'append'),
        ).rejects.toMatchObject({ code: 'PERSISTENCE_FAILED' });
        expect(
            getOrCreateMMKV(playlistStoreId('old-copy')).getString('data'),
        ).toBe(before);
    });

    it('index 损坏（degraded）时 overwrite 写盘失败：撞上盘上旧 store 的新建也还原原字节', async () => {
        const index = getOrCreateMMKV(PLAYLIST_INDEX_STORE_ID);
        index.set('data', '{ not json');
        index.set('$version', 1);
        seedMusic('mj3k2x1a-5', ['kept']);
        const playlist = await setup();
        expect(playlist.getStatus()).toBe('degraded');
        const before = getOrCreateMMKV(playlistStoreId('mj3k2x1a-5')).getString(
            'data',
        );
        index.set = () => {
            throw new Error('disk full');
        };

        await expect(
            playlist.restoreLocalPlaylists(backupFromA(['b']), 'overwrite'),
        ).rejects.toMatchObject({ code: 'PERSISTENCE_FAILED' });
        expect(
            getOrCreateMMKV(playlistStoreId('mj3k2x1a-5')).getString('data'),
        ).toBe(before);
    });
});
