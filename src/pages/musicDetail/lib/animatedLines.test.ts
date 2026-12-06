import {
    advanceFadeState,
    finishFading,
    ANIMATED_RADIUS,
    animatedLineIndices,
    startFadeState,
    type FadeState,
} from './animatedLines';

import type { LyricLine } from '@/types';

function makeLines(count: number): LyricLine[] {
    return Array.from({ length: count }, (_, i) => ({
        time: i,
        text: `第 ${i} 行`,
    }));
}

/** 依次把当前行换成 indices，返回最后的记录 */
function walk(state: FadeState, indices: number[]): FadeState {
    return indices.reduce(
        (current, index) => advanceFadeState(current, current.lines, index),
        state,
    );
}

function fadingOf(state: FadeState): number[] {
    return state.fading.map(line => line.index);
}

describe('advanceFadeState', () => {
    const lines = makeLines(100);

    it('当前行没变：返回原对象', () => {
        const state = startFadeState(lines, 5);
        expect(advanceFadeState(state, lines, 5)).toBe(state);
    });

    it('当前行前进：原来的当前行进淡出名单', () => {
        const state = walk(startFadeState(lines, 5), [6]);
        expect(state.activeIndex).toBe(6);
        expect(fadingOf(state)).toEqual([5]);
    });

    it('快速连跳 A→B→C：A、B 都在淡出，各有各的编号', () => {
        const state = walk(startFadeState(lines, 5), [40, 80]);
        expect(fadingOf(state)).toEqual([5, 40]);
        const [a, b] = state.fading;
        expect(a?.seq).not.toBe(b?.seq);
    });

    it('A→B→A→C：A 再次失去当前行身份是新的一次，旧的那次被顶掉', () => {
        const once = walk(startFadeState(lines, 5), [40]);
        const firstSeq = once.fading[0]?.seq;
        const again = walk(once, [5, 80]);
        expect(fadingOf(again)).toEqual([40, 5]);
        expect(again.fading[1]?.seq).not.toBe(firstSeq);
        // 旧编号到期：什么都不动
        expect(finishFading(again, firstSeq ?? -1)).toBe(again);
    });

    it('原来没有当前行（-1）或行号越界：没有行要淡出', () => {
        expect(fadingOf(walk(startFadeState(lines, -1), [3]))).toEqual([]);
        expect(fadingOf(walk(startFadeState(lines, 100), [3]))).toEqual([]);
    });

    it('当前行变成没有（-1）：原来的当前行照样淡出', () => {
        expect(fadingOf(walk(startFadeState(lines, 3), [-1]))).toEqual([3]);
    });

    it('歌词原地换了一份、当前行没变：淡出名单原样留着（同一个数组，定时器不重排）', () => {
        const state = walk(startFadeState(lines, 5), [40, 80]);
        const other = makeLines(100);
        const next = advanceFadeState(state, other, 80);
        expect(next.lines).toBe(other);
        expect(next.activeIndex).toBe(80);
        expect(next.fading).toBe(state.fading);
        expect(next.nextSeq).toBe(state.nextSeq);
    });

    it('歌词原地换了一份、同一次里当前行也变了：原来的当前行照常进淡出名单', () => {
        const state = walk(startFadeState(lines, 5), [40]);
        const other = makeLines(100);
        const next = advanceFadeState(state, other, 80);
        expect(next.lines).toBe(other);
        expect(fadingOf(next)).toEqual([5, 40]);
        // 原有的那一次编号不变，新进的是新编号
        expect(next.fading[0]).toBe(state.fading[0]);
        expect(next.fading[1]?.seq).toBe(state.nextSeq);
        expect(next.nextSeq).toBe(state.nextSeq + 1);
    });

    it('新歌词更短：越界的行号丢掉，其余留着', () => {
        const state = walk(startFadeState(lines, 5), [40, 80, 90]);
        const shorter = makeLines(50);
        // 原来的当前行 90 也越界：不进名单
        const next = advanceFadeState(state, shorter, 10);
        expect(fadingOf(next)).toEqual([5, 40]);
        // 当前行没变、只是变短
        const same = advanceFadeState(state, makeLines(60), 90);
        expect(fadingOf(same)).toEqual([5, 40]);
    });
});

describe('finishFading', () => {
    const lines = makeLines(100);

    it('只撤销对应编号的那一次', () => {
        const state = walk(startFadeState(lines, 5), [40, 80]);
        const [a, b] = state.fading;
        const afterA = finishFading(state, a?.seq ?? -1);
        expect(fadingOf(afterA)).toEqual([40]);
        expect(fadingOf(finishFading(afterA, b?.seq ?? -1))).toEqual([]);
    });

    it('编号不在名单里：返回原对象', () => {
        const state = walk(startFadeState(lines, 5), [40]);
        expect(finishFading(state, 999)).toBe(state);
    });
});

describe('animatedLineIndices', () => {
    it('当前行前后各 ANIMATED_RADIUS 行', () => {
        expect(animatedLineIndices(10, [], 100)).toEqual(
            Array.from(
                { length: ANIMATED_RADIUS * 2 + 1 },
                (_, i) => 10 - ANIMATED_RADIUS + i,
            ),
        );
    });

    it('首行 / 末行：不越界', () => {
        expect(animatedLineIndices(0, [], 100)).toEqual([0, 1, 2]);
        expect(animatedLineIndices(99, [], 100)).toEqual([97, 98, 99]);
        expect(animatedLineIndices(0, [], 1)).toEqual([0]);
    });

    it('没有当前行（纯文本歌词、还没唱到首行）：没有动画行', () => {
        expect(animatedLineIndices(-1, [], 100)).toEqual([]);
        expect(animatedLineIndices(100, [], 100)).toEqual([]);
        expect(animatedLineIndices(-1, [], 0)).toEqual([]);
    });

    it('淡出中的行并进来：升序、不重复、越界的丢掉', () => {
        const fading = [
            { index: 80, seq: 0 },
            { index: 9, seq: 1 },
            { index: 3, seq: 2 },
            { index: 500, seq: 3 },
        ];
        expect(animatedLineIndices(10, fading, 100)).toEqual([
            3, 8, 9, 10, 11, 12, 80,
        ]);
    });

    it('数量与全曲行数无关', () => {
        expect(animatedLineIndices(1500, [], 3000)).toHaveLength(
            ANIMATED_RADIUS * 2 + 1,
        );
    });
});
