/**
 * spec/loudness：响度变化估计 ΔL̂——线性部分与实验解析值对齐、内置音效标定表插值、convolver、兜底
 */
import { graphicEqNode } from './spec/compose';
import {
    builtinLoudnessDb,
    estimateLoudnessDeltaDb,
    MUSIC_SPECTRUM_WEIGHTS,
} from './spec/loudness';
import { builtinEqPreset } from './spec/presets';

import type { BuiltinLoudnessTable } from './spec/loudness';
import type { EffectNode } from './spec/types';

function eqPresetNodes(id: string): EffectNode[] {
    return builtinEqPreset(`builtin/${id}`)!.nodes;
}

function builtin(
    id: string,
    knobs: Record<string, number> = {},
    bypass = false,
): EffectNode {
    return { id, type: 'builtin', bypass, knobs };
}

function convolver(dry: number, wet: number, bypass = false): EffectNode {
    return {
        id: 'c',
        type: 'convolver',
        bypass,
        ir: 'file:///ir.wav',
        dry,
        wet,
        normalize: true,
    };
}

describe('音乐权重表', () => {
    it('31 个 1/3 倍频程点，20 Hz–20 kHz，和为 1', () => {
        expect(MUSIC_SPECTRUM_WEIGHTS).toHaveLength(31);
        expect(MUSIC_SPECTRUM_WEIGHTS[0]![0]).toBe(20);
        expect(MUSIC_SPECTRUM_WEIGHTS[30]![0]).toBe(20000);
        const sum = MUSIC_SPECTRUM_WEIGHTS.reduce((s, [, w]) => s + w, 0);
        expect(sum).toBeCloseTo(1, 5);
    });
});

describe('线性部分（eq / gain）与实验解析值对齐', () => {
    it.each([
        ['bass', 1.8],
        ['pop', 2.83],
        ['heavyMetal', 3.4],
    ])('内置均衡预设 %s ≈ %p LU', (id, expected) => {
        const delta = estimateLoudnessDeltaDb(eqPresetNodes(id));
        expect(Math.abs(delta - expected)).toBeLessThanOrEqual(0.1);
    });

    it('10 段全 +12 曲线 ≈ +16.45 LU', () => {
        const delta = estimateLoudnessDeltaDb([
            graphicEqNode(Array(10).fill(12)),
        ]);
        expect(Math.abs(delta - 16.45)).toBeLessThanOrEqual(0.1);
    });

    it('平直曲线 = 0；gain 节点按 db 计一次（不重复加）', () => {
        expect(
            estimateLoudnessDeltaDb([graphicEqNode(Array(10).fill(0))]),
        ).toBe(0);
        expect(
            estimateLoudnessDeltaDb([
                { id: 'g', type: 'gain', bypass: false, db: -6 },
            ]),
        ).toBeCloseTo(-6, 9);
    });

    it('旁路的 eq / gain 不计', () => {
        const eq = { ...graphicEqNode(Array(10).fill(6)), bypass: true };
        expect(
            estimateLoudnessDeltaDb([
                eq,
                { id: 'g', type: 'gain', bypass: true, db: 6 },
            ]),
        ).toBe(0);
    });
});

describe('内置音效标定表插值', () => {
    it('默认值点 = 表里的 base；节点没写旋钮按默认', () => {
        expect(builtinLoudnessDb('bassBoost', { intensity: 0.5 })).toBeCloseTo(
            1.03,
            9,
        );
        expect(builtinLoudnessDb('bassBoost', {})).toBeCloseTo(1.03, 9);
        // 默认不在 0.5 的旋钮
        expect(builtinLoudnessDb('crossfeed', { intensity: 0.25 })).toBeCloseTo(
            -0.92,
            9,
        );
        expect(
            builtinLoudnessDb('surround', { width: 0.5, space: 0.45 }),
        ).toBeCloseTo(0.45, 9);
    });

    it('端点与区间内线性插值', () => {
        expect(builtinLoudnessDb('bassBoost', { intensity: 0 })).toBeCloseTo(
            0.31,
            9,
        );
        expect(builtinLoudnessDb('bassBoost', { intensity: 1 })).toBeCloseTo(
            1.94,
            9,
        );
        expect(builtinLoudnessDb('bassBoost', { intensity: 0.75 })).toBeCloseTo(
            (1.03 + 1.94) / 2,
            9,
        );
    });

    it('多旋钮按偏离默认值相加', () => {
        // 0.45 + (0.98 − 0.45) + (0.38 − 0.45)
        expect(
            builtinLoudnessDb('surround', { width: 1, space: 0 }),
        ).toBeCloseTo(0.91, 9);
    });

    it('超出范围夹到端点；非有限值按默认；表里没有的旋钮忽略', () => {
        expect(builtinLoudnessDb('bassBoost', { intensity: -5 })).toBeCloseTo(
            0.31,
            9,
        );
        expect(builtinLoudnessDb('bassBoost', { intensity: 5 })).toBeCloseTo(
            1.94,
            9,
        );
        expect(builtinLoudnessDb('bassBoost', { intensity: NaN })).toBeCloseTo(
            1.03,
            9,
        );
        expect(
            builtinLoudnessDb('bassBoost', { intensity: 0.5, other: 1 }),
        ).toBeCloseTo(1.03, 9);
    });

    it('横坐标重复：只保留第一个点，不出 NaN、跨过重复点连续', () => {
        const table: BuiltinLoudnessTable = {
            x: {
                base: 1,
                knobs: {
                    k: {
                        default: 0.5,
                        points: [
                            [0, 0],
                            [0.5, 1],
                            [0.5, 2],
                            [1, 3],
                        ],
                    },
                },
            },
            flat: {
                base: 0,
                knobs: {
                    k: {
                        default: 0.5,
                        points: [
                            [0.5, 1],
                            [0.5, 1],
                        ],
                    },
                },
            },
        };
        for (const v of [0, 0.25, 0.5, 0.75, 1]) {
            expect(
                Number.isFinite(builtinLoudnessDb('x', { k: v }, table)),
            ).toBe(true);
            expect(builtinLoudnessDb('flat', { k: v }, table)).toBe(0);
        }
        expect(builtinLoudnessDb('x', { k: 0.75 }, table)).toBeCloseTo(2, 9);
        const left = builtinLoudnessDb('x', { k: 0.5 - 1e-6 }, table);
        const right = builtinLoudnessDb('x', { k: 0.5 + 1e-6 }, table);
        expect(Math.abs(right - left)).toBeLessThan(1e-4);
    });

    it('未知内置音效、nightMode、原型上的名字都记 0', () => {
        expect(builtinLoudnessDb('futureFx', { intensity: 1 })).toBe(0);
        expect(builtinLoudnessDb('nightMode', { intensity: 1 })).toBe(0);
        expect(builtinLoudnessDb('toString', {})).toBe(0);
        expect(builtinLoudnessDb('__proto__', {})).toBe(0);
    });

    it('estimate 计入非旁路的 builtin，跳过旁路的', () => {
        expect(
            estimateLoudnessDeltaDb([
                builtin('bassBoost', { intensity: 1 }),
                builtin('hall', {}, true),
            ]),
        ).toBeCloseTo(1.94, 9);
    });
});

describe('convolver 与兜底', () => {
    it('湿声按 −6 dB 标定、与原声按功率相加，只计增大', () => {
        const wet = 0.3 * 10 ** (-6 / 20);
        expect(estimateLoudnessDeltaDb([convolver(1, 0.3)])).toBeCloseTo(
            10 * Math.log10(1 + wet * wet),
            9,
        );
        expect(estimateLoudnessDeltaDb([convolver(0.5, 0.3)])).toBe(0);
        expect(estimateLoudnessDeltaDb([convolver(1, 1, true)])).toBe(0);
    });

    it('stereo / compressor / reverb 等记 0', () => {
        expect(
            estimateLoudnessDeltaDb([
                { id: 's', type: 'stereo', bypass: false, width: 2 },
                {
                    id: 'k',
                    type: 'compressor',
                    bypass: false,
                    threshold: -20,
                    ratio: 4,
                    knee: 6,
                    attack: 10,
                    release: 100,
                    makeup: 12,
                },
            ]),
        ).toBe(0);
    });

    it('结果不是有限数 → 0', () => {
        expect(
            estimateLoudnessDeltaDb([
                { id: 'g', type: 'gain', bypass: false, db: NaN },
            ]),
        ).toBe(0);
        expect(
            estimateLoudnessDeltaDb([
                { id: 'g', type: 'gain', bypass: false, db: Infinity },
            ]),
        ).toBe(0);
    });
});
