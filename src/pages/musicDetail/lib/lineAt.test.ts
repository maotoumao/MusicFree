import { bottomsAscending, findLineAt, type LineBox } from './lineAt';

/** 与 LyricView 同用法：单调性按当前坐标现算 */
function find(
    layouts: readonly (LineBox | undefined)[],
    count: number,
    target: number,
): number {
    return findLineAt(layouts, count, target, bottomsAscending(layouts, count));
}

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
        expect(find(layouts, layouts.length, target)).toBe(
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
            expect(find(layouts, layouts.length, target)).toBe(
                linear(layouts, layouts.length, target),
            );
        }
    }
});

it('只看前 count 行；无行返回 -1', () => {
    const layouts = stack([30, 30, 30]);
    expect(find(layouts, 2, 1000)).toBe(1);
    expect(find([], 0, 10)).toBe(-1);
});

it('重新测量中坐标新旧混合（行底不单调）：退回线性，结果一致', () => {
    // 改大字号后逐行重测：第 0、2、3 行已是新坐标（行高 40），第 1 行还是旧坐标（行高 20）
    const layouts: LineBox[] = [
        { y: 100, height: 40 },
        { y: 60, height: 20 },
        { y: 180, height: 40 },
        { y: 220, height: 40 },
    ];
    expect(bottomsAscending(layouts, layouts.length)).toBe(false);
    // 这组坐标下盲目二分会给出错误行，单调判定必须把它挡住
    expect(findLineAt(layouts, layouts.length, 120, true)).not.toBe(
        linear(layouts, layouts.length, 120),
    );
    for (let target = 0; target <= 300; target += 5) {
        expect(find(layouts, layouts.length, target)).toBe(
            linear(layouts, layouts.length, target),
        );
    }
});

it('行底单调时走二分也与线性一致（显式传 ascending）', () => {
    const layouts = stack([30, 50, 30, 70]);
    for (let target = 0; target <= 400; target += 7) {
        expect(findLineAt(layouts, layouts.length, target, true)).toBe(
            linear(layouts, layouts.length, target),
        );
    }
});
