/**
 * 插件返回的歌词按完全不可信处理：读属性会抛、对象带环、体量离谱、数值离谱，都不能把异常或卡顿带进来
 * （校验降级表本身的用例在 structured.validation.test.ts）
 */
import * as parser from './parser';
import {
    normalizeRawLyric,
    parseRawLyric,
    toCacheableLyric,
} from './structured';

import type { RawLyric } from '@/types';

/** 读到指定属性就抛错的对象 */
function throwingOn(key: string, base: Record<string, unknown> = {}) {
    return Object.defineProperty({ ...base }, key, {
        enumerable: true,
        get() {
            throw new Error(`getter ${key}`);
        },
    });
}

function validated(lines: unknown) {
    return normalizeRawLyric({ lines }).lines;
}

const NO_LYRIC = { lines: [], meta: {}, timed: false, sourceLines: 0 };

afterEach(() => {
    jest.restoreAllMocks();
});

describe('读属性会抛错', () => {
    it('读 lines 抛错 → 当 lines 无效，走行级路径', () => {
        const raw = throwingOn('lines', { rawLrc: '[00:01.00]a' });

        expect(normalizeRawLyric(raw)).toStrictEqual({ rawLrc: '[00:01.00]a' });
        expect(parseRawLyric(raw as RawLyric).lines).toStrictEqual([
            { time: 1, text: 'a', index: 0 },
        ]);
        expect(toCacheableLyric(raw)).toStrictEqual({ rawLrc: '[00:01.00]a' });
    });

    it.each(['start', 'original'])(
        '某一行的必填字段 %s 抛错 → 只去掉这一行',
        key => {
            expect(
                validated([
                    { start: 0, original: 'ok' },
                    throwingOn(key, { start: 1, original: 'x' }),
                    { start: 2, original: 'also ok' },
                ]),
            ).toStrictEqual([
                { start: 0, original: 'ok' },
                { start: 2, original: 'also ok' },
            ]);
        },
    );

    it.each(['end', 'translation', 'romanization', 'voice', 'isBackground'])(
        '某一行的可选字段 %s 抛错 → 只当没有这一项，行与别的字段都留着',
        key => {
            const full = {
                start: 1000,
                end: 2000,
                original: 'x',
                translation: '译',
                romanization: 'yin',
                voice: 'v',
                isBackground: true,
            };
            const expected: Record<string, unknown> = { ...full };
            delete expected[key];

            expect(
                validated([
                    { start: 0, original: 'main' },
                    throwingOn(key, full),
                ]),
            ).toStrictEqual([{ start: 0, original: 'main' }, expected]);
        },
    );

    it('片段的 text 抛错 → 去掉这段文本；出在原文上就去掉该行，出在译文上行还在', () => {
        const bad = [throwingOn('text', { start: 0, text: 'x' })];

        expect(
            validated([
                { start: 0, original: 'a', translation: bad },
                { start: 1, original: bad },
            ]),
        ).toStrictEqual([{ start: 0, original: 'a' }]);
    });

    it('片段的 start 抛错 → 时间不合规，降级为字符串；end 抛错 → end 未知', () => {
        expect(
            validated([
                {
                    start: 0,
                    original: [
                        { start: 0, text: 'a' },
                        throwingOn('start', { start: 1, text: 'b' }),
                    ],
                },
                {
                    start: 5,
                    original: [
                        throwingOn('end', { start: 5, end: 6, text: 'c' }),
                    ],
                },
            ]),
        ).toStrictEqual([
            { start: 0, original: 'ab' },
            { start: 5, original: [{ start: 5, text: 'c' }] },
        ]);
    });

    it('数组里某一项读取抛错 → 当作没有这一项', () => {
        const lines = new Proxy(
            [
                { start: 0, original: 'a' },
                { start: 1, original: 'b' },
            ],
            {
                get(target, key, receiver) {
                    if (key === '0') {
                        throw new Error('trap');
                    }
                    return Reflect.get(target, key, receiver);
                },
            },
        );

        expect(validated(lines)).toStrictEqual([{ start: 1, original: 'b' }]);
    });

    it.each(['translation', 'romanization'])(
        '读顶层 %s 抛错 → 只当没有这一项：正文照用，不会被记成没词',
        key => {
            const lineLevel = throwingOn(key, { rawLrc: '[00:01.00]a' });
            expect(toCacheableLyric(lineLevel)).toStrictEqual({
                rawLrc: '[00:01.00]a',
            });

            const structured = throwingOn(key, {
                lines: [{ start: 0, original: 'x' }],
            });
            expect(toCacheableLyric(structured)).toStrictEqual({
                lines: [{ start: 0, original: 'x' }],
            });
        },
    );

    it('读顶层 rawLrc 抛错：lines 有效就不受影响（根本不读它）', () => {
        const raw = throwingOn('rawLrc', {
            translation: '[00:00.00]译',
            lines: [{ start: 0, original: 'x' }],
        });

        expect(toCacheableLyric(raw)).toStrictEqual({
            translation: '[00:00.00]译',
            lines: [{ start: 0, original: 'x' }],
        });
    });

    it('lines 不可用、读 rawLrc 又抛错 → 正文读不到，无词（不拿译文顶上）', () => {
        for (const lines of [
            undefined,
            'bad',
            [{ start: -1, original: 'x' }],
        ]) {
            const raw = throwingOn('rawLrc', {
                translation: '[00:01.00]译',
                lines,
            });

            expect(normalizeRawLyric(raw)).toStrictEqual({});
            expect(parseRawLyric(raw as RawLyric)).toStrictEqual(NO_LYRIC);
            expect(toCacheableLyric(raw)).toBeNull();
        }
    });

    it('整个返回值是一碰就抛的 Proxy / 已撤销的 Proxy → 无词', () => {
        const hostile = new Proxy(
            {},
            {
                get() {
                    throw new Error('trap');
                },
            },
        );
        const revocable = Proxy.revocable({}, {});
        revocable.revoke();

        for (const raw of [hostile, revocable.proxy]) {
            expect(normalizeRawLyric(raw)).toStrictEqual({});
            expect(parseRawLyric(raw as RawLyric)).toStrictEqual(NO_LYRIC);
            expect(toCacheableLyric(raw)).toBeNull();
        }
    });

    it('每个属性只读一次：两次读到不同值的 getter 钻不了空子', () => {
        let reads = 0;
        const segment = Object.defineProperty({ start: 0 }, 'text', {
            get() {
                reads += 1;
                // 第一次像个字符串，之后变成对象
                return reads === 1 ? 'a' : { evil: true };
            },
        });

        expect(validated([{ start: 0, original: [segment] }])).toStrictEqual([
            { start: 0, original: [{ start: 0, text: 'a' }] },
        ]);
        expect(reads).toBe(1);
    });

    it('谎报长度、越读越长的数组 Proxy：长度只读一次，不会一直读下去', () => {
        let reads = 0;
        const endless = new Proxy([{ start: 0, original: 'a' }], {
            get(target, key, receiver) {
                if (key === 'length') {
                    reads += 1;
                    // 每读一次长度就再长一截
                    return reads * 2;
                }
                if (typeof key === 'string' && /^\d+$/.test(key)) {
                    return { start: Number(key), original: `line ${key}` };
                }
                return Reflect.get(target, key, receiver);
            },
        });

        expect(validated(endless)).toHaveLength(2);
        expect(reads).toBe(1);
    });

    /** length 被换成指定值的数组 Proxy；下标照常能读 */
    function withLength(length: unknown, item: (index: number) => unknown) {
        return new Proxy([] as unknown[], {
            get(target, key, receiver) {
                if (key === 'length') {
                    return length;
                }
                if (typeof key === 'string' && /^\d+$/.test(key)) {
                    return item(Number(key));
                }
                return Reflect.get(target, key, receiver);
            },
        });
    }

    it('length 是每次转换都变大的对象 → 不是整数原始值，数组不可用（绕不过行数上限，也拉不出无界循环）', () => {
        let conversions = 0;
        const growing = {
            valueOf() {
                conversions += 1;
                return conversions;
            },
        };
        const lines = withLength(growing, index => ({
            start: index,
            original: `line ${index}`,
        }));

        expect(
            normalizeRawLyric({ rawLrc: '[00:01.00]a', lines }),
        ).toStrictEqual({ rawLrc: '[00:01.00]a' });
        // 连一次数值转换都没做：没拿它去比大小
        expect(conversions).toBe(0);
        // 片段数组同理：这段文本不可用
        expect(
            validated([
                {
                    start: 0,
                    original: 'a',
                    translation: withLength(growing, index => ({
                        start: index,
                        text: 'x',
                    })),
                },
            ]),
        ).toStrictEqual([{ start: 0, original: 'a' }]);
    });

    it.each([NaN, Infinity, -1, 1.5, '2', null, undefined, 3001])(
        'length 为 %p → 数组不可用',
        length => {
            const lines = withLength(length, index => ({
                start: index,
                original: 'x',
            }));

            expect(validated(lines)).toBeUndefined();
        },
    );

    it('解析途中出了意外也不往外抛：按无词处理', () => {
        jest.spyOn(parser, 'parseLyric').mockImplementation(() => {
            throw new Error('boom');
        });
        jest.spyOn(parser, 'decodeLyric').mockImplementation(() => {
            throw new Error('boom');
        });

        expect(parseRawLyric({ rawLrc: '[00:01.00]a' })).toStrictEqual(
            NO_LYRIC,
        );
        expect(toCacheableLyric({ rawLrc: '[00:01.00]a' })).toBeNull();
        expect(
            parseRawLyric({
                translation: '[00:01.00]甲',
                lines: [{ start: 1000, original: 'a' }],
            }),
        ).toStrictEqual(NO_LYRIC);
    });
});

describe('带环、深层嵌套的对象', () => {
    it('只按已知字段、固定层数读：环和多余的嵌套碰都不碰，结果照常可以 JSON 落盘', () => {
        const line: Record<string, unknown> = { start: 1000, original: 'a' };
        line.self = line;
        const segment: Record<string, unknown> = { start: 2000, text: 'b' };
        segment.parent = line;
        let deep: Record<string, unknown> = {};
        for (let i = 0; i < 10_000; i += 1) {
            deep = { deep };
        }
        const raw: Record<string, unknown> = {
            rawLrc: '[00:09.00]top',
            lines: [line, { start: 2000, original: [segment], extra: deep }],
            extra: deep,
        };
        raw.self = raw;

        const lyric = toCacheableLyric(raw);

        expect(lyric).toStrictEqual({
            lines: [
                { start: 1000, original: 'a' },
                { start: 2000, original: [{ start: 2000, text: 'b' }] },
            ],
        });
        expect(() => JSON.stringify(lyric)).not.toThrow();
    });

    it('文本位置上放了嵌套数组 / 对象：按形状不对去掉，不往里钻', () => {
        const nested: unknown[] = [];
        nested.push(nested);

        expect(
            validated([
                { start: 0, original: 'a', translation: nested },
                { start: 1, original: [[{ start: 1, text: 'x' }]] },
                { start: 2, original: { start: 2, text: 'x' } },
            ]),
        ).toStrictEqual([{ start: 0, original: 'a' }]);
    });
});

describe('体量上限', () => {
    /** count 行、每行 perLine 个单字片段的逐字歌词 */
    function wordLevel(count: number, perLine: number) {
        return Array.from({ length: count }, (_line, i) => ({
            start: i * 1000,
            original: Array.from({ length: perLine }, (_seg, j) => ({
                start: i * 1000 + j,
                text: '字',
            })),
            translation: [{ start: i * 1000, text: '译' }],
        }));
    }

    it('整首片段数没超预算（20000）：片段照留', () => {
        // 199 × (100 + 1) = 20099 > 20000；198 × 101 = 19998 ≤ 20000
        const lines = validated(wordLevel(198, 100));

        expect(lines).toHaveLength(198);
        expect(lines?.every(line => Array.isArray(line.original))).toBe(true);
        expect(lines?.every(line => Array.isArray(line.translation))).toBe(
            true,
        );
    });

    it('整首片段数超出预算：所有文本降级为字符串，行与文字都还在', () => {
        const lines = validated(wordLevel(199, 100));

        expect(lines).toHaveLength(199);
        expect(lines?.[0]).toStrictEqual({
            start: 0,
            original: '字'.repeat(100),
            translation: '译',
        });
        expect(
            lines?.every(
                line =>
                    line.original === '字'.repeat(100) &&
                    line.translation === '译',
            ),
        ).toBe(true);
        // 降级后的结果再归一一次不变（缓存读回走的就是这条）
        expect(validated(lines)).toStrictEqual(lines);
    });

    it('协议允许的最大形状（3000 行 × 3 段文本 × 300 片段）：超出扫描预算，放弃 lines，不会留下上百万个片段', () => {
        const segments = Array.from({ length: 300 }, (_seg, j) => ({
            start: j,
            text: 'a',
        }));
        const raw = {
            rawLrc: '[00:01.00]fallback',
            lines: Array.from({ length: 3000 }, () => ({
                start: 0,
                original: segments,
                translation: segments,
                romanization: segments,
            })),
        };

        expect(normalizeRawLyric(raw)).toStrictEqual({
            rawLrc: '[00:01.00]fallback',
        });
    });

    it('扫描预算（60000 个原始片段）：正好用满不算超；片段数超出 20000 的照常降级', () => {
        const segments = Array.from({ length: 300 }, (_seg, j) => ({
            start: j,
            text: 'a',
        }));
        const lines = (count: number) =>
            Array.from({ length: count }, () => ({
                start: 0,
                original: segments,
            }));

        const parsed = parseRawLyric({ lines: lines(200) });
        expect(parsed.lines).toHaveLength(200);
        expect(parsed.lines.some(line => line.textSegments)).toBe(false);
        expect(parsed.lines[199]?.text).toBe('a'.repeat(300));

        expect(validated(lines(201))).toBeUndefined();
    });

    it('空片段也算扫描量：塞满空片段的输入同样被扫描预算拦下', () => {
        const hollow = [
            ...Array.from({ length: 299 }, () => ({ start: 0, text: '' })),
            { start: 0, text: 'a' },
        ];
        const lines = (count: number) =>
            Array.from({ length: count }, () => ({
                start: 0,
                original: hollow,
            }));

        // 200 行 × 300 = 60000：留下来的片段只有 200 个，远没到片段预算，片段照留
        const kept = validated(lines(200));
        expect(kept).toHaveLength(200);
        expect(kept?.[0]?.original).toStrictEqual([{ start: 0, text: 'a' }]);
        // 201 行 × 300 = 60300：超出扫描预算
        expect(validated(lines(201))).toBeUndefined();
    });

    it('单段文本超过 1000 字 → 去掉该文本；正好 1000 字不算', () => {
        expect(
            validated([
                { start: 0, original: 'a', translation: 'x'.repeat(1001) },
                { start: 1, original: 'x'.repeat(1001) },
                { start: 2, original: 'x'.repeat(1000) },
            ]),
        ).toStrictEqual([
            { start: 0, original: 'a' },
            { start: 2, original: 'x'.repeat(1000) },
        ]);
    });

    it('拼接前先看会不会超长：超长的那一片不拼上去，后面的片段也不再读', () => {
        // 300 片各 400 万字：全拼起来再查的话是 12 亿字，超出引擎的字符串长度上限，会直接抛错
        const huge = 'x'.repeat(4_000_000);
        let reads = 0;
        const segments = Array.from({ length: 300 }, (_unused, i) => ({
            start: i,
            get text() {
                reads += 1;
                return huge;
            },
        }));

        // 只丢这段文本所在的行，别的行不受牵连
        expect(
            validated([
                { start: 0, original: 'a' },
                { start: 1, original: segments },
            ]),
        ).toStrictEqual([{ start: 0, original: 'a' }]);
        expect(reads).toBe(1);
    });

    it('片段拼起来正好 1000 字保留，1001 字去掉', () => {
        const pieces = (last: number) => [
            { start: 0, text: 'x'.repeat(500) },
            { start: 1, text: 'x'.repeat(last) },
        ];

        expect(validated([{ start: 0, original: pieces(500) }])).toHaveLength(
            1,
        );
        expect(
            validated([{ start: 0, original: pieces(501) }]),
        ).toBeUndefined();
    });

    it('片段拼起来超过 1000 字 → 去掉该文本（不是降级成超长字符串）', () => {
        const long = Array.from({ length: 11 }, (_seg, j) => ({
            start: j,
            text: 'x'.repeat(100),
        }));

        expect(
            validated([
                { start: 0, original: 'a', romanization: long },
                { start: 1, original: long },
            ]),
        ).toStrictEqual([{ start: 0, original: 'a' }]);
    });

    it('一个片段塞进超大字符串：不拼、不留', () => {
        const huge = 'x'.repeat(5_000_000);

        expect(
            validated([
                { start: 0, original: 'a', translation: huge },
                { start: 1, original: [{ start: 1, text: huge }] },
            ]),
        ).toStrictEqual([{ start: 0, original: 'a' }]);
    });

    it('整首字数超出预算（30 万）→ 放弃 lines，走行级路径', () => {
        const line = { start: 0, original: 'x'.repeat(1000) };

        expect(validated(Array.from({ length: 300 }, () => line))).toHaveLength(
            300,
        );
        expect(
            normalizeRawLyric({
                rawLrc: '[00:01.00]fallback',
                lines: Array.from({ length: 301 }, () => line),
            }),
        ).toStrictEqual({ rawLrc: '[00:01.00]fallback' });
    });

    it('voice 超过 100 字 → 视为没有', () => {
        expect(
            validated([
                { start: 0, original: 'a', voice: 'v'.repeat(101) },
                { start: 1, original: 'b', voice: 'v'.repeat(100) },
            ]),
        ).toStrictEqual([
            { start: 0, original: 'a' },
            { start: 1, original: 'b', voice: 'v'.repeat(100) },
        ]);
    });
});

describe('数值', () => {
    it('区间与先后拿原值比，比完再取整：差不到 1 毫秒的越界也算越界', () => {
        // 取整后都是 10，但原值上片段比行早
        expect(
            validated([
                { start: 10.4, original: [{ start: 10.3, text: 'a' }] },
            ]),
        ).toStrictEqual([{ start: 10, original: 'a' }]);
        // 取整后都是 99，但原值上片段比行的 end 晚
        expect(
            validated([
                { start: 0, end: 99.2, original: [{ start: 99.4, text: 'a' }] },
            ]),
        ).toStrictEqual([{ start: 0, end: 99, original: 'a' }]);
        // 取整后都是 20，但原值上后一个片段比前一个早
        expect(
            validated([
                {
                    start: 0,
                    original: [
                        { start: 20.4, text: 'a' },
                        { start: 20.3, text: 'b' },
                    ],
                },
            ]),
        ).toStrictEqual([{ start: 0, original: 'ab' }]);
    });

    it('end 的有效性同样看原值：原值早于 start 就是未知，哪怕取整后相等', () => {
        expect(
            validated([
                {
                    start: 10.6,
                    end: 10.5,
                    original: [{ start: 10.8, end: 10.7, text: 'a' }],
                },
            ]),
        ).toStrictEqual([{ start: 11, original: [{ start: 11, text: 'a' }] }]);
    });

    it('原值合规、取整后相等的照常保留', () => {
        expect(
            validated([
                {
                    start: 10.2,
                    end: 10.4,
                    original: [
                        { start: 10.3, end: 10.4, text: 'a' },
                        { start: 10.4, text: 'b' },
                    ],
                },
            ]),
        ).toStrictEqual([
            {
                start: 10,
                end: 10,
                original: [
                    { start: 10, end: 10, text: 'a' },
                    { start: 10, text: 'b' },
                ],
            },
        ]);
    });

    it('不留 -0：-0 与取整得到的 -0 都归成 0', () => {
        const [line] =
            validated([
                {
                    start: -0,
                    end: -0,
                    original: [{ start: -0, end: 0.2, text: 'a' }],
                },
            ]) ?? [];
        const segment = Array.isArray(line?.original)
            ? line.original[0]
            : undefined;

        for (const value of [
            line?.start,
            line?.end,
            segment?.start,
            segment?.end,
        ]) {
            expect(Object.is(value, 0)).toBe(true);
        }
        expect(
            Object.is(parseRawLyric({ lines: [line!] }).lines[0]?.time, 0),
        ).toBe(true);
    });

    it.each([NaN, Infinity, -Infinity, -1, -0.4, '5', null, 10n, {}, [5]])(
        '行的 start 为 %p → 去掉该行',
        start => {
            expect(validated([{ start, original: 'a' }])).toBeUndefined();
        },
    );

    it('毫秒值超出安全整数 → 无效：行的 start 去掉该行，end 视为未知，片段 start 让文本降级', () => {
        const MAX = Number.MAX_SAFE_INTEGER;

        expect(
            validated([
                { start: 0, original: 'a' },
                { start: MAX + 2, original: 'dropped' },
                { start: Number.MAX_VALUE, original: 'dropped' },
                { start: 1, end: MAX + 2, original: 'b' },
                { start: 2, original: [{ start: MAX + 2, text: 'c' }] },
                { start: 3, original: [{ start: 3, end: 1e300, text: 'd' }] },
            ]),
        ).toStrictEqual([
            { start: 0, original: 'a' },
            { start: 1, original: 'b' },
            { start: 2, original: 'c' },
            { start: 3, original: [{ start: 3, text: 'd' }] },
        ]);
    });

    it('正好等于安全整数上限的时间戳合法；解析、定位都照常', () => {
        const MAX = Number.MAX_SAFE_INTEGER;
        const parsed = parseRawLyric({
            lines: [
                { start: 0, original: 'a' },
                { start: MAX, end: MAX, original: 'b' },
            ],
        });

        expect(parsed.lines.map(line => line.text)).toEqual(['a', 'b']);
        expect(parsed.lines.every(line => Number.isFinite(line.time))).toBe(
            true,
        );
        expect(parser.findActiveLine(parsed.lines, 5).index).toBe(0);
        expect(
            parser.findActiveLine(parsed.lines, Number.MAX_VALUE).index,
        ).toBe(1);
    });
});
