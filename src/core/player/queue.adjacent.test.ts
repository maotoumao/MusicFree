/**
 * 相邻曲预览与 SlotController.#skipBy 共用落点规则 skipIndexIn（环绕、pivot 不在队列回队首）；不足两首无可切
 */
import { adjacentInQueue, skipIndexIn } from './queue';

import type { MusicItem } from '@/types';

function song(id: string, platform = 'p'): MusicItem {
    return { platform, id, title: id } as MusicItem;
}

const a = song('a');
const b = song('b');
const c = song('c');

describe('adjacentInQueue', () => {
    it('中间的歌：前后各一首', () => {
        expect(adjacentInQueue([a, b, c], b)).toEqual({ prev: a, next: c });
    });

    it('两端环绕', () => {
        expect(adjacentInQueue([a, b, c], a)).toEqual({ prev: c, next: b });
        expect(adjacentInQueue([a, b, c], c)).toEqual({ prev: b, next: a });
    });

    it('两首：上一首和下一首是同一首', () => {
        expect(adjacentInQueue([a, b], a)).toEqual({ prev: b, next: b });
    });

    it('按 platform + id 认歌，不看对象引用', () => {
        expect(adjacentInQueue([a, b, c], song('b'))).toEqual({
            prev: a,
            next: c,
        });
        // 同 id 不同平台不是同一首：不在队列 → 回队首
        expect(adjacentInQueue([a, b, c], song('b', 'q'))).toEqual({
            prev: a,
            next: a,
        });
    });

    it('pivot 不在队列：上 / 下一首都回到队首', () => {
        expect(adjacentInQueue([a, b], song('x'))).toEqual({
            prev: a,
            next: a,
        });
    });

    it('不足两首或没有 pivot：无可切', () => {
        const none = { prev: null, next: null };
        expect(adjacentInQueue([], a)).toEqual(none);
        expect(adjacentInQueue([a], a)).toEqual(none);
        // 队列只剩一首、当前曲已被移出：skip 能回队首，但与 canSkipInQueue 一致按不可切
        expect(adjacentInQueue([a], song('x'))).toEqual(none);
        expect(adjacentInQueue([a, b], null)).toEqual(none);
    });
});

describe('skipIndexIn', () => {
    it('环绕', () => {
        expect(skipIndexIn(3, 2, 1)).toBe(0);
        expect(skipIndexIn(3, 0, -1)).toBe(2);
        expect(skipIndexIn(3, 1, 1)).toBe(2);
    });

    it('当前曲不在队列：回到队首', () => {
        expect(skipIndexIn(3, -1, 1)).toBe(0);
        expect(skipIndexIn(3, -1, -1)).toBe(0);
    });

    it('空队列：无落点', () => {
        expect(skipIndexIn(0, -1, 1)).toBeNull();
    });
});
