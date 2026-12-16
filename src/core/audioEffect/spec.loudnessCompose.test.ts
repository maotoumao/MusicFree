/**
 * spec/compose 的响度补偿：关态链、G = clamp(min(O − ΔL̂, −B + X), −24, 0)、宿主前级增益、compressor makeup 计入 B、
 * isEffectActive
 */
import {
    composeChain,
    effectOffChain,
    isEffectActive,
    isHeadroomNodeId,
    peakBoostDb,
} from './spec/compose';
import { estimateLoudnessDeltaDb } from './spec/loudness';

import type { ComposeState, PresetLookup } from './spec/compose';
import type { EffectChain, EffectNode, EffectPreset } from './spec/types';

const FLAT = Array(10).fill(0);

function fxPreset(nodes: EffectNode[]): EffectPreset {
    return { id: 'p/fx', name: 'fx', kind: 'effect', nodes, knobs: [] };
}

function compose(
    gains: number[],
    preset?: EffectPreset,
    builtinPeakDb?: (id: string) => number,
    hostPreGainDb?: number,
): EffectChain {
    const state: ComposeState = {
        eq: { gains },
        effect: preset ? { presetId: preset.id } : {},
    };
    const lookup: PresetLookup = id =>
        preset && id === preset.id ? preset : undefined;
    return composeChain(state, lookup, builtinPeakDb, hostPreGainDb);
}

function headroomOf(chain: EffectChain): number {
    const node = chain.nodes[0]!;
    expect(isHeadroomNodeId(node.id)).toBe(true);
    return node.type === 'gain' ? node.db : NaN;
}

function compressor(makeup: number, bypass = false): EffectNode {
    return {
        id: 'k',
        type: 'compressor',
        bypass,
        threshold: -20,
        ratio: 1,
        knee: 0,
        attack: 10,
        release: 100,
        makeup,
    };
}

const BASS_BOOST = fxPreset([
    { id: 'bassBoost', type: 'builtin', bypass: false, knobs: {} },
]);

describe('关态链', () => {
    it('Android（宿主没有前级增益）：只有 _sharedHeadroom −3 dB，没有限幅器', () => {
        const chain = compose(FLAT);
        expect(chain).toEqual({
            version: 1,
            nodes: [
                {
                    id: '_sharedHeadroom',
                    type: 'gain',
                    bypass: false,
                    db: -3,
                },
            ],
        });
        expect(effectOffChain()).toEqual(chain);
    });

    it('桌面（宿主在 <audio>.volume 上施加了 −3 dB）：空链、直通', () => {
        expect(compose(FLAT, undefined, undefined, -3)).toEqual({
            version: 1,
            nodes: [],
        });
        expect(effectOffChain(-3)).toEqual({ version: 1, nodes: [] });
    });
});

describe('开态增益余量 G', () => {
    it('响度主导：G = −3 − ΔL̂（bassBoost 默认 +1.03 → −4.03）', () => {
        expect(headroomOf(compose(FLAT, BASS_BOOST))).toBe(-4.03);
    });

    it('峰值上限主导：31 Hz +12 的 ΔL̂ 很小，G = −B + 4.5', () => {
        const chain = compose([12, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
        const middle = chain.nodes.slice(1, -1);
        const byLoudness = -3 - estimateLoudnessDeltaDb(middle);
        const byPeak = -peakBoostDb(middle) + 4.5;
        expect(byPeak).toBeLessThan(byLoudness);
        expect(headroomOf(chain)).toBe(Math.floor(byPeak * 100) / 100);
    });

    it('上限 0：整体衰减的曲线不往上推增益', () => {
        expect(headroomOf(compose(Array(10).fill(-6)))).toBe(0);
    });

    it('下限 −24：makeup 24 + 增益 12 的极端预设', () => {
        const preset = fxPreset([
            { id: 'g', type: 'gain', bypass: false, db: 12 },
            compressor(24),
        ]);
        expect(headroomOf(compose(FLAT, preset))).toBe(-24);
    });

    it('非旁路 compressor 的正 makeup 计入 B；旁路的不计', () => {
        // ΔL̂ 对 compressor 记 0：没有 makeup 计入时 G 会是 −3
        expect(headroomOf(compose(FLAT, fxPreset([compressor(10)])))).toBe(
            -5.5,
        );
        // 旁路的：与不带 compressor 的同一条曲线一致
        const cut = [-1, 0, 0, 0, 0, 0, 0, 0, 0, 0];
        expect(headroomOf(compose(cut, fxPreset([compressor(10, true)])))).toBe(
            headroomOf(compose(cut)),
        );
        expect(peakBoostDb([compressor(10)])).toBe(10);
        expect(peakBoostDb([compressor(10, true)])).toBe(0);
    });

    it('内置音效峰值计入 B（不夹值）', () => {
        expect(
            peakBoostDb(BASS_BOOST.nodes, id => (id === 'bassBoost' ? 30 : 0)),
        ).toBe(30);
        expect(
            headroomOf(
                compose(FLAT, BASS_BOOST, id => (id === 'bassBoost' ? 10 : 0)),
            ),
        ).toBe(-5.5);
    });

    it('桌面：节点值 = G − (−3)，可以是正数', () => {
        expect(headroomOf(compose(FLAT, BASS_BOOST, undefined, -3))).toBe(
            -1.03,
        );
        expect(
            headroomOf(compose(Array(10).fill(-6), undefined, undefined, -3)),
        ).toBe(3);
    });
});

describe('isEffectActive', () => {
    it('有尾部限幅器才算生效；关态链与空链都不算', () => {
        expect(isEffectActive(compose(FLAT, BASS_BOOST))).toBe(true);
        expect(isEffectActive(compose([-1, 0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe(
            true,
        );
        expect(isEffectActive(compose(FLAT))).toBe(false);
        expect(isEffectActive(compose(FLAT, undefined, undefined, -3))).toBe(
            false,
        );
    });
});
