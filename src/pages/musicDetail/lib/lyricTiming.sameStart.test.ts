/**
 * 同一时刻开始的行（对唱、叠句、与主行同起的背景人声）：
 * 前一条不填 end 时，上界要取后面第一条「开始得更晚」的主行，而不是紧挨着的同 start 行
 */
import {
    linePhase,
    nextMainTime,
    OPEN_END,
    planClockedWindow,
    resolveLineSpan,
    resolveSegmentEnds,
} from './lyricTiming';

import type { LyricLine } from '@/types';

function main(time: number, extra?: Partial<LyricLine>): LyricLine {
    return { time, text: `主${time}`, ...extra };
}

function background(time: number, extra?: Partial<LyricLine>): LyricLine {
    return { time, text: `和${time}`, isBackground: true, ...extra };
}

describe('nextMainTime：跳过同时开始的主行', () => {
    it('取第一条开始得更晚的主行', () => {
        const lines = [main(5), main(5), main(5), main(11)];
        expect(nextMainTime(lines, 0)).toBe(11);
        expect(nextMainTime(lines, 1)).toBe(11);
        expect(nextMainTime(lines, 2)).toBe(11);
    });

    it('背景行后面紧跟同 start 的主行：同样跳过', () => {
        const lines = [background(17), main(17), main(23)];
        expect(nextMainTime(lines, 0)).toBe(23);
    });

    it('同 start 的行排到曲末：与末行一样没有上界', () => {
        expect(nextMainTime([main(5), main(5)], 0)).toBeUndefined();
        expect(
            nextMainTime([main(5), background(6), main(5)], 0),
        ).toBeUndefined();
    });

    it('扫描窗口内只有同 start 的主行：回退到本行开始，不变成没有上界', () => {
        const lines = [...Array.from({ length: 40 }, () => main(5)), main(9)];
        expect(nextMainTime(lines, 0)).toBe(5);
        // 窗口内全是背景行（没见到同 start 的主行）：仍按原口径返回 undefined
        expect(
            nextMainTime(
                [
                    main(5),
                    ...Array.from({ length: 40 }, () => background(5)),
                    main(9),
                ],
                0,
            ),
        ).toBeUndefined();
        // 离更晚的那行在窗口内时照常取到
        expect(nextMainTime(lines, 30)).toBe(9);
    });

    it('未排序输入里更早开始的主行：跳过，不算同时开始', () => {
        expect(nextMainTime([main(5), main(4), main(11)], 0)).toBe(11);
        expect(
            resolveLineSpan([main(5, { end: 6 }), main(4), main(11)], 0)
                ?.liveEnd,
        ).toBe(11);
    });

    it('本行时间不可用：不抛错', () => {
        expect(
            nextMainTime([{ time: 'x' } as unknown as LyricLine, main(1)], 0),
        ).toBeUndefined();
        expect(nextMainTime([main(1)], 3)).toBeUndefined();
    });
});

describe('resolveLineSpan：同 start、不填 end 的行能亮', () => {
    it('两条主行同时开始：前一条唱到下一条更晚的主行开始', () => {
        const lines = [main(5), main(5), main(11)];
        expect(resolveLineSpan(lines, 0)).toEqual({
            start: 5,
            liveEnd: 11,
            textEnd: 11,
        });
        expect(resolveLineSpan(lines, 1)).toEqual({
            start: 5,
            liveEnd: 11,
            textEnd: 11,
        });
        const span = resolveLineSpan(lines, 0);
        expect(span && linePhase(5, span.start, span.liveEnd)).toBe(1);
        expect(span && linePhase(10.9, span.start, span.liveEnd)).toBe(1);
        expect(span && linePhase(11, span.start, span.liveEnd)).toBe(2);
    });

    it('背景行与主行同时开始：背景行唱到下一条更晚的主行开始', () => {
        const lines = [main(11), background(17), main(17), main(23)];
        expect(resolveLineSpan(lines, 1)).toEqual({
            start: 17,
            liveEnd: 23,
            textEnd: 23,
        });
    });

    it('曲末两条主行同时开始：两条都没有上界，前一条也会亮', () => {
        const lines = [main(1), main(5), main(5)];
        expect(resolveLineSpan(lines, 1)?.liveEnd).toBe(OPEN_END);
        expect(resolveLineSpan(lines, 2)?.liveEnd).toBe(OPEN_END);
    });

    it('逐字片段的末段结束在下一条更晚的主行开始，而不是与行首重合', () => {
        const lines = [main(5), main(5), main(11)];
        const span = resolveLineSpan(lines, 0);
        const ends = resolveSegmentEnds(
            [
                { time: 5, text: '甲' },
                { time: 6, text: '唱' },
            ],
            span?.textEnd,
        );
        expect(ends).toEqual([6, 11]);
    });

    it('同 start 的前一条自己给了 end：只亮到自身结束，不被延长', () => {
        // 后面还有更晚的主行
        expect(
            resolveLineSpan([main(5, { end: 6 }), main(5), main(11)], 0),
        ).toEqual({ start: 5, liveEnd: 6, textEnd: 6 });
        // 同 start 的两条在曲末
        expect(
            resolveLineSpan([main(1), main(5, { end: 6 }), main(5)], 1),
        ).toEqual({ start: 5, liveEnd: 6, textEnd: 6 });
        // 同 start 里排在最后的那条（当前行）照旧：亮到下一行开始，被叠上时按自身与下一行取晚者
        expect(
            resolveLineSpan([main(5), main(5, { end: 8 }), main(11)], 1),
        ).toEqual({ start: 5, liveEnd: 11, textEnd: 8 });
        expect(
            resolveLineSpan([main(5), main(5, { end: 13 }), main(11)], 1)
                ?.liveEnd,
        ).toBe(13);
    });

    it('时钟窗口里同 start 的前一条也拿到正确的上界', () => {
        const lines = [main(1, { end: 4 }), main(5), main(5), main(11)];
        const window = planClockedWindow(lines, 2, false);
        expect(window.lines[1 - window.from]?.liveEnd).toBe(11);
        expect(window.lines[2 - window.from]?.liveEnd).toBe(11);
    });
});
