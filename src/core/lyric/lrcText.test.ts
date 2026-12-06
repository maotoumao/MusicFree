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

    it('舍入后时间戳相同的行顺延 0.01 秒，保证译文能按时间戳配回各自的行', () => {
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

    it('结构化来源 → 由解析出的行生成 LRC：逐字片段拼成整行，行内译文、背景行都带上，音译不带', () => {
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
            rawLrc: '[00:01.23]Hello\n[00:02.00](ooh)',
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
