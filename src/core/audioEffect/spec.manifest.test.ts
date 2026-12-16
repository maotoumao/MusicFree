/**
 * spec/manifest：契约 §5.2 每一行——瞎写的 manifest 也要分类正确
 */
import { parseManifest, parseManifestObject } from './spec/manifest';

import type { ParseManifestResult } from './spec/types';

const EQ_NODE = {
    id: 'e',
    type: 'eq',
    bands: [{ filter: 'peaking', freq: 1000, q: 1, gain: 3 }],
};

function preset(
    overrides: Record<string, unknown> = {},
): Record<string, unknown> {
    return {
        id: 'p1',
        name: '预设一',
        kind: 'eq',
        nodes: [EQ_NODE],
        ...overrides,
    };
}

function pack(
    overrides: Record<string, unknown> = {},
): Record<string, unknown> {
    return {
        format: 1,
        id: 'demo.pack',
        name: '演示',
        presets: [preset()],
        ...overrides,
    };
}

function error(result: ParseManifestResult): string | undefined {
    return result.ok === false ? result.error : undefined;
}

function ok(result: ParseManifestResult) {
    if (result.ok === false) {
        throw new Error(`expected ok, got ${result.error}`);
    }
    return result;
}

describe('整包级', () => {
    it('合法包：缺省 chainVersion = 1，选填字段原样保留', () => {
        const r = ok(
            parseManifestObject(
                pack({
                    author: '某人',
                    license: 'CC0',
                    homepage: 'https://example.com/x',
                    description: 'd',
                }),
            ),
        );
        expect(r.manifest).toMatchObject({
            format: 1,
            chainVersion: 1,
            id: 'demo.pack',
            name: '演示',
            author: '某人',
            license: 'CC0',
            homepage: 'https://example.com/x',
        });
        expect(r.manifest.presets[0]).toMatchObject({
            id: 'p1',
            kind: 'eq',
            knobs: [],
        });
        expect(r.dropped).toEqual([]);
    });

    it.each([
        ['不是 JSON', '{not json'],
        ['JSON 但不是对象', '[1,2,3]'],
        ['null', 'null'],
    ])('%s → invalid', (_l, text) => {
        expect(error(parseManifest(text))).toBe('invalid');
    });

    it('UTF-8 BOM 开头照常解析', () => {
        expect(parseManifest(`﻿${JSON.stringify(pack())}`).ok).toBe(true);
    });

    it('文本超过 256 KB → tooLarge', () => {
        expect(error(parseManifest(' '.repeat(256 * 1024 + 1)))).toBe(
            'tooLarge',
        );
    });

    it.each([
        ['缺 format', { format: undefined }],
        ['format 是字符串', { format: '1' }],
        ['format 负数', { format: -1 }],
        ['format 小数', { format: 1.5 }],
        ['format 为 0', { format: 0 }],
        ['format 巨大非安全整数', { format: 1e300 }],
        ['format NaN', { format: NaN }],
        ['chainVersion 是字符串', { chainVersion: '1' }],
        ['chainVersion 负数', { chainVersion: -2 }],
        ['chainVersion 小数', { chainVersion: 1.1 }],
        ['chainVersion Infinity', { chainVersion: Infinity }],
        ['缺 id', { id: undefined }],
        ['id 含非法字符', { id: '../evil' }],
        ['id 中文', { id: '音效' }],
        ['id 超长', { id: 'a'.repeat(129) }],
        ['缺 name', { name: undefined }],
        ['name 空白', { name: '   ' }],
        ['name 不是字符串', { name: 42 }],
        ['presets 不是数组', { presets: {} }],
        ['presets 为空', { presets: [] }],
        [
            'presets 超过 32 个',
            {
                presets: Array.from({ length: 33 }, (_, i) =>
                    preset({ id: `p${i}` }),
                ),
            },
        ],
    ])('%s → invalid', (_l, overrides) => {
        expect(error(parseManifestObject(pack(overrides)))).toBe('invalid');
    });

    it('format 大于支持版本 → maybeNeedsUpdate（其余字段再离谱也不必看）', () => {
        expect(error(parseManifestObject({ format: 2 }))).toBe(
            'maybeNeedsUpdate',
        );
        expect(
            error(parseManifestObject(pack({ format: 999, presets: 'x' }))),
        ).toBe('maybeNeedsUpdate');
    });

    it('format 是巨大值但不是安全整数 → invalid 而不是 maybeNeedsUpdate', () => {
        expect(
            error(parseManifestObject(pack({ format: Number.MAX_VALUE }))),
        ).toBe('invalid');
    });

    it('恰好 32 个预设可以', () => {
        const presets = Array.from({ length: 32 }, (_, i) =>
            preset({ id: `p${i}` }),
        );
        expect(
            ok(parseManifestObject(pack({ presets }))).manifest.presets,
        ).toHaveLength(32);
    });

    it('超长文本截断；homepage 只认 http(s)；选填字段类型错就当没写', () => {
        const r = ok(
            parseManifestObject(
                pack({
                    name: '名'.repeat(500),
                    author: 'a'.repeat(5000),
                    description: 'd'.repeat(5000),
                    license: 42,
                    // eslint-disable-next-line no-script-url -- 校验应拒绝的输入
                    homepage: 'javascript:alert(1)',
                }),
            ),
        );
        expect(r.manifest.name).toHaveLength(64);
        expect(r.manifest.author).toHaveLength(256);
        expect(r.manifest.description).toHaveLength(1000);
        expect(r.manifest.license).toBeUndefined();
        expect(r.manifest.homepage).toBeUndefined();
    });

    it('截断不劈开代理对', () => {
        const r = ok(
            parseManifestObject(pack({ name: `${'a'.repeat(63)}😀` })),
        );
        expect(r.manifest.name).toBe('a'.repeat(63));
    });

    it('getter 抛错 → invalid，不冒泡', () => {
        const evil = pack();
        Object.defineProperty(evil, 'presets', {
            get() {
                throw new Error('boom');
            },
        });
        expect(error(parseManifestObject(evil))).toBe('invalid');
    });

    it('深度嵌套的 JSON 不崩', () => {
        const deep = `${'['.repeat(100000)}${']'.repeat(100000)}`;
        expect(error(parseManifest(deep))).toBe('invalid');
    });
});

describe('预设级', () => {
    function dropReasons(
        presets: unknown[],
        extra: Record<string, unknown> = {},
    ) {
        const r = parseManifestObject(
            pack({ presets: [preset({ id: 'good' }), ...presets], ...extra }),
        );
        return ok(r).dropped.map(d => d.reason);
    }

    it('未知节点类型：chainVersion ≤ 1 → invalid；> 1 → maybeNeedsUpdate', () => {
        const unknown = preset({
            id: 'x',
            nodes: [EQ_NODE, { id: 'n', type: 'hyperReverb' }],
        });
        expect(dropReasons([unknown])).toEqual(['invalid']);
        expect(dropReasons([unknown], { chainVersion: 1 })).toEqual([
            'invalid',
        ]);
        expect(dropReasons([unknown], { chainVersion: 2 })).toEqual([
            'maybeNeedsUpdate',
        ]);
    });

    it('整个预设丢弃，而不是只丢未知节点', () => {
        const r = ok(
            parseManifestObject(
                pack({
                    chainVersion: 2,
                    presets: [
                        preset({ id: 'good' }),
                        preset({
                            id: 'x',
                            nodes: [EQ_NODE, { id: 'n', type: 'future' }],
                        }),
                    ],
                }),
            ),
        );
        expect(r.manifest.presets.map(p => p.id)).toEqual(['good']);
        expect(r.dropped).toEqual([
            { index: 1, id: 'x', name: '预设一', reason: 'maybeNeedsUpdate' },
        ]);
    });

    it('声称 chainVersion 99 但节点都认识 → 照常导入', () => {
        expect(
            ok(parseManifestObject(pack({ chainVersion: 99 }))).dropped,
        ).toEqual([]);
    });

    it.each([
        [
            '参数类型错',
            preset({ id: 'x', nodes: [{ id: 'g', type: 'gain', db: '3' }] }),
        ],
        [
            '参数 NaN',
            preset({ id: 'x', nodes: [{ id: 'g', type: 'gain', db: NaN }] }),
        ],
        [
            'eq.bands 为空',
            preset({ id: 'x', nodes: [{ id: 'e', type: 'eq', bands: [] }] }),
        ],
        [
            'eq.bands 超限',
            preset({
                id: 'x',
                nodes: [
                    {
                        id: 'e',
                        type: 'eq',
                        bands: Array(21).fill(EQ_NODE.bands[0]),
                    },
                ],
            }),
        ],
        ['nodes 为空', preset({ id: 'x', nodes: [] })],
        [
            'nodes 超过 7 个',
            preset({
                id: 'x',
                nodes: Array.from({ length: 8 }, (_, i) => ({
                    id: `g${i}`,
                    type: 'gain',
                })),
            }),
        ],
        ['节点 id 重复', preset({ id: 'x', nodes: [EQ_NODE, EQ_NODE] })],
        ['kind 非法', preset({ id: 'x', kind: 'reverb' })],
        ['预设 id 重复', preset({ id: 'good' })],
        ['预设 id 非法', preset({ id: 'a/b' })],
        ['预设缺 name', preset({ id: 'x', name: undefined })],
        ['预设不是对象', 'preset'],
        [
            'knob 指向不存在的节点',
            preset({
                id: 'x',
                knobs: [
                    {
                        id: 'k',
                        label: 'K',
                        default: 0.5,
                        targets: [
                            { node: 'nope', param: 'db', from: 0, to: 1 },
                        ],
                    },
                ],
            }),
        ],
        [
            'knob 指向不存在的参数',
            preset({
                id: 'x',
                knobs: [
                    {
                        id: 'k',
                        label: 'K',
                        default: 0.5,
                        targets: [
                            {
                                node: 'e',
                                param: 'bands.5.gain',
                                from: 0,
                                to: 1,
                            },
                        ],
                    },
                ],
            }),
        ],
        [
            'knob target from 是 NaN',
            preset({
                id: 'x',
                knobs: [
                    {
                        id: 'k',
                        label: 'K',
                        targets: [
                            {
                                node: 'e',
                                param: 'bands.0.gain',
                                from: NaN,
                                to: 1,
                            },
                        ],
                    },
                ],
            }),
        ],
        [
            'knob 超过 2 个',
            preset({
                id: 'x',
                knobs: ['a', 'b', 'c'].map(id => ({
                    id,
                    label: id,
                    targets: [
                        { node: 'e', param: 'bands.0.gain', from: 0, to: 1 },
                    ],
                })),
            }),
        ],
        [
            'knob targets 超过 8 个',
            preset({
                id: 'x',
                knobs: [
                    {
                        id: 'k',
                        label: 'K',
                        targets: Array(9).fill({
                            node: 'e',
                            param: 'bands.0.gain',
                            from: 0,
                            to: 1,
                        }),
                    },
                ],
            }),
        ],
        [
            'knob targets 为空',
            preset({ id: 'x', knobs: [{ id: 'k', label: 'K', targets: [] }] }),
        ],
        [
            'knob id 重复',
            preset({
                id: 'x',
                knobs: ['k', 'k'].map(id => ({
                    id,
                    label: id,
                    targets: [
                        { node: 'e', param: 'bands.0.gain', from: 0, to: 1 },
                    ],
                })),
            }),
        ],
        [
            'knob default 类型错',
            preset({
                id: 'x',
                knobs: [
                    {
                        id: 'k',
                        label: 'K',
                        default: '0.5',
                        targets: [
                            {
                                node: 'e',
                                param: 'bands.0.gain',
                                from: 0,
                                to: 1,
                            },
                        ],
                    },
                ],
            }),
        ],
    ])('%s → invalid', (_l, bad) => {
        expect(dropReasons([bad])).toEqual(['invalid']);
    });

    it.each([
        ['路径穿越', '../secret.wav'],
        ['中间穿越', 'ir/../../x.wav'],
        ['绝对路径', '/data/x.wav'],
        ['scheme', 'file:///data/x.wav'],
        ['反斜杠', 'ir\\x.wav'],
        ['不是 wav', 'ir/x.mp3'],
        ['空段', 'ir//x.wav'],
    ])('convolver ir %s → missingIr', (_l, ir) => {
        const bad = preset({
            id: 'x',
            kind: 'effect',
            nodes: [{ id: 'c', type: 'convolver', ir }],
        });
        expect(dropReasons([bad])).toEqual(['missingIr']);
    });

    it('knob：from / to 越界夹紧，default 夹到 0..1、缺省 0.5', () => {
        const r = ok(
            parseManifestObject(
                pack({
                    presets: [
                        preset({
                            knobs: [
                                {
                                    id: 'k',
                                    label: '强度',
                                    default: 7,
                                    targets: [
                                        {
                                            node: 'e',
                                            param: 'bands.0.gain',
                                            from: -100,
                                            to: 100,
                                        },
                                    ],
                                },
                                {
                                    id: 'j',
                                    label: '另一个',
                                    targets: [
                                        {
                                            node: 'e',
                                            param: 'bands.0.q',
                                            from: 1,
                                            to: 2,
                                        },
                                    ],
                                },
                            ],
                        }),
                    ],
                }),
            ),
        );
        expect(r.manifest.presets[0]!.knobs).toEqual([
            {
                id: 'k',
                label: '强度',
                default: 1,
                targets: [
                    { node: 'e', param: 'bands.0.gain', from: -24, to: 12 },
                ],
            },
            {
                id: 'j',
                label: '另一个',
                default: 0.5,
                targets: [{ node: 'e', param: 'bands.0.q', from: 1, to: 2 }],
            },
        ]);
    });

    it('所有预设都被丢弃：取多数原因；平局按 invalid', () => {
        const unknown = (id: string) =>
            preset({ id, nodes: [{ id: 'n', type: 'future' }] });
        const broken = (id: string) =>
            preset({ id, nodes: [{ id: 'g', type: 'gain', db: 'x' }] });
        const ir = (id: string) =>
            preset({
                id,
                kind: 'effect',
                nodes: [{ id: 'c', type: 'convolver', ir: '/abs.wav' }],
            });
        const run = (presets: unknown[]) =>
            error(parseManifestObject(pack({ chainVersion: 2, presets })));
        expect(run([unknown('a'), unknown('b'), broken('c')])).toBe(
            'maybeNeedsUpdate',
        );
        expect(run([unknown('a'), broken('b')])).toBe('invalid');
        expect(run([ir('a'), ir('b'), unknown('c')])).toBe('missingIr');
        expect(run([ir('a'), unknown('b')])).toBe('invalid');
    });

    it('被丢弃的预设尽量带上 id / name 给用户看', () => {
        const r = ok(
            parseManifestObject(
                pack({
                    presets: [
                        preset({ id: 'good' }),
                        { id: 42, name: '坏的', kind: 'x' },
                    ],
                }),
            ),
        );
        expect(r.dropped).toEqual([
            { index: 1, name: '坏的', reason: 'invalid' },
        ]);
    });
});
