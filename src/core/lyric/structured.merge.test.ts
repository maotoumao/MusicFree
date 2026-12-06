import { parseLyric } from './parser';
import { parseRawLyric, toCacheableLyric } from './structured';

import type { RawLyric, RawLyricLine } from '@/types';

/** 结构化行：start 毫秒 + 原文，其余按需覆盖 */
function line(
    start: number,
    original: RawLyricLine['original'],
    extra: Partial<RawLyricLine> = {},
): RawLyricLine {
    return { start, original, ...extra };
}

/** 解析后各行的某个整行字段 */
function column(raw: RawLyric, field: 'text' | 'translation' | 'romanization') {
    return parseRawLyric(raw).lines.map(parsed => parsed[field]);
}

describe('选源：原文', () => {
    it('lines 有效 → 原文取自 lines，顶层 rawLrc 不读', () => {
        const parsed = parseRawLyric({
            rawLrc: '[offset:500]\n[00:09.00]顶层',
            lines: [line(1000, '结构化')],
        });

        expect(parsed).toStrictEqual({
            lines: [{ time: 1, text: '结构化', index: 0 }],
            // 顶层 rawLrc 连头部标签也不读：结构化歌词的时间已是最终值
            meta: {},
            timed: true,
            sourceLines: 1,
        });
    });

    it.each([
        ['缺失', undefined],
        ['不是数组', { start: 0, original: 'x' }],
        ['为空', []],
        ['校验后没有有效行', [{ start: -1, original: 'x' }, { start: 0 }]],
    ])('lines %s → 完全走行级路径', (_name, lines) => {
        const raw = {
            rawLrc: '[00:01.00]a\n[00:02.00]b',
            translation: '[00:01.00]甲',
            romanization: '[00:02.00]bi',
            lines,
        } as unknown as RawLyric;

        expect(parseRawLyric(raw)).toStrictEqual(
            parseLyric(raw.rawLrc ?? '', {
                translation: raw.translation,
                romanization: raw.romanization,
            }),
        );
        expect(parseRawLyric(raw).lines).toStrictEqual([
            { time: 1, text: 'a', index: 0, translation: '甲' },
            { time: 2, text: 'b', index: 1, romanization: 'bi' },
        ]);
    });

    it.each([null, undefined, {}, { rawLrc: '  ' }, { romanization: 'a' }])(
        '都没有可显示的行（%p）→ 无歌词',
        raw => {
            expect(parseRawLyric(raw as RawLyric).lines).toEqual([]);
            expect(toCacheableLyric(raw)).toBeNull();
        },
    );

    it('没有 rawLrc、只有有效 lines 也算有词', () => {
        expect(toCacheableLyric({ lines: [line(0, 'a')] })).toStrictEqual({
            lines: [{ start: 0, original: 'a' }],
        });
    });
});

describe('内部歌词行的形状', () => {
    it('毫秒换成秒；整行文字恒有，片段只在来源给了逐字时间时才有', () => {
        const parsed = parseRawLyric({
            lines: [
                line(
                    1500,
                    [
                        { start: 1500, end: 1800, text: 'Hel' },
                        { start: 1800, text: 'lo ' },
                        { start: 2100, end: 2400, text: 'world' },
                    ],
                    {
                        end: 2500,
                        translation: [{ start: 1500, text: '你好世界' }],
                        romanization: 'hello',
                        voice: 'v1',
                    },
                ),
                line(2000, '(ooh)', { isBackground: true }),
            ],
        });

        expect(parsed.lines).toStrictEqual([
            {
                time: 1.5,
                end: 2.5,
                text: 'Hello world',
                textSegments: [
                    { time: 1.5, end: 1.8, text: 'Hel' },
                    { time: 1.8, text: 'lo ' },
                    { time: 2.1, end: 2.4, text: 'world' },
                ],
                translation: '你好世界',
                translationSegments: [{ time: 1.5, text: '你好世界' }],
                romanization: 'hello',
                voice: 'v1',
                index: 0,
            },
            { time: 2, text: '(ooh)', isBackground: true, index: 1 },
        ]);
        expect(parsed.timed).toBe(true);
        expect(parsed.sourceLines).toBe(2);
    });

    it('片段时间不合规而降级成字符串的文本不带片段', () => {
        const [parsed] = parseRawLyric({
            lines: [
                line(1000, [
                    { start: 2000, text: 'a' },
                    { start: 1000, text: 'b' },
                ]),
            ],
        }).lines;

        expect(parsed).toStrictEqual({ time: 1, text: 'ab', index: 0 });
    });
});

describe('选源：译文 / 音译按角色整体判断', () => {
    it('lines 里有任意一行带了这个角色 → 只用行内的，顶层同名字符串不读', () => {
        const raw: RawLyric = {
            translation: '[00:01.00]顶层甲\n[00:02.00]顶层乙',
            lines: [
                line(1000, 'a'),
                line(2000, 'b', { translation: '行内乙' }),
            ],
        };

        expect(column(raw, 'translation')).toEqual([undefined, '行内乙']);
    });

    it('只有背景行带了这个角色，也算「lines 里带了」', () => {
        const raw: RawLyric = {
            romanization: '[00:01.00]top',
            lines: [
                line(1000, 'a'),
                line(1500, '(b)', { isBackground: true, romanization: 'bg' }),
            ],
        };

        expect(column(raw, 'romanization')).toEqual([undefined, 'bg']);
    });

    it('两个角色各判各的：译文用行内，音译一行都没带就合顶层', () => {
        const raw: RawLyric = {
            translation: '[00:01.00]顶层甲',
            romanization: '[00:01.00]a-top\n[00:02.00]b-top',
            lines: [
                line(1000, 'a'),
                line(2000, 'b', { translation: '行内乙' }),
            ],
        };

        expect(column(raw, 'translation')).toEqual([undefined, '行内乙']);
        expect(column(raw, 'romanization')).toEqual(['a-top', 'b-top']);
    });

    it('行内的文本校验后全被去掉 → 视为一行都没带，改合顶层', () => {
        const raw = {
            translation: '[00:01.00]顶层甲',
            lines: [line(1000, 'a', { translation: '   ' })],
        };

        expect(column(raw, 'translation')).toEqual(['顶层甲']);
    });

    it('顶层字符串为空白 → 没有这个角色', () => {
        const raw: RawLyric = { translation: ' \n ', lines: [line(1000, 'a')] };

        expect(parseRawLyric(raw).lines).toStrictEqual([
            { time: 1, text: 'a', index: 0 },
        ]);
    });
});

describe('顶层带时间轴：按开始时刻最近匹配', () => {
    it('差值不超过 300 ms 才配，正好 300 ms 算配上', () => {
        const raw: RawLyric = {
            translation: '[00:01.30]甲\n[00:02.301]乙\n[00:02.70]丙',
            lines: [line(1000, 'a'), line(2000, 'b'), line(3000, 'c')],
        };

        // 甲差 300 配上；乙差 301 配不上；丙差 300 配给 c
        expect(column(raw, 'translation')).toEqual(['甲', undefined, '丙']);
    });

    it('一个顶层行最多用一次，按差值从小到大贪心分配', () => {
        const raw: RawLyric = {
            translation: '[00:01.20]甲',
            lines: [line(1000, 'a'), line(1300, 'b')],
        };

        // 甲离 b（差 100）比离 a（差 200）近：归 b，a 没有译文
        expect(column(raw, 'translation')).toEqual([undefined, '甲']);
    });

    it('贪心会先满足差值最小的一对，被抢走的行退而求其次', () => {
        const raw: RawLyric = {
            translation: '[00:01.00]甲\n[00:01.25]乙',
            lines: [line(1200, 'a'), line(1260, 'b')],
        };

        // 乙-b 差 10 最小先配；a 只剩甲（差 200）
        expect(column(raw, 'translation')).toEqual(['甲', '乙']);
    });

    it('差值相同时结构化行在前的先挑', () => {
        const raw: RawLyric = {
            translation: '[00:01.20]甲',
            lines: [line(1000, 'a'), line(1400, 'b')],
        };

        expect(column(raw, 'translation')).toEqual(['甲', undefined]);
    });

    it('背景行不参与：离得再近也不配给它', () => {
        const raw: RawLyric = {
            translation: '[00:01.50]甲',
            lines: [
                line(1300, 'a'),
                line(1500, '(bg)', { isBackground: true }),
            ],
        };

        expect(column(raw, 'translation')).toEqual(['甲', undefined]);
    });

    it('只有时间戳、没有文字的顶层行不占名额', () => {
        const raw: RawLyric = {
            translation: '[00:01.00]\n[00:01.10]甲',
            lines: [line(1000, 'a')],
        };

        expect(column(raw, 'translation')).toEqual(['甲']);
    });

    it('音译走同一套规则', () => {
        const raw: RawLyric = {
            romanization: '[00:00.90]a-ro\n[00:05.00]far',
            lines: [line(1000, 'a'), line(2000, 'b')],
        };

        expect(column(raw, 'romanization')).toEqual(['a-ro', undefined]);
    });

    it('配上的顶层文本只有整行文字，没有片段', () => {
        const [parsed] = parseRawLyric({
            translation: '[00:01.00]甲',
            lines: [line(1000, [{ start: 1000, text: 'a' }])],
        }).lines;

        expect(parsed).toStrictEqual({
            time: 1,
            text: 'a',
            textSegments: [{ time: 1, text: 'a' }],
            translation: '甲',
            index: 0,
        });
    });
});

describe('顶层是纯文本：按行序号逐行配', () => {
    it('第 k 个非空文本行配给第 k 个非背景结构化行，空行不占号', () => {
        const raw: RawLyric = {
            translation: '甲\n\n乙\n丙',
            lines: [
                line(1000, 'a'),
                line(1500, '(bg)', { isBackground: true }),
                line(2000, 'b'),
            ],
        };

        // 背景行跳过；多出来的「丙」没有行可配
        expect(column(raw, 'translation')).toEqual(['甲', undefined, '乙']);
    });

    it('顶层行数不够时，后面的行没有这个角色', () => {
        const raw: RawLyric = {
            romanization: 'a-ro',
            lines: [line(1000, 'a'), line(2000, 'b')],
        };

        expect(column(raw, 'romanization')).toEqual(['a-ro', undefined]);
    });
});

describe('合并不回写来源', () => {
    it('解析不改动传入的协议对象：缓存里存的仍是合并前的样子', () => {
        const raw: RawLyric = {
            translation: '[00:01.00]甲',
            lines: [line(1000, 'a')],
        };
        const cacheable = toCacheableLyric(raw);
        const snapshot = JSON.stringify(cacheable);

        parseRawLyric(cacheable);

        expect(JSON.stringify(cacheable)).toBe(snapshot);
        expect(cacheable?.lines?.[0]).toStrictEqual({
            start: 1000,
            original: 'a',
        });
    });
});
