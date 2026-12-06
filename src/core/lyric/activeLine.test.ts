/**
 * 结构化歌词下的当前行定位：背景行不当当前行，行的结束时刻不参与判定
 * （行级歌词的定位用例在 parser.test.ts，没有背景行时两者走同一段代码）
 */
import { AppState } from 'react-native';

import { findActiveLine, findNextMainLine } from './parser';
import {
    NO_ACTIVE_LINE,
    setCurrentLine,
    setLyricState,
    subscribeLyricContent,
} from './store';
import { parseRawLyric } from './structured';

import type { LyricContent, LyricState } from './types';
import type { ParsedLyric } from '@/types';

jest.spyOn(AppState, 'addEventListener').mockImplementation(((
    _event: string,
) => ({ remove: jest.fn() })) as unknown as typeof AppState.addEventListener);

/**
 * 主行 A（1–10 秒）与 B（5–8 秒）重叠；A 期间有一句和声，B 之后、C 之前又有一句
 * 下标：0=A 1=(bg1) 2=B 3=(bg2) 4=C
 */
function overlappingLines(): ParsedLyric {
    return parseRawLyric({
        lines: [
            { start: 1000, end: 10_000, original: 'A' },
            { start: 3000, end: 4000, original: '(bg1)', isBackground: true },
            { start: 5000, end: 8000, original: 'B' },
            { start: 9000, end: 9500, original: '(bg2)', isBackground: true },
            { start: 20_000, original: 'C' },
        ],
    }).lines;
}

/** 从头线性推进（带上一次的下标当提示）与每次从零二分，两条路径都要对 */
function indexAt(lines: ParsedLyric, time: number, hint?: number): number {
    return findActiveLine(lines, time, hint).index;
}

describe('findActiveLine：背景行与重叠', () => {
    it.each([
        [0.5, -1],
        [1, 0],
        [2.9, 0],
        // 和声开始了，当前行还是 A
        [3, 0],
        [4.5, 0],
        // B 开始：起点最晚的非背景行是 B
        [5, 2],
        // B 的 end（8 秒）过了，没有更晚开始的主行：仍是 B，不回退到还在唱的 A，也不清空
        [8.5, 2],
        // 第二句和声同样不抢
        [9.2, 2],
        [15, 2],
        [20, 4],
        [999, 4],
    ])('%p 秒 → 第 %p 行', (time, expected) => {
        const lines = overlappingLines();

        expect(indexAt(lines, time)).toBe(expected);
        // 带任意提示都得到同一个结果（提示落在背景行、落在后面的行都要能退回二分）
        for (let hint = -1; hint <= lines.length; hint += 1) {
            expect(indexAt(lines, time, hint)).toBe(expected);
        }
    });

    it('线性推进时沿提示逐行走，结果与二分一致', () => {
        const lines = overlappingLines();
        let hint = -1;
        for (let time = 0; time <= 25; time += 0.25) {
            const active = findActiveLine(lines, time, hint);
            expect(active.index).toBe(indexAt(lines, time));
            expect(active.line?.isBackground).toBeUndefined();
            hint = active.index;
        }
    });

    it('开头只有背景行时还没有当前行', () => {
        const lines = parseRawLyric({
            lines: [
                { start: 1000, original: '(intro)', isBackground: true },
                { start: 5000, original: 'A' },
            ],
        }).lines;

        expect(findActiveLine(lines, 2)).toEqual({ index: -1, line: null });
        expect(findActiveLine(lines, 2, 0)).toEqual({ index: -1, line: null });
        expect(indexAt(lines, 5)).toBe(1);
    });

    it('start 相同的两条主行（对唱）：取排在后面的那一行，与行级歌词同时间戳的口径一致', () => {
        const lines = parseRawLyric({
            lines: [
                { start: 1000, original: '甲唱', voice: 'a' },
                { start: 1000, original: '乙唱', voice: 'b' },
            ],
        }).lines;

        expect(indexAt(lines, 1)).toBe(1);
        expect(indexAt(lines, 1, 0)).toBe(1);
    });

    it('重叠行各自的 end 原样留在数据里，不被下一行的开始时刻截断', () => {
        const [a, , b] = overlappingLines();

        expect([a?.time, a?.end]).toEqual([1, 10]);
        expect([b?.time, b?.end]).toEqual([5, 8]);
    });
});

describe('findNextMainLine', () => {
    it('跳过背景行；后面没有主行时为 null', () => {
        const lines = overlappingLines();

        expect(findNextMainLine(lines, 0)?.text).toBe('B');
        expect(findNextMainLine(lines, 2)?.text).toBe('C');
        expect(findNextMainLine(lines, 4)).toBeNull();
        expect(findNextMainLine(lines, -1)?.text).toBe('A');
    });
});

describe('给悬浮歌词 / 小部件的内容', () => {
    function publish(lines: ParsedLyric, time: number): LyricContent {
        const state: LyricState = {
            status: 'loaded',
            lines,
            meta: {},
            hasTranslation: false,
            hasRomanization: false,
            timed: true,
            origin: { kind: 'plugin' },
        };
        setCurrentLine(NO_ACTIVE_LINE);
        setLyricState(state);
        setCurrentLine(findActiveLine(lines, time));
        let latest: LyricContent = { kind: 'none' };
        subscribeLyricContent(content => {
            latest = content;
        })();
        return latest;
    }

    it('当前行与下一行都只取主行（非背景行），给的是整行文字', () => {
        const lines = parseRawLyric({
            lines: [
                {
                    start: 1000,
                    original: [
                        { start: 1000, text: 'Hel' },
                        { start: 1200, text: 'lo' },
                    ],
                    translation: '你好',
                },
                { start: 1500, original: '(ooh)', isBackground: true },
                { start: 3000, original: 'World' },
            ],
        }).lines;

        const content = publish(lines, 2);

        expect(content.kind).toBe('line');
        if (content.kind === 'line') {
            expect(content.line.text).toBe('Hello');
            expect(content.line.translation).toBe('你好');
            expect(content.next?.text).toBe('World');
        }
    });

    it('最后一条主行之后只剩背景行：没有下一行', () => {
        const lines = parseRawLyric({
            lines: [
                { start: 1000, original: 'Last' },
                { start: 1500, original: '(ooh)', isBackground: true },
            ],
        }).lines;

        const content = publish(lines, 2);

        expect(content).toMatchObject({ kind: 'line', next: null });
    });
});
