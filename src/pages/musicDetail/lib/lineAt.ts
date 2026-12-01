/** 歌词行在滚动内容里的坐标（行顶 y + 行高） */
interface LineBox {
    y: number;
    height: number;
}

/**
 * 已测行的行底是否随行号单调不减（未测行跳过）
 * 重新测量期间（旋转 / 改字号 / 切译文）新旧坐标混在一起，可能不单调；O(n)，调用方按测量批次缓存
 */
function bottomsAscending(
    layouts: readonly (LineBox | undefined)[],
    count: number,
): boolean {
    let prev = -Infinity;
    for (let i = 0; i < count; i++) {
        const box = layouts[i];
        if (!box) {
            continue;
        }
        const bottom = box.y + box.height;
        if (bottom < prev) {
            return false;
        }
        prev = bottom;
    }
    return true;
}

/**
 * 内容坐标 target 落在哪一行：首个「行底在 target 之下」的已测行；都在其上返回末行
 *
 * 行底单调（ascending 为真）时二分，否则线性扫描；二分探到尚未测量的行也退回线性扫描。
 * 两条路径结果恒一致
 */
function findLineAt(
    layouts: readonly (LineBox | undefined)[],
    count: number,
    target: number,
    ascending: boolean,
): number {
    if (!ascending) {
        return scanLineAt(layouts, count, target);
    }
    let lo = 0;
    let hi = count - 1;
    let found = count - 1;
    while (lo <= hi) {
        const mid = Math.floor((lo + hi) / 2);
        const box = layouts[mid];
        if (!box) {
            return scanLineAt(layouts, count, target);
        }
        if (target < box.y + box.height) {
            found = mid;
            hi = mid - 1;
        } else {
            lo = mid + 1;
        }
    }
    return found;
}

function scanLineAt(
    layouts: readonly (LineBox | undefined)[],
    count: number,
    target: number,
): number {
    for (let i = 0; i < count; i++) {
        const box = layouts[i];
        if (box && target < box.y + box.height) {
            return i;
        }
    }
    return count - 1;
}

export { bottomsAscending, findLineAt };
export type { LineBox };
