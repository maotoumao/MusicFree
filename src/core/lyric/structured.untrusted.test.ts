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

    it.each([
        'start',
        'end',
        'original',
        'translation',
        'voice',
        'isBackground',
    ])('某一行的 %s 抛错 → 整个 lines 无效，走行级路径', key => {
        const raw = {
            rawLrc: '[00:01.00]a',
            lines: [
                { start: 0, original: 'ok' },
                throwingOn(key, { start: 1, original: 'x' }),
            ],
        };

        expect(normalizeRawLyric(raw)).toStrictEqual({
            rawLrc: '[00:01.00]a',
        });
    });

    it.each(['start', 'end', 'text'])('某个片段的 %s 抛错 → 同上', key => {
        const raw = {
            rawLrc: '[00:01.00]a',
            lines: [
                {
                    start: 0,
                    original: [throwingOn(key, { start: 0, text: 'x' })],
                },
            ],
        };

        expect(normalizeRawLyric(raw)).toStrictEqual({ rawLrc: '[00:01.00]a' });
    });

    it.each(['rawLrc', 'translation', 'romanization'])(
        '读顶层 %s 抛错（行级路径也读不了）→ 无词',
        key => {
            const raw = throwingOn(key, {
                rawLrc: '[00:01.00]a',
                lines: [{ start: 0, original: 'x' }],
            });

            expect(normalizeRawLyric(raw)).toStrictEqual({});
            expect(parseRawLyric(raw as RawLyric)).toStrictEqual(NO_LYRIC);
            expect(toCacheableLyric(raw)).toBeNull();
        },
    );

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

    it('谎报长度、越读越长的数组 Proxy：只按最初读到的长度取，不会一直读下去', () => {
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
            rawLrc: '[00:09.00]top',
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

    it('协议允许的最大形状（3000 行 × 3 段文本 × 300 片段）：超字数预算就放弃 lines，超片段预算就降级，不会留下上百万个片段', () => {
        const segments = Array.from({ length: 300 }, (_seg, j) => ({
            start: j,
            text: 'a',
        }));
        const raw = {
            lines: Array.from({ length: 3000 }, () => ({
                start: 0,
                original: segments,
                translation: segments,
                romanization: segments,
            })),
        };

        // 3000 × 3 × 300 字 = 270 万字，超出整首字数预算（30 万）→ 放弃 lines
        expect(normalizeRawLyric(raw)).toStrictEqual({});
        // 只留原文：3000 × 300 = 90 万字仍超预算
        expect(
            validated(
                raw.lines.map(({ start, original }) => ({ start, original })),
            ),
        ).toBeUndefined();
        // 1000 行 × 300 字 = 30 万字，刚好在预算内；片段 30 万个超预算 → 全部降级
        const parsed = parseRawLyric({
            lines: raw.lines
                .slice(0, 1000)
                .map(({ start, original }) => ({ start, original })),
        });
        expect(parsed.lines).toHaveLength(1000);
        expect(parsed.lines.some(line => line.textSegments)).toBe(false);
        expect(parsed.lines[999]?.text).toBe('a'.repeat(300));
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

    it('超大但有限的时间戳合法；解析、定位都照常', () => {
        const raw = {
            lines: [
                { start: 0, original: 'a' },
                { start: Number.MAX_SAFE_INTEGER, original: 'b' },
                {
                    start: Number.MAX_VALUE,
                    end: Number.MAX_VALUE,
                    original: 'c',
                },
            ],
            translation: '[00:00.00]甲\n[99999999999999999999999:00.00]乙',
        };
        const parsed = parseRawLyric(raw);

        expect(parsed.lines.map(line => line.text)).toEqual(['a', 'b', 'c']);
        expect(parsed.lines.every(line => Number.isFinite(line.time))).toBe(
            true,
        );
        expect(parsed.lines.map(line => line.translation)).toEqual([
            '甲',
            undefined,
            undefined,
        ]);
        expect(parser.findActiveLine(parsed.lines, 5).index).toBe(0);
        expect(
            parser.findActiveLine(parsed.lines, Number.MAX_VALUE).index,
        ).toBe(2);
    });
});
