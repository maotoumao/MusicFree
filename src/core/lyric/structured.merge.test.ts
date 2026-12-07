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
    it('第 k 个文本行配给第 k 个非背景结构化行，空行也占号', () => {
        const raw: RawLyric = {
            translation: '甲\n\n乙\n丙',
            lines: [
                line(1000, 'a'),
                line(1500, '(bg)', { isBackground: true }),
                line(2000, 'b'),
                line(3000, 'c'),
            ],
        };

        // 背景行跳过；空行让 b 没有译文；多出来的「丙」没有行可配
        expect(column(raw, 'translation')).toEqual([
            '甲',
            undefined,
            undefined,
            '乙',
        ]);
    });

    it('插件按行拼接、没有译文的行留空：逐行对上，首尾空行不算', () => {
        const raw: RawLyric = {
            translation: ['', '乙', '', '丁'].join('\n'),
            lines: [
                line(1000, 'a'),
                line(2000, 'b'),
                line(3000, 'c'),
                line(4000, 'd'),
            ],
        };

        // 整段先去掉首尾空白：开头的空行不占号，与桌面端一致
        expect(column(raw, 'translation')).toEqual([
            '乙',
            undefined,
            '丁',
            undefined,
        ]);
    });

    it('中间的空行占号、CRLF 换行同样切分', () => {
        const raw: RawLyric = {
            translation: '甲\r\n\r\n丙',
            lines: [line(1000, 'a'), line(2000, 'b'), line(3000, 'c')],
        };

        expect(column(raw, 'translation')).toEqual(['甲', undefined, '丙']);
    });

    it('顶层行数不够时，后面的行没有这个角色', () => {
        const raw: RawLyric = {
            romanization: 'a-ro',
            lines: [line(1000, 'a'), line(2000, 'b')],
        };

        expect(column(raw, 'romanization')).toEqual(['a-ro', undefined]);
    });
});

describe('顶层文本的时间标签数值溢出：仍按带时间轴处理', () => {
    /** 分钟位长到换算后不是有限数：行级解析器不认这个标签，整行落成文字 */
    const UNPARSEABLE = `[${'9'.repeat(400)}:00.00]`;
    /** 换算后是有限数、但毫秒值超出安全整数 */
    const BEYOND_SAFE = '[99999999999999999:00.00]';

    it.each([
        ['换算后不是有限数', UNPARSEABLE],
        ['毫秒值超出安全整数', BEYOND_SAFE],
    ])('标签全部溢出（%s）→ 一行都配不上，不退化成按行序号配', (_name, tag) => {
        const raw: RawLyric = {
            translation: `${tag}甲\n${tag}乙`,
            romanization: `  ${tag}jia`,
            lines: [line(0, 'a'), line(1000, 'b')],
        };

        expect(column(raw, 'translation')).toEqual([undefined, undefined]);
        expect(column(raw, 'romanization')).toEqual([undefined, undefined]);
    });

    it('溢出的标签不在第一行（前面还有头部标签）也认得出来', () => {
        const raw: RawLyric = {
            translation: `[ti:标题]\n${UNPARSEABLE}甲`,
            lines: [line(0, 'a'), line(1000, 'b')],
        };

        expect(column(raw, 'translation')).toEqual([undefined, undefined]);
    });

    it('毫秒值刚超出安全整数的顶层行不参与匹配：那个量级的差值已经算不准', () => {
        // 结构化行在安全整数上限；顶层行比它晚约 209 ms，数值上已超出上限
        const raw: RawLyric = {
            translation: '[150119987579:01.20]译',
            lines: [line(0, 'a'), line(Number.MAX_SAFE_INTEGER, 'b')],
        };

        expect(column(raw, 'translation')).toEqual([undefined, undefined]);
    });

    it('溢出的与有效的混在一起 → 有效的照常按时间配，溢出的不占名额', () => {
        const raw: RawLyric = {
            translation: `${UNPARSEABLE}甲\n${BEYOND_SAFE}乙\n[00:01.00]丙`,
            lines: [line(0, 'a'), line(1000, 'b')],
        };

        expect(column(raw, 'translation')).toEqual([undefined, '丙']);
    });

    it('时间标签样的写法出现在句子中间 → 仍是纯文本，按行序号配', () => {
        const raw: RawLyric = {
            translation: '约在 [10:30] 见\n第二句',
            lines: [line(0, 'a'), line(1000, 'b')],
        };

        expect(column(raw, 'translation')).toEqual([
            '约在 [10:30] 见',
            '第二句',
        ]);
    });
});

describe('顶层合进来的文字计入整首 30 万字预算', () => {
    /** count 个结构化行，第 i 行在第 i 秒，原文各 1 个字 */
    const secondLines = (count: number) =>
        Array.from({ length: count }, (_unused, i) => line(i * 1000, 'a'));
    /** 一行顶层文本挂 count 个时间戳（第 0 … count-1 秒）：解析时展开成 count 行 */
    const stamped = (count: number, text: string) =>
        Array.from({ length: count }, (_unused, i) => {
            const minutes = String(Math.floor(i / 60)).padStart(2, '0');
            const seconds = String(i % 60).padStart(2, '0');
            return `[${minutes}:${seconds}.00]`;
        }).join('') + text;

    it('一行多时间戳把一句放大成几百万字：配到预算用完为止，后面的行没有译文', () => {
        // 3000 行原文占 3000 字，剩 297000；每句译文 1000 字 → 只够 297 行
        const translated = column(
            {
                translation: stamped(3000, '译'.repeat(1000)),
                lines: secondLines(3000),
            },
            'translation',
        );

        expect(translated.filter(text => text !== undefined)).toHaveLength(297);
        expect(translated[296]).toBe('译'.repeat(1000));
        expect(translated[297]).toBeUndefined();
    });

    it('预算两类文本共用：译文用掉的，音译不能再用', () => {
        const raw: RawLyric = {
            translation: stamped(200, '译'.repeat(1000)),
            romanization: stamped(200, 'y'.repeat(1000)),
            lines: secondLines(200),
        };

        // 原文 200 字 + 译文 200 × 1000 字，剩 99800：音译只够 99 行
        expect(
            column(raw, 'translation').filter(text => text !== undefined),
        ).toHaveLength(200);
        expect(
            column(raw, 'romanization').filter(text => text !== undefined),
        ).toHaveLength(99);
    });

    it('遇到第一条放不下的就此停止：后面再短的也不配（不挑着塞）', () => {
        // 299 行各 1000 字 + 3 行各 1 字 = 299003，剩 997
        const lines = [
            ...Array.from({ length: 299 }, (_unused, i) =>
                line(i * 1000, 'a'.repeat(1000), { isBackground: true }),
            ),
            line(400_000, 'a'),
            line(401_000, 'b'),
            line(402_000, 'c'),
        ];
        const texts = ['译'.repeat(500), '译'.repeat(600), '短'];
        const tail = (raw: RawLyric) => column(raw, 'translation').slice(-3);

        // 带时间轴
        expect(
            tail({
                translation: `[06:40.00]${texts[0]}\n[06:41.00]${texts[1]}\n[06:42.00]${texts[2]}`,
                lines,
            }),
        ).toEqual([texts[0], undefined, undefined]);
        // 纯文本
        expect(tail({ translation: texts.join('\n'), lines })).toEqual([
            texts[0],
            undefined,
            undefined,
        ]);
    });

    it('按行序号配的纯文本同样计入', () => {
        const raw: RawLyric = {
            translation: Array.from({ length: 400 }, () =>
                '译'.repeat(1000),
            ).join('\n'),
            lines: secondLines(400),
        };

        // 原文 400 字，剩 299600：只够 299 行
        expect(
            column(raw, 'translation').filter(text => text !== undefined),
        ).toHaveLength(299);
    });

    it('正好用满不算超', () => {
        const raw: RawLyric = {
            translation: stamped(300, '译'.repeat(999)),
            lines: secondLines(300),
        };

        // 原文 300 字 + 译文 300 × 999 字 = 300000
        expect(
            column(raw, 'translation').filter(text => text !== undefined),
        ).toHaveLength(300);
    });

    it('lines 有效时归一结果不带顶层 rawLrc：缓存里不存用不到的正文', () => {
        expect(
            toCacheableLyric({
                rawLrc: '[00:09.00]顶层'.repeat(10000),
                translation: '[00:01.00]译',
                lines: [line(1000, 'a')],
            }),
        ).toStrictEqual({
            translation: '[00:01.00]译',
            lines: [{ start: 1000, original: 'a' }],
        });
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
