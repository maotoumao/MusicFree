/**
 * 内置音效（契约 §11）：引擎清单校验、builtin 节点校验与参数寻址、包内引用 builtin
 */
import {
    builtinEffectPreset,
    engineSupportOf,
    isBuiltinEffectId,
    parseBuiltinList,
} from './spec/builtins';
import {
    clampParamValue,
    isValidParamPath,
    sanitizeChain,
    sanitizeNode,
    setNodeParam,
} from './spec/chain';
import { parseManifestObject } from './spec/manifest';
import {
    BUILTIN_LIST_JSON,
    builtinSupport,
    PACK_WITH_BUILTIN,
} from './testFixtures';

import type { BuiltinFx, EngineSupport } from './spec/types';

describe('parseBuiltinList', () => {
    it('引擎清单原样读出', () => {
        const list = parseBuiltinList(BUILTIN_LIST_JSON)!;
        expect(list.chainVersion).toBe(1);
        expect(list.effects.map(e => e.id)).toEqual([
            'bassBoost',
            'concert',
            'surround',
        ]);
        expect(list.effects[2]).toEqual({
            id: 'surround',
            nameKey: 'surround',
            maxGainDb: 2,
            peakGainDb: 1,
            knobs: [
                {
                    id: 'width',
                    labelKey: 'width',
                    min: 0,
                    max: 1,
                    default: 0.5,
                    step: 0.01,
                },
                {
                    id: 'space',
                    labelKey: 'space',
                    min: 0,
                    max: 1,
                    default: 0.4,
                    step: 0.01,
                },
            ],
        });
    });

    it.each([
        ['不是 JSON', '{'],
        ['不是数组', '"x"'],
        ['builtins 不是数组', '{"chainVersion":1,"builtins":{}}'],
        ['空串', ''],
        ['超长', `[${' '.repeat(64 * 1024)}]`],
    ])('%s → undefined（能力未知，不当成空清单）', (_l, json) => {
        expect(parseBuiltinList(json)).toBeUndefined();
    });

    it('坏项跳过、好项保留；重复 id 只留第一个', () => {
        const json = JSON.stringify([
            null,
            { id: 'bad id', nameKey: 'x' },
            { id: 'ok', nameKey: '' },
            { id: 'ok', nameKey: 'ok' },
            { id: 'ok', nameKey: 'dup' },
            { id: 'noKnobs', nameKey: 'noKnobs', knobs: 'x' },
        ]);
        expect(parseBuiltinList(json)!).toEqual({
            effects: [
                { id: 'ok', nameKey: 'ok', knobs: [] },
                { id: 'noKnobs', nameKey: 'noKnobs', knobs: [] },
            ],
        });
    });

    it('chainVersion 不合法当没报；engineSupportOf 取较小者并报不一致', () => {
        expect(
            parseBuiltinList('{"chainVersion":0,"builtins":[]}')!.chainVersion,
        ).toBeUndefined();
        expect(
            parseBuiltinList('{"chainVersion":1.5,"builtins":[]}')!
                .chainVersion,
        ).toBeUndefined();
        const same = engineSupportOf(parseBuiltinList(BUILTIN_LIST_JSON)!);
        expect(same.mismatch).toBe(false);
        expect(same.support.chainVersion).toBe(1);
        expect([...same.support.builtins!.keys()]).toEqual([
            'bassBoost',
            'concert',
            'surround',
        ]);
        const newer = engineSupportOf({ chainVersion: 3, effects: [] });
        expect(newer).toMatchObject({
            mismatch: true,
            support: { chainVersion: 1 },
        });
        expect(engineSupportOf({ effects: [] }).mismatch).toBe(false);
    });

    it('旋钮：坏的跳过、最多 2 个、默认值夹进范围、step 不合法当连续、缺 labelKey 用 id', () => {
        const json = JSON.stringify([
            {
                id: 'fx',
                nameKey: 'fx',
                knobs: [
                    { id: 'a', min: 0, max: 10, default: 99, step: -1 },
                    { id: 'b', labelKey: 'bee', min: 1, max: 1, default: 1 },
                    {
                        id: 'c',
                        labelKey: 'cee',
                        min: 0,
                        max: 1,
                        default: 0.2,
                        step: 0.1,
                    },
                ],
            },
            {
                id: 'many',
                nameKey: 'many',
                knobs: [1, 2, 3].map(i => ({
                    id: `k${i}`,
                    min: 0,
                    max: 1,
                    default: 0,
                })),
            },
        ]);
        const [fx, many] = parseBuiltinList(json)!.effects;
        // 只看前 2 项：b（min = max）无效被跳过，第 3 项 c 不再看
        expect(fx!.knobs).toEqual([
            { id: 'a', labelKey: 'a', min: 0, max: 10, default: 10, step: 0 },
        ]);
        expect(many!.knobs.map(k => k.id)).toEqual(['k1', 'k2']);
    });
});

describe('builtinEffectPreset', () => {
    const [, concert] = parseBuiltinList(BUILTIN_LIST_JSON)!.effects;

    it('一个 builtin 节点 + 引擎旋钮 → 0..1 旋钮（from / to = min / max）', () => {
        const preset = builtinEffectPreset(concert!);
        expect(preset).toEqual({
            id: 'builtin/fx.concert',
            name: 'concert',
            kind: 'effect',
            nodes: [
                {
                    id: 'concert',
                    type: 'builtin',
                    bypass: false,
                    knobs: { space: 0.5 },
                },
            ],
            knobs: [
                {
                    id: 'space',
                    label: 'space',
                    default: 0.5,
                    targets: [
                        { node: 'concert', param: 'space', from: 0, to: 1 },
                    ],
                },
            ],
        });
        expect(isBuiltinEffectId(preset.id)).toBe(true);
        expect(isBuiltinEffectId('builtin/pop')).toBe(false);
    });

    it('名为 __proto__ 的旋钮不会改到原型', () => {
        const [effect] = parseBuiltinList(
            '[{"id":"x","nameKey":"x","knobs":[{"id":"__proto__","min":0,"max":1,"default":1}]}]',
        )!.effects;
        const node = builtinEffectPreset(effect!).nodes[0] as BuiltinFx;
        expect(Object.getPrototypeOf(node.knobs)).toBe(Object.prototype);
        expect(Object.keys(node.knobs)).toEqual(['__proto__']);
    });
});

describe('builtin 节点校验', () => {
    const base = { id: 'concert', type: 'builtin' };

    it('knobs 可省略；bypass 缺省 false', () => {
        expect(sanitizeNode(base)).toEqual({
            ok: true,
            node: { id: 'concert', type: 'builtin', bypass: false, knobs: {} },
        });
        expect(
            sanitizeNode({
                ...base,
                bypass: true,
                knobs: { space: 0.3, width: 2 },
            }),
        ).toEqual({
            ok: true,
            node: {
                id: 'concert',
                type: 'builtin',
                bypass: true,
                knobs: { space: 0.3, width: 2 },
            },
        });
    });

    it.each([
        ['knobs 不是对象', { knobs: [1] }],
        ['knobs 是 null', { knobs: null }],
        ['值不是数', { knobs: { space: '1' } }],
        ['值是 NaN（JSON 里写不出，只会来自对象）', { knobs: { space: NaN } }],
        ['旋钮名非法', { knobs: { 'a b': 1 } }],
        ['旋钮名为空', { knobs: { '': 1 } }],
        [
            '旋钮太多',
            {
                knobs: Object.fromEntries(
                    Array.from({ length: 17 }, (_, i) => [`k${i}`, 0]),
                ),
            },
        ],
    ])('%s → invalid', (_l, extra) => {
        expect(sanitizeNode({ ...base, ...extra })).toEqual({
            ok: false,
            reason: 'invalid',
        });
    });

    it('id 为空 / 过长 → invalid；knobs 的 getter 抛错 → invalid', () => {
        expect(sanitizeNode({ ...base, id: '' })).toEqual({
            ok: false,
            reason: 'invalid',
        });
        expect(sanitizeNode({ ...base, id: 'x'.repeat(65) })).toEqual({
            ok: false,
            reason: 'invalid',
        });
        const evil = { ...base };
        Object.defineProperty(evil, 'knobs', {
            enumerable: true,
            get() {
                throw new Error('boom');
            },
        });
        expect(sanitizeNode(evil)).toEqual({ ok: false, reason: 'invalid' });
    });

    it('整链里与别的节点同 id → duplicateId', () => {
        const r = sanitizeChain({
            version: 1,
            nodes: [{ id: 'concert', type: 'gain', db: 0 }, base],
        });
        expect(r.dropped).toEqual([{ index: 1, reason: 'duplicateId' }]);
    });

    it('参数寻址 = 旋钮名；值原样交给引擎夹紧；setNodeParam 不可变', () => {
        const node = (
            sanitizeNode({ ...base, knobs: { space: 0.3 } }) as {
                node: BuiltinFx;
            }
        ).node;
        expect(isValidParamPath(node, 'space')).toBe(true);
        expect(isValidParamPath(node, 'width')).toBe(true);
        expect(isValidParamPath(node, '')).toBe(false);
        expect(clampParamValue(node, 'space', 7)).toBe(7);
        expect(clampParamValue(node, 'space', Infinity)).toBeUndefined();
        const next = setNodeParam(node, 'space', 0.9) as BuiltinFx;
        expect(next.knobs).toEqual({ space: 0.9 });
        expect(node.knobs).toEqual({ space: 0.3 });
        expect(setNodeParam(node, 'bad name', 1)).toBe(node);
    });
});

describe('音效包里引用 builtin', () => {
    const SUPPORT = builtinSupport({ concert: ['space'], hall: ['space'] });
    const pack = (
        presets: unknown[],
        extra: Record<string, unknown> = {},
        support: EngineSupport | undefined = SUPPORT,
    ) =>
        parseManifestObject(
            JSON.parse(
                JSON.stringify({
                    format: 1,
                    id: 'p',
                    name: 'P',
                    presets,
                    ...extra,
                }),
            ),
            support,
        );
    const withBuiltin = (id: string, builtinId: string) => ({
        ...PACK_WITH_BUILTIN,
        id,
        nodes: [{ id: builtinId, type: 'builtin' }],
        knobs: [],
    });

    it('未知内置音效 id：包声明的 chainVersion 不高于引擎 → invalid，高于 → maybeNeedsUpdate', () => {
        const r = pack([withBuiltin('a', 'hall'), withBuiltin('b', 'future')]);
        expect(r.ok === true && r.dropped).toEqual([
            { index: 1, id: 'b', name: 'Bright hall', reason: 'invalid' },
        ]);
        const newer = pack([withBuiltin('b', 'future')], { chainVersion: 2 });
        expect(newer).toMatchObject({ ok: false, error: 'maybeNeedsUpdate' });
        // 引擎能力更高时，同一个包就只是 invalid（id 确实不存在）
        const engine2 = pack(
            [withBuiltin('b', 'future')],
            { chainVersion: 2 },
            builtinSupport({ hall: ['space'] }, 2),
        );
        expect(engine2).toMatchObject({ ok: false, error: 'invalid' });
    });

    it('不传引擎能力（读回已安装索引）：不核对 id', () => {
        const r = parseManifestObject(
            JSON.parse(
                JSON.stringify({
                    format: 1,
                    id: 'p',
                    name: 'P',
                    presets: [withBuiltin('b', 'future')],
                }),
            ),
        );
        expect(r.ok).toBe(true);
    });

    it('同一预设里同一个内置音效出现两次 → invalid', () => {
        const dup = {
            ...withBuiltin('d', 'hall'),
            nodes: [
                { id: 'hall', type: 'builtin' },
                { id: 'hall', type: 'builtin' },
            ],
        };
        expect(pack([dup])).toMatchObject({ ok: false, error: 'invalid' });
    });

    it('EQ + builtin 的预设与指向 builtin 旋钮的 knob 通过校验', () => {
        const r = pack([{ ...PACK_WITH_BUILTIN, id: 'brightHall' }]);
        expect(r.ok === true && r.dropped).toEqual([]);
        expect(
            r.ok === true && r.manifest.presets[0]!.knobs[0]!.targets,
        ).toEqual([{ node: 'concert', param: 'space', from: 0, to: 1 }]);
    });

    it('坏的 builtin 节点让所在预设作废（invalid）', () => {
        const bad = {
            ...PACK_WITH_BUILTIN,
            id: 'bad',
            nodes: [
                { id: 'concert', type: 'builtin', knobs: { space: 'loud' } },
            ],
            knobs: [],
        };
        const r = pack([{ ...PACK_WITH_BUILTIN, id: 'good' }, bad]);
        expect(r.ok === true && r.dropped).toEqual([
            { index: 1, id: 'bad', name: 'Bright hall', reason: 'invalid' },
        ]);
    });
});
