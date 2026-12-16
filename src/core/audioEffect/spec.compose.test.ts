/**
 * spec/compose + spec/presets：槽位顺序、增益余量、旋钮映射、参数差、builtin 节点；内置均衡预设自身合法
 * 「原声」+「无」等不做处理时出关态链见 spec.composeIdentity.test.ts；响度补偿的公式见 spec.loudness*.test.ts
 */
import { builtinEffectPreset, parseBuiltinList } from './spec/builtins';
import { sanitizeChain, sanitizeNode } from './spec/chain';
import {
    applyKnobs,
    composeChain,
    diffChainParams,
    graphicEqNode,
    knobValueOf,
    peakBoostDb,
} from './spec/compose';
import { MAX_CHAIN_NODES } from './spec/limits';
import { estimateLoudnessDeltaDb } from './spec/loudness';
import { parseManifestObject } from './spec/manifest';
import {
    BUILTIN_EQ_PRESETS,
    builtinEqCurve,
    builtinEqPreset,
} from './spec/presets';
import { maxBoostDb } from './spec/response';
import {
    BUILTIN_LIST_JSON,
    PACK_EFFECT,
    PACK_WITH_BUILTIN,
} from './testFixtures';

import type { ComposeState } from './spec/compose';
import type { EffectPreset } from './spec/types';

const FLAT = Array(10).fill(0);
/** 只有衰减的曲线：会出链（不是直通），但没有正增益 */
const CUT: number[] = FLAT.map((_, i) => (i === 0 ? -3 : 0));
const BUILTINS =
    parseBuiltinList(BUILTIN_LIST_JSON)!.effects.map(builtinEffectPreset);
const PRESETS = new Map<string, EffectPreset>(
    [...BUILTIN_EQ_PRESETS, ...BUILTINS, PACK_EFFECT, PACK_WITH_BUILTIN].map(
        p => [p.id, p],
    ),
);
const lookup = (id: string) => PRESETS.get(id);

/** 增益余量节点 id 带结构哈希（_headroom.<hash>），归一成 _headroom 再比 */
const norm = (id: string) => id.replace(/^_headroom\.[0-9a-z]+/, '_headroom');

function state(overrides: Partial<ComposeState> = {}): ComposeState {
    return { eq: { gains: FLAT }, effect: {}, ...overrides };
}

describe('composeChain', () => {
    it('槽位顺序：增益余量 → 均衡器 → 音效 → 限幅器（-1 dBFS）', () => {
        const chain = composeChain(
            state({ effect: { presetId: PACK_EFFECT.id } }),
            lookup,
        );
        expect(chain.nodes.map(n => norm(`${n.id}:${n.type}`))).toEqual([
            '_headroom:gain',
            '_eq0:eq',
            '_fx0:eq',
            '_fx1:stereo',
            '_limiter:limiter',
        ]);
        expect(chain.nodes[chain.nodes.length - 1]).toMatchObject({
            ceiling: -1,
        });
    });

    it('只有衰减的曲线、无音效：余量 = −3 − ΔL̂（衰减让余量略小于 3 dB）；结果通过整链校验', () => {
        const chain = composeChain(state({ eq: { gains: CUT } }), lookup);
        const delta = estimateLoudnessDeltaDb(chain.nodes.slice(1, -1));
        expect(delta).toBeLessThan(0);
        expect(chain.nodes[0]).toMatchObject({
            type: 'gain',
            db: Math.floor((-3 - delta) * 100) / 100,
        });
        expect(
            sanitizeChain(JSON.parse(JSON.stringify(chain))).dropped,
        ).toEqual([]);
    });

    it('增益余量 = min(−3 − ΔL̂, −B + 4.5)，向下取到 0.01 dB', () => {
        const gains = [0, 0, 0, 0, 0, 6, 0, 0, 0, 0];
        const chain = composeChain(
            state({ eq: { gains }, effect: { presetId: PACK_EFFECT.id } }),
            lookup,
        );
        const middle = chain.nodes.slice(1, -1);
        const g = Math.min(
            -3 - estimateLoudnessDeltaDb(middle),
            -peakBoostDb(middle) + 4.5,
        );
        expect(chain.nodes[0]).toMatchObject({
            db: Math.floor(g * 100) / 100,
        });
    });

    it('只有衰减时余量为 0（G 上限 0，不额外放大）', () => {
        const chain = composeChain(
            state({ eq: { gains: Array(10).fill(-6) } }),
            lookup,
        );
        expect(chain.nodes[0]).toMatchObject({ db: 0 });
    });

    it('选中的均衡预设优先于曲线；查不到 / kind 不对 → 用曲线', () => {
        const pop = composeChain(
            state({ eq: { gains: FLAT, presetId: 'builtin/pop' } }),
            lookup,
        );
        expect(pop.nodes[1]).toEqual(
            graphicEqNode(builtinEqCurve('builtin/pop')!),
        );
        const missing = composeChain(
            state({ eq: { gains: CUT, presetId: 'gone/x' } }),
            lookup,
        );
        expect(missing.nodes[1]).toEqual(graphicEqNode(CUT));
        const wrongKind = composeChain(
            state({ eq: { gains: CUT, presetId: PACK_EFFECT.id } }),
            lookup,
        );
        expect(wrongKind.nodes[1]).toEqual(graphicEqNode(CUT));
        const eqAsEffect = composeChain(
            state({ eq: { gains: CUT }, effect: { presetId: 'builtin/pop' } }),
            lookup,
        );
        expect(eqAsEffect.nodes).toHaveLength(3);
    });

    it('图形曲线读回不可信：长度不足补 0、NaN 归 0、越界夹到 ±12', () => {
        const node = graphicEqNode([99, NaN, -99] as number[]);
        expect(node.bands.map(b => b.gain)).toEqual([
            12, 0, -12, 0, 0, 0, 0, 0, 0, 0,
        ]);
        expect(node.bands.map(b => b.freq)).toEqual([
            31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000,
        ]);
        expect(
            node.bands.every(b => b.q === 1.41 && b.filter === 'peaking'),
        ).toBe(true);
    });

    it('旋钮映射：0..1 线性到 from..to，存的值优先、越界夹紧、缺省用预设默认', () => {
        const at = (v?: number) => {
            const knobs =
                v === undefined
                    ? undefined
                    : { [PACK_EFFECT.id]: { intensity: v } };
            const [shape, wide] = applyKnobs(PACK_EFFECT, knobs);
            return [
                shape!.type === 'eq' ? shape!.bands[1]!.gain : NaN,
                wide!.type === 'stereo' ? wide!.width : NaN,
            ];
        };
        expect(at(0)).toEqual([2, 1]);
        expect(at(1)).toEqual([9, 1.6]);
        expect(at(0.5)[0]).toBe(5.5);
        expect(at(5)).toEqual([9, 1.6]);
        expect(at()[0]).toBe(5.5);
        expect(
            knobValueOf(PACK_EFFECT, 'intensity', {
                [PACK_EFFECT.id]: { intensity: NaN },
            }),
        ).toBe(0.5);
        expect(knobValueOf(PACK_EFFECT, 'nope')).toBeUndefined();
    });

    it('旋钮驱动的参数再夹进参数范围', () => {
        const preset: EffectPreset = {
            id: 'p/x',
            name: 'x',
            kind: 'effect',
            nodes: [{ id: 'g', type: 'gain', bypass: false, db: 0 }],
            knobs: [
                {
                    id: 'k',
                    label: 'k',
                    default: 1,
                    targets: [{ node: 'g', param: 'db', from: 0, to: 100 }],
                },
            ],
        };
        expect(applyKnobs(preset)[0]).toMatchObject({ db: 12 });
    });
});

describe('builtin 节点', () => {
    it('选内置音效 → 一个 builtin 节点：id 是引擎 id（不改成 fx0），knobs 是旋钮值', () => {
        const chain = composeChain(
            state({
                effect: {
                    presetId: 'builtin/fx.surround',
                    knobs: { 'builtin/fx.surround': { width: 0.9 } },
                },
            }),
            lookup,
        );
        expect(chain.nodes.map(n => norm(`${n.id}:${n.type}`))).toEqual([
            '_headroom:gain',
            '_eq0:eq',
            'surround:builtin',
            '_limiter:limiter',
        ]);
        expect(chain.nodes[2]).toEqual({
            id: 'surround',
            type: 'builtin',
            bypass: false,
            knobs: { width: 0.9, space: 0.4 },
        });
        // 峰值查不到按 0；响度按标定表：surround width 0.9 / space 0.4 ≈ +0.87 → −3.87
        expect(chain.nodes[0]).toMatchObject({ db: -3.87 });
        expect(
            sanitizeChain(JSON.parse(JSON.stringify(chain))).dropped,
        ).toEqual([]);
    });

    it('包里的链引用 builtin：EQ 改名为位置 id，builtin 保留引擎 id', () => {
        const chain = composeChain(
            state({ effect: { presetId: PACK_WITH_BUILTIN.id } }),
            lookup,
        );
        expect(chain.nodes.slice(2, 4)).toMatchObject([
            { id: '_fx0', type: 'eq' },
            { id: 'concert', type: 'builtin', knobs: { space: 0.8 } },
        ]);
    });

    it('两个槽引用同一个内置音效：后出现的丢掉，避免 id 重复整链被拒', () => {
        const eqWithBuiltin: EffectPreset = {
            ...PACK_WITH_BUILTIN,
            id: 'pack/eqConcert',
            kind: 'eq',
            knobs: [],
        };
        const chain = composeChain(
            state({
                eq: { gains: FLAT, presetId: eqWithBuiltin.id },
                effect: { presetId: 'builtin/fx.concert' },
            }),
            id => (id === eqWithBuiltin.id ? eqWithBuiltin : lookup(id)),
        );
        const ids = chain.nodes.map(n => n.id);
        expect(ids.filter(id => id === 'concert')).toHaveLength(1);
        expect(new Set(ids).size).toBe(ids.length);
    });

    it('旋钮拖动只发 builtin 的旋钮名（与引擎 fxSetParam 寻址一致），增益余量随响度标定一起变', () => {
        const id = 'builtin/fx.surround';
        const a = composeChain(state({ effect: { presetId: id } }), lookup);
        const b = composeChain(
            state({ effect: { presetId: id, knobs: { [id]: { width: 1 } } } }),
            lookup,
        );
        const updates = diffChainParams(a, b)!;
        expect(updates.map(u => norm(`${u.node}.${u.param}`))).toEqual([
            '_headroom.db',
            'surround.width',
        ]);
        expect(updates[1]!.value).toBe(1);
    });

    it('builtin 节点的旋钮集合变了 → 结构变化（整链）', () => {
        const node = (knobs: Record<string, number>) => ({
            version: 1 as const,
            nodes: [
                {
                    id: 'concert',
                    type: 'builtin' as const,
                    bypass: false,
                    knobs,
                },
            ],
        });
        expect(
            diffChainParams(node({ space: 0.2 }), node({ space: 0.6 })),
        ).toEqual([{ node: 'concert', param: 'space', value: 0.6 }]);
        expect(diffChainParams(node({ space: 0.2 }), node({}))).toBeUndefined();
    });
});

describe('diffChainParams', () => {
    it('只差参数：列出变化的参数（含增益余量）', () => {
        const before = composeChain(state({ eq: { gains: CUT } }), lookup);
        const gains = [...CUT];
        gains[3] = 4;
        const after = composeChain(state({ eq: { gains } }), lookup);
        const updates = diffChainParams(before, after)!;
        expect(updates).toContainEqual({
            node: '_eq0',
            param: 'bands.3.gain',
            value: 4,
        });
        expect(updates.find(u => norm(u.node) === '_headroom')?.param).toBe(
            'db',
        );
        expect(
            updates.every(
                u => u.node === '_eq0' || norm(u.node) === '_headroom',
            ),
        ).toBe(true);
    });

    it('结构不同（换音效 / 关闭成空链）→ undefined', () => {
        const a = composeChain(state(), lookup);
        expect(
            diffChainParams(
                a,
                composeChain(
                    state({ effect: { presetId: 'builtin/fx.concert' } }),
                    lookup,
                ),
            ),
        ).toBeUndefined();
        const b = composeChain(
            state({ effect: { presetId: PACK_EFFECT.id } }),
            lookup,
        );
        expect(diffChainParams(b, a)).toBeUndefined();
    });

    it('旋钮变化只发旋钮驱动的参数（含随之变化的增益余量）', () => {
        const id = PACK_EFFECT.id;
        const a = composeChain(state({ effect: { presetId: id } }), lookup);
        const b = composeChain(
            state({
                effect: { presetId: id, knobs: { [id]: { intensity: 1 } } },
            }),
            lookup,
        );
        const updates = diffChainParams(a, b)!;
        expect(updates.map(u => norm(`${u.node}.${u.param}`)).sort()).toEqual([
            '_fx0.bands.1.gain',
            '_fx1.width',
            '_headroom.db',
        ]);
    });
});

describe('内置均衡预设', () => {
    it('12 条；id 唯一且形如 builtin/<短 id>；不带旋钮', () => {
        expect(BUILTIN_EQ_PRESETS).toHaveLength(12);
        expect(new Set(BUILTIN_EQ_PRESETS.map(p => p.id)).size).toBe(12);
        for (const p of BUILTIN_EQ_PRESETS) {
            expect(p.id).toBe(`builtin/${p.name}`);
            expect(p.kind).toBe('eq');
            expect(p.knobs).toEqual([]);
            expect(builtinEqPreset(p.id)).toBe(p);
        }
    });

    it('每个预设都能通过音效包的校验', () => {
        const manifest = {
            format: 1,
            id: 'eqPresets',
            name: 'builtin',
            presets: BUILTIN_EQ_PRESETS.map(p => ({ ...p, id: p.name })),
        };
        const r = parseManifestObject(JSON.parse(JSON.stringify(manifest)));
        expect(r.ok === true && r.dropped).toEqual([]);
        for (const p of BUILTIN_EQ_PRESETS) {
            for (const n of p.nodes) {
                expect(sanitizeNode(n)).toEqual({ ok: true, node: n });
            }
        }
    });

    it('任意均衡预设 + 任意音效编排后不超过 16 个节点', () => {
        for (const eq of BUILTIN_EQ_PRESETS) {
            for (const fx of [...BUILTINS, PACK_EFFECT, PACK_WITH_BUILTIN]) {
                const chain = composeChain(
                    state({
                        eq: { gains: FLAT, presetId: eq.id },
                        effect: { presetId: fx.id },
                    }),
                    lookup,
                );
                expect(chain.nodes.length).toBeLessThanOrEqual(MAX_CHAIN_NODES);
            }
        }
    });

    it('均衡曲线不过激：单段 ≤ +6 dB，合成最大提升 ≤ +8 dB', () => {
        for (const p of BUILTIN_EQ_PRESETS) {
            const curve = builtinEqCurve(p.id)!;
            expect(Math.max(...curve)).toBeLessThanOrEqual(6);
            expect(maxBoostDb(p.nodes)).toBeLessThanOrEqual(8);
        }
        expect(builtinEqCurve('builtin/flat')).toEqual(FLAT);
        expect(builtinEqCurve('builtin/concert')).toBeUndefined();
        expect(builtinEqCurve('builtin/toString')).toBeUndefined();
        expect(builtinEqPreset('builtin/fx.concert')).toBeUndefined();
    });
});
