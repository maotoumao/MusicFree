import {
    chunkCount,
    chunkOf,
    chunkStart,
    indexInChunk,
    animatedKeysByChunk,
    LYRIC_CHUNK_SIZE,
    parseAnimatedKey,
    windowInChunk,
} from './lyricChunks';

import type { ClockedWindow } from './lyricTiming';

const SIZE = LYRIC_CHUNK_SIZE;

function windowAt(from: number, length: number): ClockedWindow {
    return { from, lines: new Array(length).fill(null), animated: false };
}

describe('分块', () => {
    it('块数：不满一块也算一块，空歌词没有块', () => {
        expect(chunkCount(0)).toBe(0);
        expect(chunkCount(1)).toBe(1);
        expect(chunkCount(SIZE)).toBe(1);
        expect(chunkCount(SIZE + 1)).toBe(2);
        expect(chunkCount(3000)).toBe(Math.ceil(3000 / SIZE));
    });

    it('行号 ↔ 块号', () => {
        expect(chunkOf(0)).toBe(0);
        expect(chunkOf(SIZE - 1)).toBe(0);
        expect(chunkOf(SIZE)).toBe(1);
        expect(chunkStart(0)).toBe(0);
        expect(chunkStart(3)).toBe(3 * SIZE);
        // 每一行恰好属于一块
        for (const index of [0, 1, SIZE - 1, SIZE, 2999]) {
            const chunk = chunkOf(index);
            expect(index).toBeGreaterThanOrEqual(chunkStart(chunk));
            expect(index).toBeLessThan(chunkStart(chunk) + SIZE);
        }
    });
});

describe('indexInChunk', () => {
    it('在本块原样返回，不在返回 -1', () => {
        expect(indexInChunk(SIZE + 3, 1)).toBe(SIZE + 3);
        expect(indexInChunk(SIZE + 3, 0)).toBe(-1);
        expect(indexInChunk(SIZE + 3, 2)).toBe(-1);
    });

    it('没有当前行（-1）：每一块都是 -1', () => {
        expect(indexInChunk(-1, 0)).toBe(-1);
        expect(indexInChunk(-1, 5)).toBe(-1);
    });
});

describe('windowInChunk', () => {
    it('有交集的块拿到同一个对象，其余是 null', () => {
        const window = windowAt(SIZE - 3, 8);
        expect(windowInChunk(window, 0)).toBe(window);
        expect(windowInChunk(window, 1)).toBe(window);
        expect(windowInChunk(window, 2)).toBeNull();
    });

    it('窗口整个落在一块里：只有那一块', () => {
        const window = windowAt(SIZE * 2 + 5, 8);
        expect(windowInChunk(window, 1)).toBeNull();
        expect(windowInChunk(window, 2)).toBe(window);
        expect(windowInChunk(window, 3)).toBeNull();
    });

    it('没有窗口 / 空窗口：都是 null', () => {
        expect(windowInChunk(null, 0)).toBeNull();
        expect(windowInChunk(windowAt(0, 0), 0)).toBeNull();
    });
});

describe('动画行按块分组', () => {
    it('每块一个字符串，没有动画行的块不出现', () => {
        const keys = animatedKeysByChunk([
            3,
            SIZE - 1,
            SIZE,
            SIZE + 1,
            SIZE * 5,
        ]);
        expect([...keys.entries()]).toEqual([
            [0, `3,${SIZE - 1}`],
            [1, `${SIZE},${SIZE + 1}`],
            [5, `${SIZE * 5}`],
        ]);
    });

    it('没有动画行：空表', () => {
        expect(animatedKeysByChunk([]).size).toBe(0);
    });

    it('别的块的动画行变了：本块拿到的值不变（memo 能命中）', () => {
        const before = animatedKeysByChunk([8, 9, 10, 11, 12]);
        const after = animatedKeysByChunk([10, SIZE * 3, SIZE * 3 + 1]);
        const same = animatedKeysByChunk([8, 9, 10, 11, 12, SIZE * 3]);
        expect(same.get(0)).toBe(before.get(0));
        expect(after.get(0)).not.toBe(before.get(0));
        expect(before.get(1) ?? '').toBe(after.get(1) ?? '');
    });

    it('parseAnimatedKey 还原行号；空串是空集（不是 {0}）', () => {
        const keys = animatedKeysByChunk([0, 3, SIZE + 7]);
        expect([...parseAnimatedKey(keys.get(0) ?? '')]).toEqual([0, 3]);
        expect([...parseAnimatedKey(keys.get(1) ?? '')]).toEqual([SIZE + 7]);
        expect(parseAnimatedKey('').size).toBe(0);
        expect(parseAnimatedKey('').has(0)).toBe(false);
    });
});
