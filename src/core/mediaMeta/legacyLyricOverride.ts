/**
 * 0.x「关联歌词」兼容（只读）：0.6.x 把关联目标整条曲目存在同一份 MediaExtra 记录的 `associatedLrc` 字段，
 * 1.0 改存 `lyricOverride`。新字段缺失时把旧字段当成一条关联；取消关联时两个字段一起清
 */
import { isNonEmptyString, isRecord } from '@/utils/guards';

import type { LyricOverride, MusicItem } from '@/types';

const LEGACY_FIELD = 'associatedLrc';

export function legacyAssociatedOverride(
    stored: object | undefined,
): LyricOverride | undefined {
    const musicItem: unknown = (
        stored as Record<string, unknown> | undefined
    )?.[LEGACY_FIELD];
    return isRecord(musicItem) &&
        isNonEmptyString(musicItem.platform) &&
        isNonEmptyString(musicItem.id)
        ? { kind: 'associated', musicItem: musicItem as unknown as MusicItem }
        : undefined;
}

/** 记录里是否带着旧版关联 */
export function hasLegacyAssociation(stored: object): boolean {
    return LEGACY_FIELD in stored;
}

/** 去掉旧版关联字段（返回新对象，不改入参） */
export function withoutLegacyAssociation<T extends object>(stored: T): T {
    const next = { ...stored } as Record<string, unknown>;
    delete next[LEGACY_FIELD];
    return next as T;
}
