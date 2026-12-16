import { getOrCreateMMKV } from '@/infra/storage';

import { MusicCollection } from './musicCollection';
import { planRestoreTargets, writeRestoreTargets } from './restoreTargets';
import { playlistStoreId } from './storage';
import { PlaylistMusicSortMode } from './types';

import type { StoredUserSummary } from './storage';
import type { LocalPlaylistTransferItem } from './types';
import type { MusicItem } from '@/types';

jest.mock('@/infra/storage', () => {
    const stores = new Map<string, Map<string, string>>();
    return {
        __stores: stores,
        getOrCreateMMKV: (id: string) => {
            let data = stores.get(id);
            if (!data) {
                data = new Map();
                stores.set(id, data);
            }
            const store = data;
            return {
                getString: (key: string) => store.get(key),
                set: (key: string, value: string) => {
                    if (
                        (globalThis as { failWrite?: string }).failWrite === id
                    ) {
                        throw new Error('disk full');
                    }
                    store.set(key, value);
                },
                remove: (key: string) => store.delete(key),
                clearAll: () => store.clear(),
            };
        },
    };
});

const stores = (
    jest.requireMock('@/infra/storage') as {
        __stores: Map<string, Map<string, string>>;
    }
).__stores;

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

function user(id: string, title = id): StoredUserSummary {
    return {
        id,
        kind: 'user',
        title,
        hasCustomArtwork: false,
        musicCount: 1,
        createdAt: 1,
    };
}

function input(
    id: string,
    title = id,
    ids: string[] = [],
): LocalPlaylistTransferItem {
    return { id, title, musicList: ids.map(music) };
}

/** 每个已有歌单里各有一首 `<id>-old` */
function collectionOf(id: string): MusicCollection {
    return MusicCollection.from(
        [{ item: music(`${id}-old`), addedAt: 1, batchRank: 0 }],
        PlaylistMusicSortMode.Manual,
    );
}

function plan(
    inputs: LocalPlaylistTransferItem[],
    mergeable: StoredUserSummary[],
    options: { load?: (id: string) => MusicCollection; taken?: string[] } = {},
) {
    let counter = 0;
    return planRestoreTargets({
        inputs,
        mergeable,
        takenIds: new Set([
            'favorite',
            ...mergeable.map(s => s.id),
            ...(options.taken ?? []),
        ]),
        load: options.load ?? collectionOf,
        freshId: () => `fresh-${++counter}`,
        now: 100,
        tally: () => undefined,
    });
}

const ids = (targets: { summary: { id: string } }[]) =>
    targets.map(t => t.summary.id);

beforeEach(() => {
    stores.clear();
    delete (globalThis as { failWrite?: string }).failWrite;
});

describe('planRestoreTargets：认领', () => {
    it('按 id 合入已有歌单，保留本地歌名，曲目去重追加', () => {
        const result = plan(
            [input('favorite'), input('a', '改过名的备份', ['a-old', 'n1'])],
            [user('a', '本地名')],
        );
        expect(result.created).toEqual([]);
        expect(ids(result.merged)).toEqual(['a']);
        const merged = result.merged[0]!;
        expect(merged.summary.title).toBe('本地名');
        expect(merged.summary.musicCount).toBe(2);
        expect(merged.collection.entries.map(e => e.item.id)).toEqual([
            'n1',
            'a-old',
        ]);
    });

    it('id 对不上时按唯一同名兜底（去首尾空白）', () => {
        const result = plan([input('src', ' 歌单 ')], [user('local', '歌单')]);
        expect(ids(result.merged)).toEqual(['local']);
    });

    it('本地有多个同名时不按名字合并，新建', () => {
        const result = plan(
            [input('src', '歌单')],
            [user('l1', '歌单'), user('l2', '歌单')],
        );
        expect(result.merged).toEqual([]);
        expect(ids(result.created)).toEqual(['src']);
    });

    it('按 id 认领优先于按名字：前一个同名输入不抢后一个按 id 对上的歌单', () => {
        const result = plan(
            [input('other', '歌单'), input('local', '别的名字')],
            [user('local', '歌单')],
        );
        expect(ids(result.merged)).toEqual(['local']);
        expect(result.merged[0]!.collection.count).toBe(1);
        expect(ids(result.created)).toEqual(['other']);
    });

    it('同一已有歌单只被认领一次，备份内重名的第二个新建', () => {
        const result = plan(
            [input('s1', '歌单'), input('s2', '歌单')],
            [user('local', '歌单')],
        );
        expect(ids(result.merged)).toEqual(['local']);
        expect(ids(result.created)).toEqual(['s2']);
    });

    it('空歌名不参与名字兜底', () => {
        const result = plan([input('src', '  ')], [user('local', '')]);
        expect(result.merged).toEqual([]);
    });

    it('已有歌单读不出时不合入，改为新建（避开已占用 id）', () => {
        const result = plan([input('a', 'a', ['n1'])], [user('a')], {
            load: () => {
                throw new Error('corrupt');
            },
        });
        expect(result.merged).toEqual([]);
        expect(ids(result.created)).toEqual(['fresh-1']);
    });

    it('mergeable 为空（overwrite）时全部新建', () => {
        const result = plan([input('a')], [], { taken: ['a'] });
        expect(result.merged).toEqual([]);
        expect(ids(result.created)).toEqual(['fresh-1']);
    });
});

describe('planRestoreTargets：新建的 id', () => {
    it('沿用格式安全、未占用的备份 id', () => {
        expect(ids(plan([input('mj3k2x1a-5')], []).created)).toEqual([
            'mj3k2x1a-5',
        ]);
    });

    it('备份 id 含不安全字符或过长时分配新 id', () => {
        const result = plan(
            [input('../x'), input('a/b'), input('x'.repeat(65))],
            [],
        );
        expect(ids(result.created)).toEqual(['fresh-1', 'fresh-2', 'fresh-3']);
    });

    it('备份内重复 id 只沿用一次', () => {
        expect(
            ids(plan([input('a', 't1'), input('a', 't2')], []).created),
        ).toEqual(['a', 'fresh-1']);
    });

    it('新分配的 id 撞上已占用时继续换', () => {
        const result = plan([input('../x')], [], { taken: ['fresh-1'] });
        expect(ids(result.created)).toEqual(['fresh-2']);
    });

    it('favorite 输入不进普通歌单落点', () => {
        const result = plan([input('favorite')], []);
        expect(result.created).toEqual([]);
        expect(result.merged).toEqual([]);
    });
});

describe('writeRestoreTargets', () => {
    function seed(id: string, data: string): void {
        const store = getOrCreateMMKV(playlistStoreId(id));
        store.set('data', data);
        store.set('meta.sort', 'manual');
    }

    it('写入新建与合入的 store；回滚时清新建、还原合入原字节', () => {
        seed('a', 'old-a');
        const result = plan([input('a', 'a', ['n1']), input('b')], [user('a')]);
        const rollback = writeRestoreTargets(result);
        expect(stores.get(playlistStoreId('a'))!.get('data')).not.toBe('old-a');
        expect(stores.get(playlistStoreId('b'))!.get('data')).toBeDefined();

        rollback();
        expect(stores.get(playlistStoreId('a'))!.get('data')).toBe('old-a');
        expect(stores.get(playlistStoreId('b'))!.size).toBe(0);
    });

    it('写到一半抛错时先回滚再抛出', () => {
        seed('a', 'old-a');
        const result = plan([input('b'), input('a', 'a', ['n1'])], [user('a')]);
        (globalThis as { failWrite?: string }).failWrite = playlistStoreId('a');

        expect(() => writeRestoreTargets(result)).toThrow('disk full');
        delete (globalThis as { failWrite?: string }).failWrite;
        expect(stores.get(playlistStoreId('a'))!.get('data')).toBe('old-a');
        expect(stores.get(playlistStoreId('b'))!.size).toBe(0);
    });
});
