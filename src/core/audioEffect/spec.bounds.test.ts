/**
 * 审查轮补的边界：有界 JSON（UTF-8 字节 / 深度 / BOM）、保留 id、convolver 上限、builtin 旋钮目标核对、
 * 旋钮范围溢出、peakGainDb / maxGainDb 解析与计入增益余量、APO 长行不回溯、持久化读回的原型污染与坏索引
 */
import { readEffectState, readInstalledPacks } from './persisted';
import { parseApo } from './spec/apo';
import { builtinPeakGainDb, parseBuiltinList } from './spec/builtins';
import { sanitizeChain } from './spec/chain';
import { composeChain } from './spec/compose';
import { parseBoundedJson } from './spec/json';
import { MAX_CHAIN_NODES, MAX_PRESET_NODES } from './spec/limits';
import { parseManifest, parseManifestObject } from './spec/manifest';
import { builtinSupport } from './testFixtures';

import type { EffectNode, EffectPreset } from './spec/types';

const conv = (id: string, ir = 'ir/a.wav') => ({ id, type: 'convolver', ir });
const gain = (id: string) => ({ id, type: 'gain', db: -1 });

function pack(presets: unknown[], extra: Record<string, unknown> = {}) {
    return { format: 1, id: 'p', name: 'P', presets, ...extra };
}
function preset(nodes: unknown[], extra: Record<string, unknown> = {}) {
    return { id: 'a', name: 'A', kind: 'effect', nodes, ...extra };
}

describe('parseBoundedJson', () => {
    it('按 UTF-8 字节计：中文 3 字节一个', () => {
        const text = JSON.stringify('中'.repeat(10)); // 30 字节 + 2 个引号
        expect(parseBoundedJson(text, 32, 8).ok).toBe(true);
        expect(parseBoundedJson(text, 31, 8)).toEqual({
            ok: false,
            error: 'tooLarge',
        });
    });

    it('BOM 计入字节（3 字节）；成对代理项 4 字节，孤立代理项 3 字节', () => {
        expect(parseBoundedJson('\ufeff1', 4, 4).ok).toBe(true);
        expect(parseBoundedJson('\ufeff1', 3, 4)).toEqual({
            ok: false,
            error: 'tooLarge',
        });
        const pair = JSON.stringify('😀'); // 4 + 2
        expect(parseBoundedJson(pair, 6, 4).ok).toBe(true);
        expect(parseBoundedJson(pair, 5, 4).ok).toBe(false);
        const lone = `"${'\udc00'.repeat(10)}"`; // 10 × 3 + 2
        expect(parseBoundedJson(lone, 32, 4).ok).toBe(true);
        expect(parseBoundedJson(lone, 31, 4)).toEqual({
            ok: false,
            error: 'tooLarge',
        });
    });

    it('嵌套超过深度上限 → invalid；字符串里的括号不算', () => {
        expect(parseBoundedJson('[[[1]]]', 100, 3).ok).toBe(true);
        expect(parseBoundedJson('[[[[1]]]]', 100, 3)).toEqual({
            ok: false,
            error: 'invalid',
        });
        expect(parseBoundedJson('["[[[[\\"[["]', 100, 1).ok).toBe(true);
        const deep = '['.repeat(100000) + ']'.repeat(100000);
        expect(parseBoundedJson(deep, 1e6, 32).ok).toBe(false);
    });

    it('开头的 BOM 去掉；坏 JSON → invalid', () => {
        expect(parseBoundedJson('﻿{"a":1}', 100, 4)).toEqual({
            ok: true,
            value: { a: 1 },
        });
        expect(parseBoundedJson('{', 100, 4)).toEqual({
            ok: false,
            error: 'invalid',
        });
    });

    it('manifest 文本按 UTF-8 字节卡 256 KB', () => {
        const name = '中'.repeat(90 * 1024); // 码元 < 256 K，字节 > 256 KB
        const text = JSON.stringify(pack([preset([gain('g')])], { name }));
        expect(text.length).toBeLessThan(256 * 1024);
        expect(parseManifest(text)).toMatchObject({
            ok: false,
            error: 'tooLarge',
        });
    });
});

describe('保留 id 与上限', () => {
    it('包 id builtin 保留 → invalid', () => {
        expect(
            parseManifestObject(pack([preset([gain('g')])], { id: 'builtin' })),
        ).toMatchObject({ ok: false, error: 'invalid' });
    });

    it('包内节点 id 以 _ 开头（槽位保留前缀）→ 该预设 invalid', () => {
        const r = parseManifestObject(
            pack([preset([gain('_eq0')]), preset([gain('ok')], { id: 'b' })]),
        );
        expect(r.ok === true && r.dropped).toEqual([
            { index: 0, id: 'a', name: 'A', reason: 'invalid' },
        ]);
    });

    it('一个预设最多 2 个 convolver', () => {
        expect(
            parseManifestObject(pack([preset([conv('a'), conv('b')])])).ok,
        ).toBe(true);
        expect(
            parseManifestObject(
                pack([preset([conv('a'), conv('b'), conv('c')])]),
            ),
        ).toMatchObject({ ok: false, error: 'invalid' });
    });

    it('整链：组链时多出的 convolver 丢掉；校验时第 3 个起按 overLimit 丢', () => {
        const p = (id: string, kind: 'eq' | 'effect'): EffectPreset => ({
            id,
            name: id,
            kind,
            nodes: [
                conv('a', `/x/${id}a.wav`),
                conv('b', `/x/${id}b.wav`),
            ] as EffectNode[],
            knobs: [],
        });
        const presets = new Map([
            ['e', p('e', 'eq')],
            ['f', p('f', 'effect')],
        ]);
        const chain = composeChain(
            {
                enabled: true,
                eq: { gains: Array(10).fill(0), presetId: 'e' },
                effect: { presetId: 'f', knobs: {} },
            },
            id => presets.get(id),
        );
        expect(chain.nodes.filter(n => n.type === 'convolver')).toHaveLength(2);
        const checked = sanitizeChain({
            version: 1,
            nodes: [conv('a'), conv('b'), conv('c')],
        });
        expect(checked.chain.nodes).toHaveLength(2);
        expect(checked.dropped).toEqual([
            expect.objectContaining({ index: 2, reason: 'overLimit' }),
        ]);
    });

    it('整链不超过 16：1 + 7 + 7 + 1', () => {
        expect(1 + MAX_PRESET_NODES * 2 + 1).toBeLessThanOrEqual(
            MAX_CHAIN_NODES,
        );
    });
});

describe('builtin 旋钮与引擎清单', () => {
    const support = builtinSupport({ concert: ['space'] });
    const builtinPreset = (knobs: unknown[], nodeKnobs?: unknown) =>
        preset([{ id: 'concert', type: 'builtin', knobs: nodeKnobs }], {
            knobs,
        });

    it('knob 目标必须是引擎清单里的旋钮', () => {
        const target = (param: string) => [
            {
                id: 'k',
                label: 'K',
                targets: [{ node: 'concert', param, from: 0, to: 1 }],
            },
        ];
        const ok = parseManifestObject(
            pack([builtinPreset(target('space'))]),
            support,
        );
        expect(ok.ok).toBe(true);
        const bad = parseManifestObject(
            pack([builtinPreset(target('volume'))]),
            support,
        );
        expect(bad).toMatchObject({ ok: false, error: 'invalid' });
    });

    it('节点里不认识的旋钮名按未知类型处理；认识的值夹进范围', () => {
        expect(
            parseManifestObject(
                pack([builtinPreset([], { volume: 0.5 })]),
                support,
            ),
        ).toMatchObject({ ok: false, error: 'invalid' });
        const r = parseManifestObject(
            pack([builtinPreset([], { space: 7 })]),
            support,
        );
        expect(r.ok === true && r.manifest.presets[0]!.nodes[0]).toMatchObject({
            knobs: { space: 1 },
        });
    });

    it('清单：max - min 溢出的旋钮跳过；_ 开头的 id 跳过；maxGainDb 读出（负数按 0）', () => {
        const list = parseBuiltinList(
            JSON.stringify({
                chainVersion: 1,
                builtins: [
                    {
                        id: 'a',
                        nameKey: 'a',
                        maxGainDb: 4.5,
                        knobs: [
                            {
                                id: 'huge',
                                labelKey: 'huge',
                                min: -1.7e308,
                                max: 1.7e308,
                                default: 0,
                                step: 0,
                            },
                        ],
                    },
                    { id: '_eq0', nameKey: 'x', knobs: [] },
                    { id: 'b', nameKey: 'b', maxGainDb: -3, knobs: [] },
                ],
            }),
        );
        expect(list!.effects.map(e => [e.id, e.maxGainDb, e.knobs])).toEqual([
            ['a', 4.5, []],
            ['b', 0, []],
        ]);
    });
});

describe('peakGainDb（满幅输入下的峰值增益）', () => {
    const parse = (extra: Record<string, unknown>) =>
        parseBuiltinList(
            JSON.stringify([{ id: 'a', nameKey: 'a', knobs: [], ...extra }]),
        )!.effects[0]!;

    it('读出有限数，负数按 0，不是有限数当没给', () => {
        expect(parse({ peakGainDb: 1.5 }).peakGainDb).toBe(1.5);
        expect(parse({ peakGainDb: -2 }).peakGainDb).toBe(0);
        expect(parse({ peakGainDb: 'x' }).peakGainDb).toBeUndefined();
        expect(parse({ peakGainDb: 1e999 }).peakGainDb).toBeUndefined();
    });

    it('余量取值：有 peakGainDb 用它，缺失回退 maxGainDb，再缺按 0', () => {
        expect(builtinPeakGainDb(parse({ maxGainDb: 6, peakGainDb: 2 }))).toBe(
            2,
        );
        expect(builtinPeakGainDb(parse({ maxGainDb: 6, peakGainDb: -1 }))).toBe(
            0,
        );
        expect(builtinPeakGainDb(parse({ maxGainDb: 6 }))).toBe(6);
        expect(builtinPeakGainDb(parse({}))).toBe(0);
    });
});

describe('增益余量计入内置音效', () => {
    it('非旁路的 builtin 节点按峰值增益加进余量；查不到按 0', () => {
        const fx: EffectPreset = {
            id: 'f',
            name: 'f',
            kind: 'effect',
            nodes: [
                { id: 'bassBoost', type: 'builtin', bypass: false, knobs: {} },
                { id: 'other', type: 'builtin', bypass: true, knobs: {} },
            ],
            knobs: [],
        };
        const gains = Array(10).fill(0);
        gains[5] = 3;
        const headroom = (lookup?: (id: string) => number) =>
            composeChain(
                {
                    enabled: true,
                    eq: { gains },
                    effect: { presetId: 'f', knobs: {} },
                },
                id => (id === 'f' ? fx : undefined),
                lookup,
            ).nodes[0];
        expect(headroom()).toMatchObject({ id: '_headroom', db: -3 });
        const lookup = (id: string) =>
            (({ bassBoost: 6, other: 9 } as Record<string, number>)[id] ?? 0);
        expect(headroom(lookup)).toMatchObject({ id: '_headroom', db: -9 });
    });
});

describe('APO 解析不回溯', () => {
    const VALID = 'Filter 2: ON PK Fc 1000 Hz Gain 3 dB Q 1';
    // 每个样本都在 256 KB 以内，确保真的进了正则；后面跟一条合法滤波器，断言照常解析出来
    it.each([
        [
            'Fc 后的长数字串',
            `Filter 1: ON PK Fc ${'1'.repeat(200000)}x Gain 1 Q 1`,
        ],
        ['Preamp 后的长数字串', `Preamp: ${'9'.repeat(200000)}.`],
        ['重复的 Filter 关键字', 'Filter'.repeat(40000)],
        ['长小数', `Filter 1: ON PK Fc 1.${'0'.repeat(200000)}e Gain 1 Q 1`],
    ])('%s：线性时间内处理完，合法行照常解析', (_l, line) => {
        const text = `${line}\n${VALID}`;
        expect(text.length).toBeLessThan(256 * 1024);
        const started = Date.now();
        const r = parseApo(text, { id: 'a', name: 'a' });
        expect(Date.now() - started).toBeLessThan(1000);
        expect(r.ok).toBe(true);
        const eq =
            r.ok === true
                ? r.manifest.presets[0]!.nodes.find(n => n.type === 'eq')
                : undefined;
        expect(eq).toMatchObject({
            bands: expect.arrayContaining([
                expect.objectContaining({ freq: 1000, gain: 3, q: 1 }),
            ]),
        });
    });
});

describe('持久化读回', () => {
    it('旋钮值的键名为 __proto__ 不改原型', () => {
        const state = readEffectState(
            JSON.parse(
                '{"knobs":{"__proto__":{"x":0.5},"p":{"__proto__":0.3,"k":2}}}',
            ),
        );
        expect(Object.getPrototypeOf(state.knobs)).toBe(Object.prototype);
        expect(
            Object.prototype.hasOwnProperty.call(state.knobs, '__proto__'),
        ).toBe(true);
        expect(state.knobs.p).toEqual(JSON.parse('{"__proto__":0.3,"k":1}'));
        expect(({} as Record<string, unknown>).x).toBeUndefined();
    });

    it('包索引有任何一项坏了 → undefined（由调用方重建）', () => {
        expect(readInstalledPacks([null])).toBeUndefined();
        expect(readInstalledPacks([])).toEqual([]);
        expect(readInstalledPacks('x')).toBeUndefined();
    });
});
