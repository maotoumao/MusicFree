import { normalizeRawLyric } from './structured';

/** 只看 lines 的校验结果；放弃 lines 时是 undefined */
function validated(lines: unknown) {
    return normalizeRawLyric({ lines }).lines;
}

/** 单行的校验结果 */
function validatedLine(line: unknown) {
    return validated([line])?.[0];
}

describe('顶层字段', () => {
    it('只留认识的字段，类型不对的去掉', () => {
        expect(
            normalizeRawLyric({
                rawLrc: '[00:01.00]a',
                translation: 42,
                romanization: 'a',
                lrc: 'https://ex/a.lrc',
                extra: true,
            }),
        ).toStrictEqual({ rawLrc: '[00:01.00]a', romanization: 'a' });
    });

    it.each([null, undefined, 'text', 42, []])(
        '来源不是对象（%p）→ 空对象',
        raw => {
            expect(normalizeRawLyric(raw)).toStrictEqual({});
        },
    );
});

describe('整体：放弃 lines', () => {
    it.each([null, 'lines', 42, { 0: { start: 0, original: 'a' } }])(
        '不是数组（%p）',
        lines => {
            expect(validated(lines)).toBeUndefined();
        },
    );

    it('空数组', () => {
        expect(validated([])).toBeUndefined();
    });

    it('超过 3000 行；正好 3000 行不算', () => {
        const line = { start: 0, original: 'a' };
        expect(validated(Array.from({ length: 3001 }, () => line))).toBe(
            undefined,
        );
        expect(
            validated(Array.from({ length: 3000 }, () => line)),
        ).toHaveLength(3000);
    });

    it('逐行处理后没有有效行', () => {
        expect(
            validated([null, { start: -1, original: 'a' }, { start: 0 }]),
        ).toBeUndefined();
    });

    it('放弃之后不留 lines 字段，顶层文本照旧', () => {
        expect(normalizeRawLyric({ rawLrc: 'a', lines: 'bad' })).toStrictEqual({
            rawLrc: 'a',
        });
    });
});

describe('行', () => {
    it.each([null, 'line', 42, [0, 'a']])('不是对象（%p）→ 去掉该行', bad => {
        expect(validated([bad, { start: 5, original: 'ok' }])).toStrictEqual([
            { start: 5, original: 'ok' },
        ]);
    });

    it.each([undefined, '1000', -1, NaN, Infinity])(
        'start 不是非负有限数（%p）→ 去掉该行',
        start => {
            expect(validatedLine({ start, original: 'a' })).toBeUndefined();
        },
    );

    it.each([undefined, '2000', NaN, Infinity, 999])(
        'end 不是有限数或小于 start（%p）→ end 视为未知',
        end => {
            expect(
                validatedLine({ start: 1000, end, original: 'a' }),
            ).toStrictEqual({ start: 1000, original: 'a' });
        },
    );

    it('end 等于 start 合法', () => {
        expect(
            validatedLine({ start: 1000, end: 1000, original: 'a' }),
        ).toStrictEqual({ start: 1000, original: 'a', end: 1000 });
    });

    it.each([undefined, '', '  \n ', 42, [], [{ start: 0, text: ' ' }]])(
        'original 降级后没有可显示的文字（%p）→ 去掉该行',
        original => {
            expect(validatedLine({ start: 0, original })).toBeUndefined();
        },
    );

    it.each([undefined, '', 42, null])(
        'voice 不是非空字符串（%p）→ 视为没有',
        voice => {
            expect(
                validatedLine({ start: 0, original: 'a', voice }),
            ).toStrictEqual({ start: 0, original: 'a' });
        },
    );

    it('voice 是非空字符串时原样保留', () => {
        expect(
            validatedLine({ start: 0, original: 'a', voice: 'v1' }),
        ).toStrictEqual({ start: 0, original: 'a', voice: 'v1' });
    });

    it.each([undefined, false, 1, 'true'])(
        'isBackground 不是 true（%p）→ 视为 false',
        isBackground => {
            expect(
                validatedLine({ start: 0, original: 'a', isBackground }),
            ).toStrictEqual({ start: 0, original: 'a' });
        },
    );

    it('isBackground 为 true 时保留', () => {
        expect(
            validated([
                { start: 0, original: 'a', isBackground: true },
                { start: 1, original: 'b' },
            ]),
        ).toStrictEqual([
            { start: 0, original: 'a', isBackground: true },
            { start: 1, original: 'b' },
        ]);
    });

    it('全部行都是背景行 → 都当作非背景行（否则没有当前行，给用户的 LRC 也是空的）', () => {
        expect(
            validated([
                { start: 0, original: 'a', isBackground: true },
                { start: 1, original: 'b', isBackground: true },
            ]),
        ).toStrictEqual([
            { start: 0, original: 'a' },
            { start: 1, original: 'b' },
        ]);
        // 无效行不算数：剩下的有效行全是背景行，同样处理
        expect(
            validated([
                { start: -1, original: 'dropped' },
                { start: 0, original: 'a', isBackground: true },
            ]),
        ).toStrictEqual([{ start: 0, original: 'a' }]);
    });

    it('不认识的字段不带进结果', () => {
        expect(
            validatedLine({ start: 0, original: 'a', singer: 'x', tags: [1] }),
        ).toStrictEqual({ start: 0, original: 'a' });
    });
});

describe('文本（原文 / 译文 / 音译共用同一套规则）', () => {
    it.each(['translation', 'romanization'] as const)(
        '%s：既不是字符串也不是数组 → 去掉该文本，行还在',
        role => {
            for (const bad of [42, null, { text: 'a' }, true]) {
                expect(
                    validatedLine({ start: 0, original: 'a', [role]: bad }),
                ).toStrictEqual({ start: 0, original: 'a' });
            }
        },
    );

    it.each([
        [
            [
                { start: 0, text: 'a' },
                { start: 1, text: 42 },
            ],
        ],
        [[{ start: 0, text: 'a' }, { start: 1 }]],
        [[{ start: 0, text: 'a' }, null]],
        [[{ start: 0, text: 'a' }, 'b']],
    ])('有片段的 text 不是字符串（%j）→ 去掉该文本', translation => {
        expect(
            validatedLine({ start: 0, original: 'a', translation }),
        ).toStrictEqual({ start: 0, original: 'a' });
    });

    it('超过 300 个片段 → 去掉该文本；正好 300 个不算', () => {
        const segments = (count: number) =>
            Array.from({ length: count }, (_item, i) => ({
                start: i,
                text: 'x',
            }));
        expect(
            validatedLine({
                start: 0,
                original: 'a',
                romanization: segments(301),
            }),
        ).toStrictEqual({ start: 0, original: 'a' });
        expect(
            validatedLine({
                start: 0,
                original: 'a',
                romanization: segments(300),
            })?.romanization,
        ).toHaveLength(300);
    });

    it.each([
        [
            'start 不是数',
            [
                { start: '0', text: 'a' },
                { start: 20, text: 'b' },
            ],
        ],
        [
            'start 为负',
            [
                { start: -1, text: 'a' },
                { start: 20, text: 'b' },
            ],
        ],
        [
            'start 非有限',
            [
                { start: NaN, text: 'a' },
                { start: 20, text: 'b' },
            ],
        ],
        [
            '早于所在行的 start',
            [
                { start: 9, text: 'a' },
                { start: 20, text: 'b' },
            ],
        ],
        [
            '晚于已知的行 end',
            [
                { start: 10, text: 'a' },
                { start: 101, text: 'b' },
            ],
        ],
        [
            '小于前一个片段的 start',
            [
                { start: 30, text: 'a' },
                { start: 20, text: 'b' },
            ],
        ],
    ])('片段时间不合规（%s）→ 降级为拼接后的字符串', (_name, original) => {
        expect(validatedLine({ start: 10, end: 100, original })).toStrictEqual({
            start: 10,
            original: 'ab',
            end: 100,
        });
    });

    it('片段 start 等于行 start / 行 end / 前一个片段的 start 都合规', () => {
        const original = [
            { start: 10, text: 'a' },
            { start: 10, text: 'b' },
            { start: 100, text: 'c' },
        ];
        expect(
            validatedLine({ start: 10, end: 100, original })?.original,
        ).toStrictEqual(original);
    });

    it('行 end 未知时片段不受上界约束', () => {
        const original = [{ start: 999_999, text: 'a' }];
        expect(validatedLine({ start: 10, original })?.original).toStrictEqual(
            original,
        );
    });

    it('最终文字去掉首尾空白后为空 → 去掉该文本', () => {
        expect(
            validatedLine({
                start: 0,
                original: 'a',
                translation: '   ',
                romanization: [
                    { start: 0, text: ' ' },
                    { start: 1, text: '\t' },
                ],
            }),
        ).toStrictEqual({ start: 0, original: 'a' });
    });

    it('字符串文本原样保留，不裁空白', () => {
        expect(validatedLine({ start: 0, original: ' a ' })?.original).toBe(
            ' a ',
        );
    });
});

describe('片段', () => {
    it('text 为空串 → 跳过，也不参与时间校验', () => {
        expect(
            validatedLine({
                start: 10,
                original: [
                    { start: 10, text: 'a' },
                    // 时间不合规，但它本来就不显示
                    { start: 0, text: '' },
                    { start: 20, text: 'b' },
                ],
            })?.original,
        ).toStrictEqual([
            { start: 10, text: 'a' },
            { start: 20, text: 'b' },
        ]);
    });

    it.each([undefined, '30', NaN, Infinity, 19])(
        'end 不是有限数或小于 start（%p）→ end 视为未知',
        end => {
            expect(
                validatedLine({
                    start: 0,
                    original: [{ start: 20, end, text: 'a' }],
                })?.original,
            ).toStrictEqual([{ start: 20, text: 'a' }]);
        },
    );

    it('时长为 0 的片段合法', () => {
        expect(
            validatedLine({
                start: 0,
                original: [{ start: 20, end: 20, text: 'a' }],
            })?.original,
        ).toStrictEqual([{ start: 20, end: 20, text: 'a' }]);
    });
});

describe('数值与顺序', () => {
    it('带小数 → 四舍五入到整数毫秒', () => {
        expect(
            validatedLine({
                start: 10.5,
                end: 99.4,
                original: [{ start: 10.6, end: 20.5, text: 'a' }],
            }),
        ).toStrictEqual({
            start: 11,
            original: [{ start: 11, end: 21, text: 'a' }],
            end: 99,
        });
    });

    it('行没有按 start 排序 → 稳定排序，start 相同的保持原顺序', () => {
        expect(
            validated([
                { start: 300, original: 'c' },
                { start: 100, original: 'a1' },
                { start: 200, original: 'b' },
                { start: 100, original: 'a2' },
            ])?.map(line => line.original),
        ).toEqual(['a1', 'a2', 'b', 'c']);
    });
});

describe('归一结果', () => {
    const raw = {
        rawLrc: '[00:00.10]a',
        translation: '[00:00.10]甲',
        lines: [
            {
                start: 250.4,
                end: 900,
                original: [
                    { start: 250.4, end: 500, text: 'he' },
                    { start: 500, text: 'llo' },
                ],
                translation: '你好',
                // 时间倒退：降级成字符串
                romanization: [
                    { start: 600, text: 'ni' },
                    { start: 300, text: 'hao' },
                ],
                voice: 'v1',
                isBackground: true,
                unknown: 1,
            },
            { start: 100, original: 'first' },
            { start: 'bad', original: 'dropped' },
        ],
    };

    it('对已归一的对象再归一一次，结果不变', () => {
        const once = normalizeRawLyric(raw);
        expect(normalizeRawLyric(once)).toStrictEqual(once);
    });

    it('经 JSON 往返不丢信息（缓存落盘的就是它）', () => {
        const once = normalizeRawLyric(raw);
        expect(JSON.parse(JSON.stringify(once))).toStrictEqual(once);
    });

    it('不改动传入的对象', () => {
        const snapshot = JSON.stringify(raw);
        normalizeRawLyric(raw);
        expect(JSON.stringify(raw)).toBe(snapshot);
    });

    it('lines 有效时不留顶层 rawLrc（正文取自 lines，它用不到）；顶层译文 / 音译留着', () => {
        const once = normalizeRawLyric({ ...raw, romanization: 'top' });

        expect(once).not.toHaveProperty('rawLrc');
        expect(once.translation).toBe('[00:00.10]甲');
        expect(once.romanization).toBe('top');
        expect(once.lines).toHaveLength(2);
    });
});
