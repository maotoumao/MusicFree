import {
    clampTime,
    isStructuredLyric,
    lineClock,
    linePhase,
    MAX_LINE_SEGMENTS,
    MAX_WINDOW_SEGMENTS,
    nextMainTime,
    OPEN_END,
    planClockedWindow,
    resolveLineSpan,
    resolveSegmentEnds,
    segmentProgress,
    usableSegments,
    WINDOW_AFTER,
    WINDOW_BEFORE,
} from './lyricTiming';

import type { LyricLine, LyricSegment } from '@/types';

function main(time: number, extra?: Partial<LyricLine>): LyricLine {
    return { time, text: `主${time}`, ...extra };
}

function background(time: number, extra?: Partial<LyricLine>): LyricLine {
    return { time, text: `和${time}`, isBackground: true, ...extra };
}

/** n 个等长片段，拼起来是 n 个「字」 */
function segments(count: number, start = 0, step = 1): LyricSegment[] {
    return Array.from({ length: count }, (_, i) => ({
        time: start + i * step,
        end: start + (i + 1) * step,
        text: '字',
    }));
}

describe('isStructuredLyric', () => {
    it('只有时间和文字的行（旧插件）不算结构化', () => {
        expect(
            isStructuredLyric([
                main(1, { translation: '译' }),
                main(2, { romanization: 'yin' }),
            ]),
        ).toBe(false);
        expect(isStructuredLyric([])).toBe(false);
    });

    it('任意一行带结束时刻 / 背景人声 / 逐字片段即算', () => {
        expect(isStructuredLyric([main(1), main(2, { end: 3 })])).toBe(true);
        expect(isStructuredLyric([main(1), background(2)])).toBe(true);
        expect(
            isStructuredLyric([main(1, { textSegments: segments(1) })]),
        ).toBe(true);
        expect(
            isStructuredLyric([main(1, { romanizationSegments: segments(1) })]),
        ).toBe(true);
    });
});

describe('nextMainTime', () => {
    it('跳过背景行取下一条主行的开始', () => {
        const lines = [main(1), background(2), background(3), main(5)];
        expect(nextMainTime(lines, 0)).toBe(5);
        expect(nextMainTime(lines, 1)).toBe(5);
        expect(nextMainTime(lines, 3)).toBeUndefined();
    });

    it('后面全是背景行：有限步内放弃，不扫完全曲', () => {
        const lines = [
            main(0),
            ...Array.from({ length: 5000 }, (_, i) => background(i + 1)),
            main(9999),
        ];
        expect(nextMainTime(lines, 0)).toBeUndefined();
    });
});

describe('resolveLineSpan', () => {
    it('主行唱到下一条主行开始；没有下一条主行就没有上界', () => {
        const lines = [main(1), main(4)];
        expect(resolveLineSpan(lines, 0)).toEqual({
            start: 1,
            liveEnd: 4,
            textEnd: 4,
        });
        expect(resolveLineSpan(lines, 1)).toEqual({
            start: 4,
            liveEnd: OPEN_END,
            textEnd: undefined,
        });
    });

    it('主行自身结束早于下一行：仍高亮到下一行开始，片段回退用自身的结束', () => {
        const lines = [main(1, { end: 3 }), main(4)];
        expect(resolveLineSpan(lines, 0)).toEqual({
            start: 1,
            liveEnd: 4,
            textEnd: 3,
        });
    });

    it('被下一行叠上的主行：在自身结束前仍算在唱', () => {
        const lines = [main(1, { end: 6 }), main(4)];
        expect(resolveLineSpan(lines, 0)?.liveEnd).toBe(6);
    });

    it('背景行按自身结束；没给就到下一条主行开始', () => {
        const lines = [
            main(1),
            background(2, { end: 3 }),
            background(2),
            main(5),
        ];
        expect(resolveLineSpan(lines, 1)).toEqual({
            start: 2,
            liveEnd: 3,
            textEnd: 3,
        });
        expect(resolveLineSpan(lines, 2)).toEqual({
            start: 2,
            liveEnd: 5,
            textEnd: 5,
        });
    });

    it('时间不是有限数、结束早于开始、行号越界：不抛错', () => {
        expect(resolveLineSpan([main(NaN)], 0)).toBeNull();
        expect(resolveLineSpan([main(1)], 5)).toBeNull();
        expect(resolveLineSpan([main(2, { end: 1 }), main(4)], 0)).toEqual({
            start: 2,
            liveEnd: 4,
            textEnd: 4,
        });
        expect(
            resolveLineSpan(
                [{ time: 'x', text: 1 } as unknown as LyricLine],
                0,
            ),
        ).toBeNull();
    });
});

describe('resolveSegmentEnds', () => {
    it('自身结束 → 下一片段开始 → 行结束', () => {
        const list: LyricSegment[] = [
            { time: 1, end: 1.5, text: 'a' },
            { time: 2, text: 'b' },
            { time: 3, text: 'c' },
        ];
        expect(resolveSegmentEnds(list, 4)).toEqual([1.5, 3, 4]);
    });

    it('末尾片段什么都没有：到点整段亮起（结束 = 开始）', () => {
        expect(resolveSegmentEnds([{ time: 3, text: 'c' }], undefined)).toEqual(
            [3],
        );
    });

    it('补出来的结束不晚于开始、或不是有限数：按结束 = 开始', () => {
        const list: LyricSegment[] = [
            { time: 2, text: 'a' },
            { time: 2, text: 'b' },
            { time: 5, end: NaN, text: 'c' },
            { time: 6, end: 1, text: 'd' },
        ];
        expect(resolveSegmentEnds(list, 4)).toEqual([2, 5, 6, 6]);
    });
});

describe('usableSegments', () => {
    it('拼起来等于整行文字才可用', () => {
        const list = segments(3);
        expect(usableSegments(list, '字字字')).toBe(list);
        expect(usableSegments(list, '字字')).toBeNull();
        expect(usableSegments(list, undefined)).toBeNull();
    });

    it('不是数组、为空、超过上限、片段缺字段：一律不可用', () => {
        expect(usableSegments(undefined, '')).toBeNull();
        expect(usableSegments('字', '字')).toBeNull();
        expect(usableSegments([], '')).toBeNull();
        const many = segments(MAX_LINE_SEGMENTS + 1);
        expect(
            usableSegments(many, '字'.repeat(MAX_LINE_SEGMENTS + 1)),
        ).toBeNull();
        expect(usableSegments([null], 'null')).toBeNull();
        expect(usableSegments([{ time: 1, text: 1 }], '1')).toBeNull();
        expect(usableSegments([{ time: NaN, text: '字' }], '字')).toBeNull();
        expect(usableSegments([{ text: '字' }], '字')).toBeNull();
    });
});

describe('planClockedWindow', () => {
    const song = Array.from({ length: 100 }, (_, i) =>
        main(i * 4, { end: i * 4 + 3, textSegments: segments(4, i * 4) }),
    );
    // segments() 的文字是「字」，与行文字无关：这里只看数组长度
    it('窗口是当前行前后固定几行，与全曲行数无关', () => {
        const plan = planClockedWindow(song, 50, false);
        expect(plan.from).toBe(50 - WINDOW_BEFORE);
        expect(plan.lines).toHaveLength(WINDOW_BEFORE + 1 + WINDOW_AFTER);
        expect(plan.animated).toBe(true);
        expect(plan.lines.every(line => line?.karaoke)).toBe(true);
    });

    it('还没进第一行：从头圈几行；到末尾：不越界', () => {
        const head = planClockedWindow(song, -1, false);
        expect(head.from).toBe(0);
        expect(head.lines).toHaveLength(WINDOW_AFTER);
        const tail = planClockedWindow(song, 99, false);
        expect(tail.from).toBe(99 - WINDOW_BEFORE);
        expect(tail.lines).toHaveLength(WINDOW_BEFORE + 1);
        expect(tail.lines[WINDOW_BEFORE]?.liveEnd).toBe(OPEN_END);
    });

    it('空歌词、行号越界：给出空窗口或夹回范围内，不抛错', () => {
        expect(planClockedWindow([], 3, false)).toEqual({
            from: 0,
            lines: [],
            animated: false,
        });
        const plan = planClockedWindow(song, 5000, false);
        expect(plan.from).toBe(99 - WINDOW_BEFORE);
    });

    it('没有片段的结构化歌词：行仍由时钟驱动，但不需要逐帧', () => {
        const lines = [
            main(0, { end: 1 }),
            background(0.5, { end: 1 }),
            main(2),
        ];
        const plan = planClockedWindow(lines, 0, false);
        expect(plan.animated).toBe(false);
        expect(plan.lines.map(line => line?.karaoke)).toEqual([
            false,
            false,
            false,
        ]);
    });

    it('音译片段只在显示音译时计入', () => {
        const lines = [main(0, { romanizationSegments: segments(3) }), main(4)];
        expect(planClockedWindow(lines, 0, false).animated).toBe(false);
        expect(planClockedWindow(lines, 0, true).lines[0]?.karaoke).toBe(true);
    });

    it('片段预算：先当前行、再后面的行、最后前面的行；超出的行不逐字', () => {
        const full = segments(MAX_LINE_SEGMENTS);
        const lines = Array.from({ length: 8 }, (_, i) =>
            main(i, { textSegments: full }),
        );
        const plan = planClockedWindow(lines, 3, false);
        const karaoke = plan.lines.map(line => line?.karaoke);
        // 预算 = 两行满额：当前行（3）与它后一行（4）
        expect(MAX_WINDOW_SEGMENTS).toBe(MAX_LINE_SEGMENTS * 2);
        expect(karaoke).toEqual([
            false,
            false,
            false,
            true,
            true,
            false,
            false,
            false,
        ]);
    });

    it('超过单行上限的片段数组不逐字、也不占预算', () => {
        const lines = [
            main(0, { textSegments: segments(MAX_LINE_SEGMENTS + 1) }),
            main(1, { textSegments: segments(2, 1) }),
        ];
        const plan = planClockedWindow(lines, 0, false);
        expect(plan.lines.map(line => line?.karaoke)).toEqual([false, true]);
    });

    it('窗口里夹着时间不可用的行：那一行按整行渲染', () => {
        const lines = [main(0), main(NaN), main(2, { end: 3 })];
        const plan = planClockedWindow(lines, 0, false);
        expect(plan.lines[1]).toBeNull();
        expect(plan.lines[2]).not.toBeNull();
    });
});

describe('逐帧用的三个函数', () => {
    it('clampTime：区间外停在端点，NaN 落到下端', () => {
        expect(clampTime(0, 1, 3)).toBe(1);
        expect(clampTime(2, 1, 3)).toBe(2);
        expect(clampTime(9, 1, 3)).toBe(3);
        expect(clampTime(NaN, 1, 3)).toBe(1);
    });

    it('linePhase：[start, liveEnd) 为正在唱', () => {
        expect(linePhase(0.99, 1, 3)).toBe(0);
        expect(linePhase(1, 1, 3)).toBe(1);
        expect(linePhase(2.99, 1, 3)).toBe(1);
        expect(linePhase(3, 1, 3)).toBe(2);
        expect(linePhase(NaN, 1, 3)).toBe(0);
        expect(linePhase(1e9, 1, OPEN_END)).toBe(1);
    });

    it('segmentProgress：没唱到 0、唱完 1、中间线性', () => {
        expect(segmentProgress(0, 1, 3)).toBe(0);
        expect(segmentProgress(1, 1, 3)).toBe(0);
        expect(segmentProgress(2, 1, 3)).toBe(0.5);
        expect(segmentProgress(3, 1, 3)).toBe(1);
        expect(segmentProgress(4, 1, 3)).toBe(1);
        expect(segmentProgress(NaN, 1, 3)).toBe(0);
    });

    it('segmentProgress：时长为 0 的片段到点即亮', () => {
        expect(segmentProgress(0.9, 1, 1)).toBe(0);
        expect(segmentProgress(1, 1, 1)).toBe(1);
        expect(segmentProgress(1.1, 1, 1)).toBe(1);
    });
});

describe('lineClock：片段读的行内时刻', () => {
    it('行开始前恒为 -1，开始后钳在 [start, segmentsEnd]，NaN 当作没开始', () => {
        expect(lineClock(0, 5, 8)).toBe(-1);
        expect(lineClock(4.99, 5, 8)).toBe(-1);
        expect(lineClock(NaN, 5, 8)).toBe(-1);
        expect(lineClock(5, 5, 8)).toBe(5);
        expect(lineClock(6, 5, 8)).toBe(6);
        expect(lineClock(99, 5, 8)).toBe(8);
    });

    /** 时钟走到 clock 时，各片段的进度（与界面的算法一致） */
    function progressAt(
        clock: number,
        start: number,
        parts: LyricSegment[],
        textEnd: number | undefined,
    ): number[] {
        const ends = resolveSegmentEnds(parts, textEnd);
        const lineTime = lineClock(clock, start, Math.max(start, ...ends));
        return parts.map((part, i) =>
            segmentProgress(lineTime, part.time, ends[i] ?? part.time),
        );
    }

    it('行首时长为 0 的片段：行开始前不亮，到点才亮；往回拖到行前也不亮', () => {
        const parts: LyricSegment[] = [
            { time: 5, end: 5, text: '啊' },
            { time: 5, end: 7, text: '字' },
        ];

        expect(progressAt(0, 5, parts, 8)).toEqual([0, 0]);
        expect(progressAt(4.99, 5, parts, 8)).toEqual([0, 0]);
        expect(progressAt(5, 5, parts, 8)).toEqual([1, 0]);
        expect(progressAt(6, 5, parts, 8)).toEqual([1, 0.5]);
        expect(progressAt(4, 5, parts, 8)).toEqual([0, 0]);
    });

    it('前两个片段同起点、首个没给结束：同样到点才亮', () => {
        const parts: LyricSegment[] = [
            { time: 5, text: '啊' },
            { time: 5, end: 7, text: '字' },
        ];

        expect(progressAt(4.99, 5, parts, 8)).toEqual([0, 0]);
        expect(progressAt(5, 5, parts, 8)).toEqual([1, 0]);
    });

    it('从 0 秒开始的行：时钟还没读到有效时刻时不亮', () => {
        const parts: LyricSegment[] = [{ time: 0, end: 0, text: '啊' }];

        expect(progressAt(NaN, 0, parts, 3)).toEqual([0]);
        expect(progressAt(0, 0, parts, 3)).toEqual([1]);
    });
});
