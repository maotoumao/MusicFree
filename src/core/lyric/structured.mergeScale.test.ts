/**
 * 顶层带时间轴的译文 / 音译配到结构化行：实现不把候选对摆出来，但结果必须与
 * 「把差值不超过 300 ms 的候选对全部列出、按差值升序贪心」完全一致；大输入下不能爆
 */
import { parseLyric } from './parser';
import { parseRawLyric } from './structured';

import type { RawLyricLine } from '@/types';

/** 对照实现：最直白的写法，候选对全部列出来再排序 */
function referenceMatch(
    lines: RawLyricLine[],
    topLevel: string,
): (string | undefined)[] {
    // 与归一一致：按 start 排，同 start 时主行在背景行前面
    const sorted = [...lines].sort(
        (a, b) =>
            a.start - b.start ||
            (a.isBackground ? 1 : 0) - (b.isBackground ? 1 : 0),
    );
    const targets = sorted
        .map((line, index) => ({ index, line }))
        .filter(target => !target.line.isBackground);
    const sources = parseLyric(topLevel)
        .lines.filter(source => source.text !== '')
        .map(source => ({
            start: Math.round(source.time * 1000),
            text: source.text,
        }));
    const pairs: { target: number; source: number; gap: number }[] = [];
    targets.forEach((target, t) => {
        sources.forEach((source, s) => {
            const gap = Math.abs(source.start - target.line.start);
            if (gap <= 300) {
                pairs.push({ target: t, source: s, gap });
            }
        });
    });
    pairs.sort(
        (a, b) => a.gap - b.gap || a.target - b.target || a.source - b.source,
    );
    const result: (string | undefined)[] = sorted.map(() => undefined);
    const usedTargets = new Set<number>();
    const usedSources = new Set<number>();
    for (const { target, source } of pairs) {
        if (usedTargets.has(target) || usedSources.has(source)) {
            continue;
        }
        usedTargets.add(target);
        usedSources.add(source);
        result[targets[target]?.index ?? -1] = sources[source]?.text;
    }
    return result;
}

/** 固定种子的伪随机数，保证用例可复现 */
function seeded(seed: number): () => number {
    let state = seed;
    return () => {
        state = (state * 1664525 + 1013904223) % 4294967296;
        return state / 4294967296;
    };
}

/** 毫秒 → 三位小数的 LRC 时间标签 */
function tag(ms: number): string {
    const minutes = Math.floor(ms / 60_000);
    const seconds = ((ms % 60_000) / 1000).toFixed(3).padStart(6, '0');
    return `[${String(minutes).padStart(2, '0')}:${seconds}]`;
}

describe('与列出全部候选对的贪心结果一致', () => {
    it.each([1, 2, 3, 4, 5, 6, 7, 8])('随机输入（种子 %p）', seed => {
        const random = seeded(seed);
        for (let round = 0; round < 40; round += 1) {
            // 时间挤在 0–3 秒里，粒度 50 ms：大量同时刻、等距、多对多的情况
            const moment = () => Math.floor(random() * 60) * 50;
            const lines: RawLyricLine[] = Array.from(
                { length: 1 + Math.floor(random() * 25) },
                (_line, i) => ({
                    start: moment(),
                    original: `L${i}`,
                    ...(random() < 0.15 ? { isBackground: true } : {}),
                }),
            );
            const topLevel = Array.from(
                { length: 1 + Math.floor(random() * 25) },
                (_line, i) =>
                    `${tag(moment())}${random() < 0.1 ? '' : `T${i}`}`,
            ).join('\n');

            const actual = parseRawLyric({
                lines,
                translation: topLevel,
            }).lines.map(line => line.translation);

            expect(actual).toEqual(referenceMatch(lines, topLevel));
        }
    });
});

describe('大输入', () => {
    it('3000 行与 3000 条顶层行全挤在同一时刻：按先后一一配上', () => {
        const lines = Array.from({ length: 3000 }, (_line, i) => ({
            start: 1000,
            original: `L${i}`,
        }));
        const translation = Array.from(
            { length: 3000 },
            (_line, i) => `[00:01.00]T${i}`,
        ).join('\n');

        const parsed = parseRawLyric({ lines, translation }).lines;

        expect(parsed).toHaveLength(3000);
        expect(parsed.every((line, i) => line.translation === `T${i}`)).toBe(
            true,
        );
    });

    it('3000 行同一时刻、3000 条顶层行散在容差窗口内：每行都配上、每条只用一次', () => {
        const lines = Array.from({ length: 3000 }, (_line, i) => ({
            start: 1000,
            original: `L${i}`,
        }));
        // 700–1300 ms，每个毫秒上约 5 条
        const translation = Array.from(
            { length: 3000 },
            (_line, i) => `${tag(700 + (i % 601))}T${i}`,
        ).join('\n');

        const translated = parseRawLyric({ lines, translation }).lines.map(
            line => line.translation,
        );

        expect(translated.every(text => text !== undefined)).toBe(true);
        expect(new Set(translated).size).toBe(3000);
        // 差值最小的先被排在前面的行拿走：恰好在 1000 ms 上的那几条归最前面几行
        expect(translated.slice(0, 5)).toEqual([
            'T300',
            'T901',
            'T1502',
            'T2103',
            'T2704',
        ]);
    });

    it('3000 行、3000 条顶层行都配不上（全在窗口外）：没有译文', () => {
        const lines = Array.from({ length: 3000 }, (_line, i) => ({
            start: i * 10,
            original: `L${i}`,
        }));
        const translation = Array.from(
            { length: 3000 },
            (_line, i) => `${tag(600_000 + i * 10)}T${i}`,
        ).join('\n');

        const parsed = parseRawLyric({ lines, translation }).lines;

        expect(parsed.some(line => line.translation !== undefined)).toBe(false);
    });
});

describe('顶层文本里的大段空白 / 空行 / 长数字：判别是否带时间标签的扫描是线性的', () => {
    const lines = [
        { start: 0, original: 'a' },
        { start: 1000, original: 'b' },
    ];
    const translations = (translation: string) =>
        parseRawLyric({ translation, lines }).lines.map(
            parsed => parsed.translation,
        );

    // 都是百万字符量级：判别写成平方级的话跑不完，会撞上用例超时
    it('一百万个空格后面才是字', () => {
        expect(translations(`甲\n${' '.repeat(1_000_000)}乙`)).toEqual([
            '甲',
            '乙',
        ]);
    });

    // 空行占号：中间隔着空行的「乙」排到了第二行之后，没有行可配
    it('一百万个空行', () => {
        expect(translations(`甲${'\n'.repeat(1_000_000)}乙`)).toEqual([
            '甲',
            undefined,
        ]);
    });

    it('一千行、每行一千个制表符', () => {
        const blank = `${'\t'.repeat(1000)}\n`.repeat(1000);

        // 开头的空白行随整段去首尾空白一起去掉，中间的占号
        expect(translations(`${blank}甲\n${blank}乙`)).toEqual([
            '甲',
            undefined,
        ]);
    });

    it('行首是没闭合的超长数字标签：不算时间标签，按纯文本配', () => {
        // 这一行本身超过单行字数上限，配不上；但仍按纯文本走，下一行照常按序号配
        const unclosed = `[${'1'.repeat(200_000)}`;

        expect(translations(`${unclosed}\n乙`)).toEqual([undefined, '乙']);
    });

    it('每行都是「空白 + 没闭合的标签」', () => {
        const row = `${' '.repeat(500)}[12:34`;
        const text = Array.from({ length: 2000 }, () => row).join('\n');

        expect(translations(text)).toEqual([row.trim(), row.trim()]);
    });
});
