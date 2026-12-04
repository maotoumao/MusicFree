import { idsContaining } from './membership';

import { Playlist } from '.';

import type { IConfig } from '@/core/config';
import type { IErrorLog } from '@/core/errorLog';
import type { MusicItem } from '@/types';

// 内存版 MMKV：与 index.test.ts 同一形状（只留用到的方法）
jest.mock('@/infra/storage', () => {
    const stores = new Map<string, Map<string, string | number>>();
    const create = () => {
        const data = new Map<string, string | number>();
        return {
            getString: (key: string) => data.get(key) as string | undefined,
            getNumber: (key: string) => data.get(key) as number | undefined,
            set: (key: string, value: string | number) => data.set(key, value),
            remove: (key: string) => data.delete(key),
            clearAll: () => data.clear(),
        };
    };
    const getOrCreateMMKV = (id: string) => {
        if (!stores.has(id)) {
            stores.set(id, create() as never);
        }
        return stores.get(id) as unknown as ReturnType<typeof create>;
    };
    return {
        getOrCreateMMKV,
        getStoreVersion: (mmkv: ReturnType<typeof create>) =>
            mmkv.getNumber('$version') ?? 0,
        setStoreVersion: (mmkv: ReturnType<typeof create>, version: number) =>
            mmkv.set('$version', version),
    };
});
jest.mock('./artworkStore', () => ({
    locateLegacyArtwork: jest.fn(async (_id: string, source: string) => source),
    persistArtwork: jest.fn(),
    persistLegacyArtwork: jest.fn(),
    removeArtwork: jest.fn(async () => undefined),
}));

const config = {
    get: () => undefined,
    isValid: () => false,
} as unknown as IConfig;
const errorLog = { capture: jest.fn() } as unknown as IErrorLog;

const song = (id: string): MusicItem => ({
    platform: 'p',
    id,
    title: id,
    artist: '',
    album: '',
    artwork: '',
    duration: 0,
});

describe('#705 已包含这首歌的歌单', () => {
    it('含「我喜欢」与用户歌单；没加过的、只加了别的歌的不算', async () => {
        const playlist = new Playlist({ config, errorLog });
        await playlist.setup();
        const a = await playlist.createLocalPlaylist({ title: 'A' });
        const b = await playlist.createLocalPlaylist({ title: 'B' });
        await playlist.addMusicToLocalPlaylist(a, song('1'));
        await playlist.addMusicToLocalPlaylist(b, song('2'));
        await playlist.toggleFavorite(song('1'));

        const ids = await playlist.getPlaylistIdsContaining(song('1'));

        expect([...ids].sort()).toEqual([a, 'favorite'].sort());
    });

    it('快照失败（存储降级 / 有歌单读不出来）：reject，面板当作没有标记', async () => {
        const playlist = {
            snapshotLocalPlaylists: () => Promise.reject(new Error('degraded')),
        };
        await expect(idsContaining(playlist, song('1'))).rejects.toThrow(
            'degraded',
        );
    });
});
