import { mediaKey } from '@/utils/media';
import { firstNonBlank } from '@/utils/text';

import type { PlaylistGroup, PlaylistItemBase } from '@/types';

/** 展平后的一行：分组标题 或 一行两个榜单 */
type TopListRow =
    | { type: 'header'; key: string; title: string; first: boolean }
    | {
          type: 'pair';
          key: string;
          left: PlaylistItemBase;
          right?: PlaylistItemBase;
      };

/**
 * PlaylistGroup[] → 单一纵向列表的行（分组标题 + 两列成对）
 * 跳过空组、缺 title 的组只出网格
 *
 * key = 分组身份 + 媒体身份 + 出现序号：同一榜单可出现在多个分组里，只用媒体身份会撞键。
 * 分组身份取标题（缺省按组序号）；同名分组 / 组内重复条目靠出现序号区分。
 * 三者按 JSON 数组结构化编码，任何标题内容（如「榜单#1」）都拼不出别的组合的 key
 */
function flattenGroups(groups: PlaylistGroup[] | undefined): TopListRow[] {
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
        const items = group.data ?? [];
        if (!items[0]) {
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
        for (let i = 0; i < items.length; i += 2) {
            const left = items[i];
            if (!left) {
                continue;
            }
            const right = items[i + 1];
            rows.push({
                type: 'pair',
                key: uniqueKey([
                    'p',
                    ...groupId,
                    mediaKey(left),
                    right ? mediaKey(right) : '',
                ]),
                left,
                right,
            });
        }
    });
    return rows;
}

export { flattenGroups };
export type { TopListRow };
