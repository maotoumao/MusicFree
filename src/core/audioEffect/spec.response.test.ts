/**
 * spec/response：频响与 RBJ cookbook 的解析性质对照（不依赖实现里的公式），
 * 再用时域冲激响应 + DFT 的独立测量复核幅频求值
 */
import {
    bandResponseDb,
    biquadCoefficients,
    frequencyGrid,
    maxBoostDb,
    nodesResponseDb,
} from './spec/response';

import type { EffectNode, EqBand } from './spec/types';

const FS = 48000;

/** 时域测量：Transposed Direct Form II 跑冲激，取 n 点 DFT 在 freq 处的幅度（dB） */
function measuredDb(band: EqBand, freq: number, fs = FS, n = 2 ** 16): number {
    const { b, a } = biquadCoefficients(band, fs);
    let z1 = 0;
    let z2 = 0;
    let re = 0;
    let im = 0;
    for (let i = 0; i < n; i += 1) {
        const x = i === 0 ? 1 : 0;
        const y = b[0] * x + z1;
        z1 = b[1] * x - a[1] * y + z2;
        z2 = b[2] * x - a[2] * y;
        const w = (2 * Math.PI * freq * i) / fs;
        re += y * Math.cos(w);
        im -= y * Math.sin(w);
    }
    return 10 * Math.log10(re * re + im * im);
}

const peaking = (freq: number, gain: number, q = 1.41): EqBand => ({
    filter: 'peaking',
    freq,
    q,
    gain,
});

describe('RBJ 解析性质', () => {
    it.each([44100, 48000, 96000])(
        'peaking：中心频率处 = 增益，远离处 ≈ 0（fs=%d）',
        fs => {
            for (const gain of [-12, -3, 6, 12]) {
                expect(
                    bandResponseDb(peaking(1000, gain), 1000, fs),
                ).toBeCloseTo(gain, 6);
                expect(
                    Math.abs(bandResponseDb(peaking(1000, gain), 20, fs)),
                ).toBeLessThan(0.05);
            }
        },
    );

    it('lowshelf：直流 = 增益，中点 = 增益 / 2，高频 ≈ 0', () => {
        const band: EqBand = {
            filter: 'lowshelf',
            freq: 200,
            q: 0.71,
            gain: 9,
        };
        expect(bandResponseDb(band, 1, FS)).toBeCloseTo(9, 2);
        expect(bandResponseDb(band, 200, FS)).toBeCloseTo(4.5, 6);
        expect(Math.abs(bandResponseDb(band, 20000, FS))).toBeLessThan(0.05);
    });

    it('highshelf：中点 = 增益 / 2，高频 → 增益，低频 ≈ 0', () => {
        const band: EqBand = {
            filter: 'highshelf',
            freq: 4000,
            q: 0.71,
            gain: -6,
        };
        expect(bandResponseDb(band, 4000, FS)).toBeCloseTo(-3, 6);
        expect(bandResponseDb(band, 23999, FS)).toBeCloseTo(-6, 1);
        expect(Math.abs(bandResponseDb(band, 20, FS))).toBeLessThan(0.01);
    });

    it('lowpass / highpass：截止频率处 |H| = Q；通带 0 dB', () => {
        for (const q of [0.5, Math.SQRT1_2, 2]) {
            const lp: EqBand = { filter: 'lowpass', freq: 1000, q, gain: 0 };
            const hp: EqBand = { filter: 'highpass', freq: 1000, q, gain: 0 };
            expect(bandResponseDb(lp, 1000, FS)).toBeCloseTo(
                20 * Math.log10(q),
                6,
            );
            expect(bandResponseDb(hp, 1000, FS)).toBeCloseTo(
                20 * Math.log10(q),
                6,
            );
            expect(bandResponseDb(lp, 1, FS)).toBeCloseTo(0, 3);
        }
    });

    it('notch：中心频率处极深，远离处 ≈ 0；gain 不起作用', () => {
        const band: EqBand = { filter: 'notch', freq: 1000, q: 5, gain: 12 };
        expect(bandResponseDb(band, 1000, FS)).toBeLessThan(-100);
        expect(Math.abs(bandResponseDb(band, 100, FS))).toBeLessThan(0.05);
    });

    it('频率夹到 0.45 × 采样率以下（与原生一致）', () => {
        const high = peaking(20000, 6);
        expect(bandResponseDb(high, 0.45 * 32000, 32000)).toBeCloseTo(6, 6);
    });
});

describe('与时域测量对照', () => {
    const bands: EqBand[] = [
        peaking(31, 6),
        peaking(1000, -9, 4),
        { filter: 'lowshelf', freq: 105, q: 0.7, gain: 5.5 },
        { filter: 'highshelf', freq: 10000, q: 0.7, gain: -3.2 },
        { filter: 'lowpass', freq: 8000, q: 0.9, gain: 0 },
        { filter: 'highpass', freq: 40, q: 0.71, gain: 0 },
        { filter: 'notch', freq: 3000, q: 2, gain: 0 },
    ];
    it.each(bands.map(b => [b.filter, b] as const))(
        '%s：解析值与冲激 DFT 误差 < 0.01 dB',
        (_f, band) => {
            for (const freq of [50, 200, 1500, 6000, 15000]) {
                expect(
                    Math.abs(
                        bandResponseDb(band, freq, FS) - measuredDb(band, freq),
                    ),
                ).toBeLessThan(0.01);
            }
        },
    );
});

describe('多节点合成与增益余量', () => {
    const eq = (bands: EqBand[], bypass = false): EffectNode => ({
        id: 'e',
        type: 'eq',
        bypass,
        bands,
    });

    it('nodesResponseDb：段相加、gain 平移、旁路与非线性节点不计', () => {
        const nodes: EffectNode[] = [
            { id: 'g', type: 'gain', bypass: false, db: -2 },
            eq([peaking(1000, 6), peaking(1000, 3)]),
            eq([peaking(1000, 12)], true),
            {
                id: 'r',
                type: 'reverb',
                bypass: false,
                roomSize: 1,
                damping: 0,
                width: 1,
                wet: 1,
                dry: 1,
                preDelay: 0,
            },
        ];
        expect(nodesResponseDb(nodes, [1000])[0]).toBeCloseTo(7, 6);
    });

    it('maxBoostDb：单个峰 = 峰值；全衰减为负；空链 = 0', () => {
        expect(maxBoostDb([eq([peaking(1000, 6)])])).toBeCloseTo(6, 1);
        expect(maxBoostDb([eq([peaking(1000, 6)])])).toBeLessThanOrEqual(
            6 + 1e-9,
        );
        expect(
            maxBoostDb([{ id: 'g', type: 'gain', bypass: false, db: -3 }]),
        ).toBeCloseTo(-3, 9);
        expect(maxBoostDb([])).toBe(0);
    });

    it('frequencyGrid：1/24 倍频程，20 Hz 起、20 kHz 止', () => {
        const grid = frequencyGrid();
        expect(grid[0]).toBe(20);
        expect(grid[grid.length - 1]).toBe(20000);
        expect(grid[24]).toBeCloseTo(40, 9);
        expect(grid.length).toBe(241);
    });
});
