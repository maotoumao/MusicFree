/** 歌词行在滚动内容里的坐标（行顶 y + 行高） */
interface LineBox {
    y: number;
    height: number;
}

/**
 * 内容坐标 target 落在哪一行：首个「行底在 target 之下」的已测行；都在其上返回末行
 *
 * 行按序纵向排布、坐标随行号单调，故二分；探到尚未测量的行（布局回调还没到）就退回线性扫描，
 * 结果与线性扫描（跳过未测行）一致
 */
function findLineAt(
    layouts: readonly (LineBox | undefined)[],
    count: number,
    target: number,
): number {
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

export { findLineAt };
export type { LineBox };
