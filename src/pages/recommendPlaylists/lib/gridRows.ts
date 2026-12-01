import type { PlaylistItemBase } from '@/types';

/** 按列数切成行：每 columns 个一行，末行可不满（列数非正时按一列算） */
function toGridRows(
    items: readonly PlaylistItemBase[],
    columns: number,
): PlaylistItemBase[][] {
    const step = Math.max(1, Math.floor(columns));
    const rows: PlaylistItemBase[][] = [];
    for (let i = 0; i < items.length; i += step) {
        rows.push(items.slice(i, i + step));
    }
    return rows;
}

export { toGridRows };
