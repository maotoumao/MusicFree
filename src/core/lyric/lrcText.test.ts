import { formatLrc, toLyricText } from './lrcText';
import { parseLyric } from './parser';

import type { RawLyric } from '@/types';

describe('formatLrc：歌词行 → 行级 LRC', () => {
    it('每行一条 [mm:ss.xx]正文；译文另成一份，时间戳逐行对齐', () => {
        expect(
            formatLrc([
                { time: 1, text: 'a', translation: '甲' },
                { time: 62.5, text: 'b' },
                { time: 3599.99, text: 'c', translation: '丙' },
            ]),
        ).toStrictEqual({
            rawLrc: '[00:01.00]a\n[01:02.50]b\n[59:59.99]c',
            translation: '[00:01.00]甲\n[59:59.99]丙',
        });
    });

    it('没有任何一行带译文 → 不产出译文', () => {
        expect(formatLrc([{ time: 0, text: 'a' }])).toStrictEqual({
            rawLrc: '[00:00.00]a',
        });
    });

    it.each([
        [1.234, '[00:01.23]'],
        [1.235, '[00:01.24]'],
        [12.345, '[00:12.35]'],
        [59.995, '[01:00.00]'],
        [0.004, '[00:00.00]'],
    ])('毫秒舍入到百分之一秒：%p 秒 → %s', (time, tag) => {
        expect(formatLrc([{ time, text: 'x' }]).rawLrc).toBe(`${tag}x`);
    });

    it('超过 99 分钟时分钟位照实写长', () => {
        expect(formatLrc([{ time: 6000, text: 'x' }]).rawLrc).toBe(
            '[100:00.00]x',
        );
    });

    it('舍入后时间戳相同的行在组内顺延 0.01 秒，保证译文能按时间戳配回各自的行', () => {
        const text = formatLrc([
            { time: 1, text: 'a', translation: '甲' },
            { time: 1, text: 'b', translation: '乙' },
            { time: 1.004, text: 'c', translation: '丙' },
            { time: 2, text: 'd' },
        ]);

        expect(text.rawLrc).toBe(
            '[00:01.00]a\n[00:01.01]b\n[00:01.02]c\n[00:02.00]d',
        );
        expect(
            parseLyric(text.rawLrc, {
                translation: text.translation,
            }).lines.map(line => [line.text, line.translation]),
        ).toEqual([
            ['a', '甲'],
            ['b', '乙'],
            ['c', '丙'],
            ['d', undefined],
        ]);
    });

    it('顺延不越过下一组原本的时间戳：挤不下的行停在最后一格，后面的行不被推迟', () => {
        // 三行同在 1.00，下一行在 1.02：只有 1.00、1.01 两格可用
        expect(
            formatLrc([
                { time: 1, text: 'a' },
                { time: 1, text: 'b' },
                { time: 1, text: 'c' },
                { time: 1.02, text: 'd' },
                { time: 1.02, text: 'e' },
                { time: 5, text: 'f' },
            ]).rawLrc,
        ).toBe(
            '[00:01.00]a\n[00:01.01]b\n[00:01.01]c\n' +
                '[00:01.02]d\n[00:01.03]e\n[00:05.00]f',
        );
    });

    it('50 行挤在同一时刻、紧跟着一行独立的：那一行的时间原样不动', () => {
        const crowd = Array.from({ length: 50 }, (_item, i) => ({
            time: 61,
            text: `c${i}`,
        }));
        const rows = formatLrc([
            ...crowd,
            { time: 61.01, text: 'next' },
            { time: 62, text: 'last' },
        ]).rawLrc.split('\n');

        expect(rows).toHaveLength(52);
        // 中间没有空格可挪：50 行都留在 61.00
        expect(
            rows.slice(0, 50).every(row => row.startsWith('[01:01.00]')),
        ).toBe(true);
        expect(rows[50]).toBe('[01:01.01]next');
        expect(rows[51]).toBe('[01:02.00]last');
    });

    it('时间戳不回头：顺延之后各行仍按原顺序、时间不减', () => {
        const lines = Array.from({ length: 400 }, (_item, i) => ({
            // 每 7 行挤在同一时刻，组与组之间只隔 0.03 秒
            time: Math.floor(i / 7) * 0.03,
            text: `t${i}`,
        }));
        const parsed = parseLyric(formatLrc(lines).rawLrc).lines;

        expect(parsed.map(line => line.text)).toEqual(
            lines.map(line => line.text),
        );
    });

    it('背景行不写：否则保存后它成了普通行，会抢当前行', () => {
        expect(
            formatLrc([
                { time: 1, text: 'a', translation: '甲' },
                {
                    time: 1,
                    text: '(ooh)',
                    translation: '（呜）',
                    isBackground: true,
                },
                { time: 2, text: 'b' },
            ]),
        ).toStrictEqual({
            rawLrc: '[00:01.00]a\n[00:02.00]b',
            translation: '[00:01.00]甲',
        });
        // 背景行也不占顺延的格子
        expect(
            formatLrc([
                { time: 1, text: 'a' },
                { time: 1, text: '(bg)', isBackground: true },
                { time: 1, text: 'b' },
            ]).rawLrc,
        ).toBe('[00:01.00]a\n[00:01.01]b');
    });

    it.each([
        ['超大', Number.MAX_VALUE / 1000],
        ['超出安全整数', 1e15],
        ['Infinity', Infinity],
        ['NaN', NaN],
        ['负数', -5],
    ])('时间没法写成时间戳的行（%s）不写，别的行照常', (_name, time) => {
        const text = formatLrc([
            { time: 1, text: 'a' },
            { time, text: 'weird', translation: '怪' },
            { time: 2, text: 'b' },
        ]);

        expect(text).toStrictEqual({ rawLrc: '[00:01.00]a\n[00:02.00]b' });
    });

    it('仍在安全整数内的大时间照实写，不出科学计数法', () => {
        expect(formatLrc([{ time: 9e12, text: 'x' }]).rawLrc).toBe(
            '[150000000000:00.00]x',
        );
        expect(formatLrc([{ time: -0, text: 'x' }]).rawLrc).toBe('[00:00.00]x');
    });

    it('全是背景行：正文为空串', () => {
        expect(
            formatLrc([{ time: 1, text: '(ooh)', isBackground: true }]),
        ).toStrictEqual({ rawLrc: '' });
    });
});

describe('toLyricText：交给编辑器的文本', () => {
    it('没有来源 → null', () => {
        expect(toLyricText(null)).toBeNull();
    });

    it('行级来源原样给，不重新生成', () => {
        const rawLrc = '[ti:歌名]\n[00:01.000]  a\n\n纯文本行';
        expect(toLyricText({ rawLrc, translation: '甲' })).toStrictEqual({
            rawLrc,
            translation: '甲',
        });
        expect(toLyricText({ rawLrc })).toStrictEqual({ rawLrc });
    });

    it('行级来源只有译文 → 正文给空串', () => {
        expect(toLyricText({ translation: '甲' })).toStrictEqual({
            rawLrc: '',
            translation: '甲',
        });
    });

    it('行级来源带音译：编辑器只收正文与译文', () => {
        expect(
            toLyricText({ rawLrc: '[00:01.00]a', romanization: '[00:01.00]A' }),
        ).toStrictEqual({ rawLrc: '[00:01.00]a' });
    });

    it('lines 无效 → 按行级来源处理', () => {
        expect(
            toLyricText({ rawLrc: 'a', lines: [] } as RawLyric),
        ).toStrictEqual({ rawLrc: 'a' });
    });

    it('结构化来源 → 由解析出的行生成 LRC：逐字片段拼成整行，行内译文带上，音译与背景行不带', () => {
        const raw: RawLyric = {
            rawLrc: '[00:09.00]顶层不读',
            lines: [
                {
                    start: 1234,
                    original: [
                        { start: 1234, text: 'Hel' },
                        { start: 1500, text: 'lo' },
                    ],
                    translation: '你好',
                    romanization: 'hello',
                },
                { start: 2000, original: '(ooh)', isBackground: true },
            ],
        };

        expect(toLyricText(raw)).toStrictEqual({
            rawLrc: '[00:01.23]Hello',
            translation: '[00:01.23]你好',
        });
    });

    it('结构化来源的译文来自顶层合并时，同样写进生成的译文', () => {
        expect(
            toLyricText({
                translation: '[00:01.10]甲',
                lines: [
                    { start: 1000, original: 'a' },
                    { start: 5000, original: 'b' },
                ],
            }),
        ).toStrictEqual({
            rawLrc: '[00:01.00]a\n[00:05.00]b',
            translation: '[00:01.00]甲',
        });
    });

    it('生成的 LRC 再解析回来，行数、时间（百分之一秒精度）、正文、译文都对得上', () => {
        const text = toLyricText({
            lines: [
                { start: 1000, original: 'a', translation: '甲' },
                { start: 1000, original: 'b', translation: '乙' },
                { start: 61_230, original: 'c' },
            ],
        });

        expect(
            parseLyric(text?.rawLrc ?? '', { translation: text?.translation })
                .lines,
        ).toStrictEqual([
            { time: 1, text: 'a', index: 0, translation: '甲' },
            { time: 1.01, text: 'b', index: 1, translation: '乙' },
            { time: 61.23, text: 'c', index: 2 },
        ]);
    });
});
