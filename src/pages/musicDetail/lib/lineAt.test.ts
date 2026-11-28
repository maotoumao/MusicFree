import { findLineAt, type LineBox } from './lineAt';

/** 线性参照实现：与二分结果逐点比对 */
function linear(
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

function stack(heights: number[], start = 100): LineBox[] {
    let y = start;
    return heights.map(height => {
        const box = { y, height };
        y += height;
        return box;
    });
}

it('全部已测：二分与线性逐点一致（含首行之上、行界、末行之下）', () => {
    const layouts = stack([30, 30, 60, 30, 90, 30, 30]);
    for (let target = 0; target <= 500; target += 1) {
        expect(findLineAt(layouts, layouts.length, target)).toBe(
            linear(layouts, layouts.length, target),
        );
    }
});

it('有未测行：结果仍与跳过未测行的线性扫描一致', () => {
    const full = stack([30, 30, 30, 30, 30, 30, 30, 30]);
    for (const hole of [0, 1, 3, 4, 7]) {
        const layouts: (LineBox | undefined)[] = [...full];
        layouts[hole] = undefined;
        for (let target = 80; target <= 400; target += 5) {
            expect(findLineAt(layouts, layouts.length, target)).toBe(
                linear(layouts, layouts.length, target),
            );
        }
    }
});

it('只看前 count 行；无行返回 -1', () => {
    const layouts = stack([30, 30, 30]);
    expect(findLineAt(layouts, 2, 1000)).toBe(1);
    expect(findLineAt([], 0, 10)).toBe(-1);
});
