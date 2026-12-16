/**
 * 频响计算：RBJ Audio EQ Cookbook 系数（与 C++ 参考实现、Web Audio 规范附录同源）、
 * 单段 / 多段幅频响应、增益余量用的最大正增益（契约 §2、§4）
 *
 * 移动端 src/core/audioEffect/spec 与桌面端 src/common/audioEffect 按桌面端 Prettier 配置格式化后内容一致。
 * 本目录只允许纯 TS、零外部 import（只能 import 目录内文件），不依赖 RN / Node / DOM。
 */
import { RESPONSE_SAMPLE_RATE } from './limits';

import type { EffectNode, EqBand } from './types';

/** 归一化（a0 = 1）的双二阶系数；数组形态可直接喂给 IIRFilterNode */
interface BiquadCoefficients {
    /** 前馈 [b0, b1, b2] */
    b: [number, number, number];
    /** 反馈 [1, a1, a2] */
    a: [number, number, number];
}

/** 原生把频率夹到 0.45 × 采样率以下，这里保持一致 */
function effectiveFreq(freq: number, sampleRate: number): number {
    return Math.min(freq, 0.45 * sampleRate);
}

/** RBJ cookbook 系数；shelf 用 Q 形式的 α */
function biquadCoefficients(
    band: EqBand,
    sampleRate: number,
): BiquadCoefficients {
    const A = Math.pow(10, band.gain / 40);
    const w0 =
        (2 * Math.PI * effectiveFreq(band.freq, sampleRate)) / sampleRate;
    const cos = Math.cos(w0);
    const alpha = Math.sin(w0) / (2 * band.q);
    let b0: number;
    let b1: number;
    let b2: number;
    let a0: number;
    let a1: number;
    let a2: number;
    switch (band.filter) {
        case 'peaking':
            b0 = 1 + alpha * A;
            b1 = -2 * cos;
            b2 = 1 - alpha * A;
            a0 = 1 + alpha / A;
            a1 = -2 * cos;
            a2 = 1 - alpha / A;
            break;
        case 'lowshelf': {
            const k = 2 * Math.sqrt(A) * alpha;
            b0 = A * (A + 1 - (A - 1) * cos + k);
            b1 = 2 * A * (A - 1 - (A + 1) * cos);
            b2 = A * (A + 1 - (A - 1) * cos - k);
            a0 = A + 1 + (A - 1) * cos + k;
            a1 = -2 * (A - 1 + (A + 1) * cos);
            a2 = A + 1 + (A - 1) * cos - k;
            break;
        }
        case 'highshelf': {
            const k = 2 * Math.sqrt(A) * alpha;
            b0 = A * (A + 1 + (A - 1) * cos + k);
            b1 = -2 * A * (A - 1 + (A + 1) * cos);
            b2 = A * (A + 1 + (A - 1) * cos - k);
            a0 = A + 1 - (A - 1) * cos + k;
            a1 = 2 * (A - 1 - (A + 1) * cos);
            a2 = A + 1 - (A - 1) * cos - k;
            break;
        }
        case 'lowpass':
            b0 = (1 - cos) / 2;
            b1 = 1 - cos;
            b2 = (1 - cos) / 2;
            a0 = 1 + alpha;
            a1 = -2 * cos;
            a2 = 1 - alpha;
            break;
        case 'highpass':
            b0 = (1 + cos) / 2;
            b1 = -(1 + cos);
            b2 = (1 + cos) / 2;
            a0 = 1 + alpha;
            a1 = -2 * cos;
            a2 = 1 - alpha;
            break;
        case 'notch':
            b0 = 1;
            b1 = -2 * cos;
            b2 = 1;
            a0 = 1 + alpha;
            a1 = -2 * cos;
            a2 = 1 - alpha;
            break;
    }
    return { b: [b0 / a0, b1 / a0, b2 / a0], a: [1, a1 / a0, a2 / a0] };
}

/** |H(e^jω)|² of 一组归一化系数 */
function magnitudeSquared(
    c: BiquadCoefficients,
    freq: number,
    sampleRate: number,
): number {
    const w = (2 * Math.PI * freq) / sampleRate;
    const c1 = Math.cos(w);
    const s1 = Math.sin(w);
    const c2 = Math.cos(2 * w);
    const s2 = Math.sin(2 * w);
    // H(z) = (b0 + b1 z^-1 + b2 z^-2) / (1 + a1 z^-1 + a2 z^-2)，z^-k = cos(kω) − j sin(kω)
    const numRe = c.b[0] + c.b[1] * c1 + c.b[2] * c2;
    const numIm = -(c.b[1] * s1 + c.b[2] * s2);
    const denRe = c.a[0] + c.a[1] * c1 + c.a[2] * c2;
    const denIm = -(c.a[1] * s1 + c.a[2] * s2);
    return (numRe * numRe + numIm * numIm) / (denRe * denRe + denIm * denIm);
}

/** 功率比 → dB；零点（陷波中心）给一个有限的极小值，免得 −Infinity 传染求和 */
function powerToDb(power: number): number {
    return power > 1e-30 ? 10 * Math.log10(power) : -300;
}

/** 单段在 freq 处的增益（dB） */
function bandResponseDb(
    band: EqBand,
    freq: number,
    sampleRate: number = RESPONSE_SAMPLE_RATE,
): number {
    return powerToDb(
        magnitudeSquared(
            biquadCoefficients(band, sampleRate),
            freq,
            sampleRate,
        ),
    );
}

/**
 * 一串节点在各频率上的合成增益（dB）：只计线性的 gain / eq，旁路的跳过，其余类型视作 0 dB
 * 系数每段只算一次，复杂度 = 段数 × 频点数
 */
function nodesResponseDb(
    nodes: readonly EffectNode[],
    freqs: readonly number[],
    sampleRate: number = RESPONSE_SAMPLE_RATE,
): number[] {
    const out = freqs.map(() => 0);
    for (const node of nodes) {
        if (node.bypass) {
            continue;
        }
        if (node.type === 'gain') {
            for (let i = 0; i < out.length; i += 1) {
                out[i]! += node.db;
            }
        } else if (node.type === 'eq') {
            for (const band of node.bands) {
                const c = biquadCoefficients(band, sampleRate);
                for (let i = 0; i < out.length; i += 1) {
                    out[i]! += powerToDb(
                        magnitudeSquared(c, freqs[i]!, sampleRate),
                    );
                }
            }
        }
    }
    return out;
}

/** 对数频率网格：从 min 起每倍频程 stepsPerOctave 个点，末点补到 max */
function frequencyGrid(stepsPerOctave = 24, min = 20, max = 20000): number[] {
    const grid: number[] = [];
    const steps = Math.floor(Math.log2(max / min) * stepsPerOctave);
    for (let k = 0; k <= steps; k += 1) {
        grid.push(min * Math.pow(2, k / stepsPerOctave));
    }
    if (grid[grid.length - 1]! < max) {
        grid.push(max);
    }
    return grid;
}

const BOOST_GRID = frequencyGrid(24, 20, 20000);

/** 20 Hz–20 kHz、1/24 倍频程网格上的最大合成增益（dB，可为负）；只计 gain / eq */
function maxBoostDb(
    nodes: readonly EffectNode[],
    sampleRate: number = RESPONSE_SAMPLE_RATE,
): number {
    const response = nodesResponseDb(nodes, BOOST_GRID, sampleRate);
    let max = -Infinity;
    for (const db of response) {
        if (db > max) {
            max = db;
        }
    }
    return max;
}

export {
    bandResponseDb,
    biquadCoefficients,
    frequencyGrid,
    maxBoostDb,
    nodesResponseDb,
};
export type { BiquadCoefficients };
