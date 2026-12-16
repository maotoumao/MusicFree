/**
 * spec/compose：开态链增益余量节点的 id（_headroom.<中间节点结构的哈希>）
 * 拖动（结构不变）id 不变，照常走 fxSetParam；结构变了 id 跟着变，暂停时积压的旧余量参数落不到新链上
 */
import { builtinEffectPreset, parseBuiltinList } from './spec/builtins';
import {
    composeChain,
    diffChainParams,
    isHeadroomNodeId,
} from './spec/compose';
import { ID_PATTERN } from './spec/limits';
import { BUILTIN_EQ_PRESETS } from './spec/presets';
import { BUILTIN_LIST_JSON, PACK_EFFECT } from './testFixtures';

import type { ComposeState } from './spec/compose';
import type { EffectChain, EffectPreset } from './spec/types';

const BUILTINS =
    parseBuiltinList(BUILTIN_LIST_JSON)!.effects.map(builtinEffectPreset);
const PRESETS = new Map<string, EffectPreset>(
    [...BUILTIN_EQ_PRESETS, ...BUILTINS, PACK_EFFECT].map(p => [p.id, p]),
);
const lookup = (id: string) => PRESETS.get(id);
const CUT = [0, 0, 0, -1, 0, 0, 0, 0, 0, 0];

function headroomId(state: ComposeState): string {
    const chain: EffectChain = composeChain(state, lookup);
    const id = chain.nodes[0]!.id;
    expect(isHeadroomNodeId(id)).toBe(true);
    return id;
}

describe('开态链增益余量节点的 id', () => {
    it('满足 ID_PATTERN，形如 _headroom.<base36>', () => {
        const id = headroomId({
            eq: { gains: CUT },
            effect: { presetId: 'builtin/fx.concert' },
        });
        expect(id).toMatch(ID_PATTERN);
        expect(id).toMatch(/^_headroom\.[0-9a-z]+$/);
    });

    it('拖均衡段（结构不变、参数不同）：id 相同，参数差里带增益余量', () => {
        const before = { eq: { gains: CUT }, effect: {} };
        const after = {
            eq: { gains: [0, 0, 0, 12, 0, 0, 0, 0, 0, 0] },
            effect: {},
        };
        expect(headroomId(after)).toBe(headroomId(before));
        const updates = diffChainParams(
            composeChain(before, lookup),
            composeChain(after, lookup),
        )!;
        expect(updates.map(u => u.node)).toContain(headroomId(before));
    });

    it('拖旋钮（结构不变、参数不同）：id 相同', () => {
        const id = 'builtin/fx.surround';
        expect(
            headroomId({
                eq: { gains: CUT },
                effect: { presetId: id, knobs: { [id]: { width: 1 } } },
            }),
        ).toBe(headroomId({ eq: { gains: CUT }, effect: { presetId: id } }));
    });

    it('结构不同：均衡预设 → 加音效、换音效、换成音效包，id 都不同', () => {
        const rock = { gains: CUT, presetId: 'builtin/rock' };
        const ids = [
            headroomId({ eq: rock, effect: {} }),
            headroomId({
                eq: rock,
                effect: { presetId: 'builtin/fx.concert' },
            }),
            headroomId({
                eq: rock,
                effect: { presetId: 'builtin/fx.surround' },
            }),
            headroomId({ eq: rock, effect: { presetId: PACK_EFFECT.id } }),
        ];
        expect(new Set(ids).size).toBe(ids.length);
    });
});
