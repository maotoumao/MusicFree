/**
 * 恢复普通歌单的落点规划：决定备份里每个普通歌单是新建还是合入已有歌单，并负责这些 store 的写盘与回滚
 * 匹配顺序：先按备份里的原 id，再按歌名兜底（本地恰有一个同名、且没被别的备份歌单认领）；都对不上就新建
 * 新建时沿用原 id（格式安全且未被占用），这样下次再恢复同一份来源的备份能按 id 对上，不会越恢复越多
 */
import { getOrCreateMMKV } from '@/infra/storage';

import { MusicCollection } from './musicCollection';
import {
    PLAYLIST_DATA_KEY,
    PLAYLIST_SORT_KEY,
    playlistStoreId,
    restoreRawValue,
    writeMusic,
    writeSortMode,
} from './storage';
import { FAVORITE_PLAYLIST_ID, PlaylistMusicSortMode } from './types';

import type { StoredUserSummary } from './storage';
import type { AddMusicResult, LocalPlaylistTransferItem } from './types';
import type { DeepReadonly, MusicItem } from '@/types';

/** 一个普通歌单的恢复落点：summary 是写入 index 的最终摘要，collection 是落盘的曲目集合 */
interface RestoreTarget {
    summary: StoredUserSummary;
    collection: MusicCollection;
}

interface RestoreTargetPlan {
    /** 新建的歌单，按备份数组序 */
    created: RestoreTarget[];
    /** 合入的已有歌单（摘要保留原 id / 歌名 / 描述，只刷新计数与自动封面） */
    merged: RestoreTarget[];
}

interface PlanOptions {
    inputs: readonly DeepReadonly<LocalPlaylistTransferItem>[];
    /** 可合入的已有普通歌单；overwrite 传空数组 */
    mergeable: readonly StoredUserSummary[];
    /** 恢复前已占用的全部歌单 id（含 overwrite 下将被替换的），新建不得撞上 */
    takenIds: ReadonlySet<string>;
    /** 读已有歌单曲目；抛错（损坏 / 读盘异常）时改为新建、不合入 */
    load: (id: string) => MusicCollection;
    freshId: () => string;
    now: number;
    tally: (added: AddMusicResult) => void;
}

/** 沿用备份 id 的格式白名单：它会拼进 MMKV store id（文件名），只收常见 id 字符 */
const REUSABLE_ID = /^[A-Za-z0-9_-]{1,64}$/;

function planRestoreTargets(options: PlanOptions): RestoreTargetPlan {
    const { inputs, mergeable, load, now, tally } = options;
    const inputsToPlace = inputs.filter(
        input => input.id !== FAVORITE_PLAYLIST_ID,
    );

    // 1. 认领：先全量按 id，再按歌名，避免前一个备份歌单按名字抢走后一个按 id 才对得上的歌单
    const claimed = new Map<
        DeepReadonly<LocalPlaylistTransferItem>,
        StoredUserSummary
    >();
    const claimedIds = new Set<string>();
    const claim = (
        input: DeepReadonly<LocalPlaylistTransferItem>,
        summary: StoredUserSummary | undefined,
    ): void => {
        if (summary && !claimedIds.has(summary.id)) {
            claimed.set(input, summary);
            claimedIds.add(summary.id);
        }
    };
    for (const input of inputsToPlace) {
        claim(
            input,
            mergeable.find(summary => summary.id === input.id),
        );
    }
    for (const input of inputsToPlace) {
        const title = input.title.trim();
        if (claimed.has(input) || title === '') {
            continue;
        }
        const sameTitle = mergeable.filter(
            summary => summary.title.trim() === title,
        );
        if (sameTitle.length === 1) {
            claim(input, sameTitle[0]);
        }
    }

    // 2. 落点：认领到且读得出的合入，其余新建
    const usedIds = new Set(options.takenIds);
    const nextId = (preferred: string): string => {
        if (REUSABLE_ID.test(preferred) && !usedIds.has(preferred)) {
            usedIds.add(preferred);
            return preferred;
        }
        let id: string;
        do {
            id = options.freshId();
        } while (usedIds.has(id));
        usedIds.add(id);
        return id;
    };
    const plan: RestoreTargetPlan = { created: [], merged: [] };
    for (const input of inputsToPlace) {
        const music = input.musicList as readonly MusicItem[];
        const existing = claimed.get(input);
        const base = existing ? tryLoad(load, existing.id) : undefined;
        if (existing && base) {
            const add = base.add(music, now);
            tally(add.result);
            plan.merged.push({
                summary: {
                    ...existing,
                    musicCount: add.collection.count,
                    artwork: existing.hasCustomArtwork
                        ? existing.artwork
                        : add.collection.latestArtwork,
                },
                collection: add.collection,
            });
            continue;
        }
        // 展示 sortMode 沿用输入、缺省 manual（确定性，不随目标设备默认漂移）
        const add = MusicCollection.empty(
            input.sortMode ?? PlaylistMusicSortMode.Manual,
        ).add(music, now);
        tally(add.result);
        plan.created.push({
            summary: {
                id: nextId(input.id),
                kind: 'user',
                title: input.title,
                description: input.description,
                artwork: add.collection.latestArtwork,
                hasCustomArtwork: false,
                musicCount: add.collection.count,
                createdAt: input.createdAt ?? now,
            },
            collection: add.collection,
        });
    }
    return plan;
}

function tryLoad(
    load: (id: string) => MusicCollection,
    id: string,
): MusicCollection | undefined {
    try {
        return load(id);
    } catch {
        return undefined;
    }
}

/**
 * 写入全部落点 store，返回回滚函数；写到一半抛错时先回滚再抛出
 * 回滚一律还原写前原字节（原本没有就删掉）：新建的 id 可能撞上盘上 index 已不认的旧 store（degraded 时
 * #summaries 为空、查不出占用），直接清空会丢掉它的曲目
 */
function writeRestoreTargets(plan: RestoreTargetPlan): () => void {
    const snapshots = [...plan.created, ...plan.merged].map(target => {
        const store = getOrCreateMMKV(playlistStoreId(target.summary.id));
        return {
            target,
            store,
            data: store.getString(PLAYLIST_DATA_KEY),
            sort: store.getString(PLAYLIST_SORT_KEY),
        };
    });
    const rollback = (): void => {
        for (const { store, data, sort } of snapshots) {
            restoreRawValue(store, PLAYLIST_DATA_KEY, data);
            restoreRawValue(store, PLAYLIST_SORT_KEY, sort);
        }
    };
    try {
        for (const { target, store } of snapshots) {
            writeMusic(store, target.collection.entries);
            writeSortMode(store, target.collection.sortMode);
        }
    } catch (error) {
        rollback();
        throw error;
    }
    return rollback;
}

export { planRestoreTargets, writeRestoreTargets };
export type { RestoreTarget, RestoreTargetPlan };
