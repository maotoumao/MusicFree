import { mediaKey } from '@/utils/media';
import { firstNonBlank } from '@/utils/text';

import type { PlaylistGroup, PlaylistItemBase } from '@/types';

/** 展平后的一行：分组标题 或 一行 1…columns 个榜单（组末行可不满） */
type TopListRow =
    | { type: 'header'; key: string; title: string; first: boolean }
    | { type: 'cells'; key: string; items: PlaylistItemBase[] };

/**
 * PlaylistGroup[] → 单一纵向列表的行（分组标题 + 每 columns 个一行）
 * 跳过空组、缺 title 的组只出网格；每组从新的一行起排，不与上一组的末行拼行
 *
 * key = 分组身份 + 媒体身份 + 出现序号：同一榜单可出现在多个分组里，只用媒体身份会撞键。
 * 分组身份取标题（缺省按组序号）；同名分组 / 组内重复条目靠出现序号区分。
 * 三者按 JSON 数组结构化编码，任何标题内容（如「榜单#1」）都拼不出别的组合的 key
 */
function flattenGroups(
    groups: PlaylistGroup[] | undefined,
    columns: number,
): TopListRow[] {
    if (!groups) {
        return [];
    }
    const rows: TopListRow[] = [];
    const used = new Map<string, number>();
    const uniqueKey = (parts: readonly (string | number)[]): string => {
        const base = JSON.stringify(parts);
        const seen = used.get(base) ?? 0;
        used.set(base, seen + 1);
        return JSON.stringify([...parts, seen]);
    };
    let hasHeader = false;
    groups.forEach((group, groupIndex) => {
        // 空洞（稀疏 / null 条目）先剔掉再判空：行内格子恒连续、末行才会不满
        const present = (group.data ?? []).filter(Boolean);
        if (present.length === 0) {
            return;
        }
        const title = firstNonBlank(group.title);
        const groupId: (string | number)[] =
            title !== undefined ? ['t', title] : ['i', groupIndex];
        if (title) {
            rows.push({
                type: 'header',
                key: uniqueKey(['h', ...groupId]),
                title,
                first: !hasHeader,
            });
            hasHeader = true;
        }
        const step = Math.max(1, Math.floor(columns));
        for (let i = 0; i < present.length; i += step) {
            const cells = present.slice(i, i + step);
            rows.push({
                type: 'cells',
                key: uniqueKey(['r', ...groupId, ...cells.map(mediaKey)]),
                items: cells,
            });
        }
    });
    return rows;
}

export { flattenGroups };
export type { TopListRow };
