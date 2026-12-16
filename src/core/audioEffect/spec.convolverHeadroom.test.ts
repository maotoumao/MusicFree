/**
 * spec/compose：convolver 计入最坏峰值增益 B（湿声上限 CONVOLVER_WET_PEAK_DB，与原声按功率相加）
 */
import { composeChain, peakBoostDb } from './spec/compose';
import { CONVOLVER_WET_PEAK_DB } from './spec/limits';

import type { ComposeState } from './spec/compose';
import type { EffectPreset } from './spec/types';

const FLAT = Array(10).fill(0);

function convPreset(
    id: string,
    wet: number,
    dry: number,
    bypass = false,
): EffectPreset {
    return {
        id,
        name: id,
        kind: 'effect',
        knobs: [],
        nodes: [
            {
                id: 'c',
                type: 'convolver',
                bypass,
                ir: 'file:///ir.wav',
                wet,
                dry,
                normalize: true,
            },
        ],
    };
}

/** 编排后 middle（去掉 _headroom 与 _limiter）的最坏峰值增益 B */
function peakOf(preset: EffectPreset): number {
    const state: ComposeState = {
        eq: { gains: FLAT },
        effect: { presetId: preset.id },
    };
    const chain = composeChain(state, id =>
        id === preset.id ? preset : undefined,
    );
    return peakBoostDb(chain.nodes.slice(1, -1));
}

function expected(wet: number, dry: number): number {
    const w = wet * 10 ** (CONVOLVER_WET_PEAK_DB / 20);
    return 10 * Math.log10(dry * dry + w * w);
}

describe('convolver 峰值增益', () => {
    it.each([
        [0.3, 1],
        [0.6, 0.8],
        [1, 1],
    ])('wet %p / dry %p 按功率相加计入', (wet, dry) => {
        expect(peakOf(convPreset('p', wet, dry))).toBeCloseTo(
            expected(wet, dry),
            6,
        );
    });

    it('固定值：wet 1 / dry 1 → +4.76 dB（湿声峰值 +3 dB，与原声功率相加约 3 倍）', () => {
        expect(peakOf(convPreset('p', 1, 1))).toBeCloseTo(4.764, 3);
    });

    it('两个卷积叠加：各自的峰值增益相加', () => {
        const single = convPreset('p', 1, 1);
        const double: EffectPreset = {
            ...single,
            nodes: [
                single.nodes[0]!,
                {
                    ...single.nodes[0]!,
                    id: 'c2',
                } as EffectPreset['nodes'][number],
            ],
        };
        // 2 × 4.764 dB = 9.53 dB
        expect(peakOf(double)).toBeCloseTo(9.529, 3);
    });

    it('总功率不超过 1 时不计', () => {
        expect(peakOf(convPreset('p', 0.1, 0.5))).toBe(0);
    });

    it('bypass 的 convolver 不计入', () => {
        expect(peakOf(convPreset('p', 0.6, 0.8, true))).toBe(0);
    });
});
