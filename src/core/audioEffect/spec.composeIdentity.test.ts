/**
 * spec/compose：均衡与音效都不做实际处理时出关态链（只有共用余量 _sharedHeadroom −3 dB；宿主已施加 −3 dB 时为空链）
 * = 关闭音效；任一槽有处理就出完整链
 */
import { FLAT_EQ_PRESET_ID } from './catalog';
import { builtinEffectPreset, parseBuiltinList } from './spec/builtins';
import { composeChain } from './spec/compose';
import { BUILTIN_EQ_PRESETS } from './spec/presets';
import { BUILTIN_LIST_JSON, PACK_EFFECT } from './testFixtures';

import type { ComposeState } from './spec/compose';
import type { EffectPreset } from './spec/types';

const FLAT = Array(10).fill(0);
const BUILTINS =
    parseBuiltinList(BUILTIN_LIST_JSON)!.effects.map(builtinEffectPreset);
const PRESETS = new Map<string, EffectPreset>(
    [...BUILTIN_EQ_PRESETS, ...BUILTINS, PACK_EFFECT].map(p => [p.id, p]),
);
const lookup = (id: string) => PRESETS.get(id);
const OFF = {
    version: 1,
    nodes: [{ id: '_sharedHeadroom', type: 'gain', bypass: false, db: -3 }],
};

function compose(state: ComposeState) {
    return composeChain(state, lookup);
}

describe('composeChain：不做处理 → 关态链', () => {
    it('原声 + 无 → 只有共用余量 −3 dB', () => {
        expect(
            compose({
                eq: { gains: FLAT, presetId: FLAT_EQ_PRESET_ID },
                effect: {},
            }),
        ).toEqual(OFF);
    });

    it('自定义全 0 dB + 无 → 关态链（有旋钮记录也一样）', () => {
        expect(
            compose({
                eq: { gains: FLAT },
                effect: { knobs: { [PACK_EFFECT.id]: { intensity: 1 } } },
            }),
        ).toEqual(OFF);
    });

    it('宿主已在链前施加 −3 dB（桌面）→ 空链、直通', () => {
        expect(
            composeChain(
                { eq: { gains: FLAT }, effect: {} },
                lookup,
                undefined,
                -3,
            ),
        ).toEqual({ version: 1, nodes: [] });
    });

    it('原声 + 某音效 → 完整链（音效包的音效 / 内置音效）', () => {
        const pack = compose({
            eq: { gains: FLAT, presetId: FLAT_EQ_PRESET_ID },
            effect: { presetId: PACK_EFFECT.id },
        });
        expect(pack.nodes.map(n => n.id)).toEqual([
            expect.stringMatching(/^_headroom\./),
            '_eq0',
            '_fx0',
            '_fx1',
            '_limiter',
        ]);
        const builtin = compose({
            eq: { gains: FLAT, presetId: FLAT_EQ_PRESET_ID },
            effect: { presetId: BUILTINS[0]!.id },
        });
        expect(builtin.nodes.length).toBeGreaterThan(0);
        expect(builtin.nodes.some(n => n.type === 'builtin')).toBe(true);
    });

    it('某均衡（内置预设 / 自定义有一段非 0）+ 无 → 完整链', () => {
        const pop = compose({
            eq: { gains: FLAT, presetId: 'builtin/pop' },
            effect: {},
        });
        expect(pop.nodes.map(n => n.type)).toEqual(['gain', 'eq', 'limiter']);
        const custom = compose({
            eq: { gains: FLAT.map((_, i) => (i === 4 ? -2 : 0)) },
            effect: {},
        });
        expect(custom.nodes.map(n => n.type)).toEqual([
            'gain',
            'eq',
            'limiter',
        ]);
    });
});
