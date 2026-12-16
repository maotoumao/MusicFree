/**
 * spec/compose：convolver 计入增益余量（湿声上限 CONVOLVER_WET_PEAK_DB，与原声按功率相加）
 */
import { composeChain } from './spec/compose';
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

function headroomOf(preset: EffectPreset): number {
    const state: ComposeState = {
        enabled: true,
        eq: { gains: FLAT },
        effect: { presetId: preset.id },
    };
    const chain = composeChain(state, id =>
        id === preset.id ? preset : undefined,
    );
    const node = chain.nodes.find(n => n.id === '_headroom');
    return node && node.type === 'gain' ? node.db : 0;
}

function expected(wet: number, dry: number): number {
    const w = wet * 10 ** (CONVOLVER_WET_PEAK_DB / 20);
    return -Math.ceil(10 * Math.log10(dry * dry + w * w) * 100) / 100;
}

describe('convolver 增益余量', () => {
    it.each([
        [0.3, 1],
        [0.6, 0.8],
        [1, 1],
    ])('wet %p / dry %p 按功率相加计入', (wet, dry) => {
        expect(headroomOf(convPreset('p', wet, dry))).toBeCloseTo(
            expected(wet, dry),
            2,
        );
    });

    it('固定值：wet 1 / dry 1 → −4.77 dB（湿声峰值 +3 dB，与原声功率相加约 3 倍）', () => {
        expect(headroomOf(convPreset('p', 1, 1))).toBe(-4.77);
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
        // 2 × 4.764 dB = 9.53 dB（向上取到 0.01）
        expect(headroomOf(double)).toBe(-9.53);
    });

    it('总功率不超过 1 时不留余量', () => {
        expect(headroomOf(convPreset('p', 0.1, 0.5))).toBe(0);
    });

    it('bypass 的 convolver 不计入', () => {
        expect(headroomOf(convPreset('p', 0.6, 0.8, true))).toBe(0);
    });
});
