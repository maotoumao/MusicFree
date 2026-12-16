/**
 * 响度补偿：估计开音效后的响度变化 ΔL̂（LU），供编排定增益余量（设计 loudness-compensation-design §3、§9）
 * ΔL̂ = 线性部分（eq / gain，按音乐平均谱加权）+ 内置音效（查标定表）+ convolver（干湿功率和）；其余节点记 0
 *
 * 移动端 src/core/audioEffect/spec 与桌面端 src/common/audioEffect 按桌面端 Prettier 配置格式化后内容一致。
 * 本目录只允许纯 TS、零外部 import（只能 import 目录内文件），不依赖 RN / Node / DOM。
 */
import { nodesResponseDb } from './response';

import type { EffectNode } from './types';

/** 旋钮的标定曲线：[旋钮值（引擎单位）, ΔL]，横坐标升序 */
type LoudnessCurve = readonly (readonly [number, number])[];

interface KnobLoudness {
    /** 标定 base 时这个旋钮的取值（= 引擎默认值） */
    default: number;
    points: LoudnessCurve;
}

/** 一个内置音效的标定：全部旋钮取默认时的 ΔL，加各旋钮偏离默认时的变化 */
interface BuiltinLoudness {
    base: number;
    knobs: Readonly<Record<string, KnobLoudness>>;
}

type BuiltinLoudnessTable = Readonly<Record<string, BuiltinLoudness>>;

/** 关音效时也压的共用余量 A（dB）：换来开音效时有空间、少被限幅器压 */
const SHARED_HEADROOM_DB = 3;
/** 峰值上限的放宽量 X（dB）：增益余量不高于 −B + X（B = peakBoostDb 的最坏峰值增益） */
const PEAK_RELAX_DB = 4.5;
/** 卷积湿声的响度标定（dB）：与峰值用的 CONVOLVER_WET_PEAK_DB 是两套标定；实验只覆盖 dry 1 / wet 0.3 */
const CONVOLVER_WET_LOUDNESS_DB = -6;

/**
 * 音乐平均谱权重（48 kHz，1/3 倍频程中心频率 Hz → 归一化权重，已含 K 加权，和为 1）
 * 来源：fx-test-scripts 的 ref.json spectrum48000（89 段 loud / random 音乐，各自按响度归一后对 dB 取平均）
 * 只验证过 peaking / shelf；lowpass / highpass / notch / 高 Q 没有数据，由峰值上限兜底
 */
const MUSIC_SPECTRUM_WEIGHTS: readonly (readonly [number, number])[] = [
    [20, 5e-6],
    [25, 2.4e-5],
    [31.5, 0.000208],
    [40, 0.001071],
    [50, 0.004648],
    [63, 0.012315],
    [80, 0.033175],
    [100, 0.041511],
    [125, 0.036313],
    [160, 0.051654],
    [200, 0.057903],
    [250, 0.049366],
    [315, 0.067536],
    [400, 0.076956],
    [500, 0.071661],
    [630, 0.069116],
    [800, 0.070624],
    [1000, 0.065095],
    [1250, 0.061715],
    [1600, 0.059611],
    [2000, 0.047957],
    [2500, 0.04582],
    [3150, 0.030427],
    [4000, 0.019737],
    [5000, 0.011414],
    [6300, 0.007534],
    [8000, 0.004374],
    [10000, 0.001749],
    [12500, 0.00044],
    [16000, 4e-5],
    [20000, 0],
];

const WEIGHT_FREQS = MUSIC_SPECTRUM_WEIGHTS.map(([freq]) => freq);
const WEIGHT_SUM = MUSIC_SPECTRUM_WEIGHTS.reduce((sum, [, w]) => sum + w, 0);

/**
 * 内置音效标定表（引擎单位，现在旋钮都是 0..1）
 * 来源：fxrender 渲染 153 段真实音乐的平均 ΔL，2026-12-15，fx-test-scripts/lc_experiment.py pass1；引擎 chainVersion 1
 * 标定所用 fxrender 二进制 sha256 前缀 c5f94d4875cc4e1b（私有引擎仓库本地构建）
 * 引擎内置算法改了（chainVersion 识别不了纯算法变更）要重测；运行时不比对
 * nightMode 不在表里（恒 0）：它是压缩器，响度随输入电平变化，前级增益补不了
 */
const BUILTIN_LOUDNESS: BuiltinLoudnessTable = {
    bassBoost: {
        base: 1.03,
        knobs: {
            intensity: {
                default: 0.5,
                points: [
                    [0, 0.31],
                    [0.5, 1.03],
                    [1, 1.94],
                ],
            },
        },
    },
    vocalBoost: {
        base: 0.17,
        knobs: {
            intensity: {
                default: 0.5,
                points: [
                    [0, 0.11],
                    [0.5, 0.17],
                    [1, 0.44],
                ],
            },
        },
    },
    clarity: {
        base: -0.49,
        knobs: {
            intensity: {
                default: 0.5,
                points: [
                    [0, -0.28],
                    [0.5, -0.49],
                    [1, -0.64],
                ],
            },
        },
    },
    wideStereo: {
        base: 0.74,
        knobs: {
            width: {
                default: 0.5,
                points: [
                    [0, 0.29],
                    [0.5, 0.74],
                    [1, 1.2],
                ],
            },
        },
    },
    crossfeed: {
        base: -0.92,
        knobs: {
            intensity: {
                default: 0.25,
                points: [
                    [0, -0.81],
                    [0.25, -0.92],
                    [1, -1.35],
                ],
            },
        },
    },
    concert: {
        base: -0.4,
        knobs: {
            space: {
                default: 0.5,
                points: [
                    [0, -0.73],
                    [0.5, -0.4],
                    [1, 0.37],
                ],
            },
        },
    },
    studio: {
        base: 0.34,
        knobs: {
            space: {
                default: 0.35,
                points: [
                    [0, 0.34],
                    [0.35, 0.34],
                    [1, 0.38],
                ],
            },
        },
    },
    ktv: {
        base: 0.01,
        knobs: {
            echo: {
                default: 0.5,
                points: [
                    [0, -0.32],
                    [0.5, 0.01],
                    [1, 0.46],
                ],
            },
        },
    },
    hall: {
        base: -1.06,
        knobs: {
            space: {
                default: 0.5,
                points: [
                    [0, -1.32],
                    [0.5, -1.06],
                    [1, -0.54],
                ],
            },
        },
    },
    surround: {
        base: 0.45,
        knobs: {
            width: {
                default: 0.5,
                points: [
                    [0, -0.08],
                    [0.5, 0.45],
                    [1, 0.98],
                ],
            },
            space: {
                default: 0.45,
                points: [
                    [0, 0.38],
                    [0.45, 0.45],
                    [1, 0.59],
                ],
            },
        },
    },
};

function hasOwn(obj: object, key: string): boolean {
    return Object.prototype.hasOwnProperty.call(obj, key);
}

/** 分段线性插值：超出范围夹到端点；横坐标重复时只保留第一个点（曲线连续、不会除以 0） */
function interpolate(points: LoudnessCurve, x: number): number {
    const curve = points.filter(
        (point, i) => i === 0 || point[0] > points[i - 1]![0],
    );
    if (curve.length === 0) {
        return 0;
    }
    if (x <= curve[0]![0]) {
        return curve[0]![1];
    }
    for (let i = 1; i < curve.length; i += 1) {
        const [x1, y1] = curve[i]!;
        const [x0, y0] = curve[i - 1]!;
        if (x <= x1) {
            return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
        }
    }
    return curve[curve.length - 1]![1];
}

/**
 * 内置音效的 ΔL：base + Σ(interp(当前值) − interp(默认值))
 * 节点没写的旋钮 / 值不是有限数 → 按默认（不偏离）；表里没有的旋钮忽略；表里没有的内置音效记 0
 */
function builtinLoudnessDb(
    builtinId: string,
    knobs: Readonly<Record<string, number>>,
    table: BuiltinLoudnessTable = BUILTIN_LOUDNESS,
): number {
    if (!hasOwn(table, builtinId)) {
        return 0;
    }
    const entry = table[builtinId]!;
    let delta = entry.base;
    for (const knobId of Object.keys(entry.knobs)) {
        const value = hasOwn(knobs, knobId) ? knobs[knobId] : undefined;
        if (typeof value !== 'number' || !Number.isFinite(value)) {
            continue;
        }
        const knob = entry.knobs[knobId]!;
        delta +=
            interpolate(knob.points, value) -
            interpolate(knob.points, knob.default);
    }
    return delta;
}

/** 线性部分（gain / eq，旁路跳过）的 ΔL：10·log10(Σ w_k·10^(R_k/10) / Σ w_k)；nodesResponseDb 已含 gain */
function linearLoudnessDb(nodes: readonly EffectNode[]): number {
    const response = nodesResponseDb(nodes, WEIGHT_FREQS);
    let power = 0;
    MUSIC_SPECTRUM_WEIGHTS.forEach(([, w], i) => {
        power += w * 10 ** (response[i]! / 10);
    });
    return 10 * Math.log10(power / WEIGHT_SUM);
}

/** convolver 的 ΔL：湿声按响度标定衰减后与原声按功率相加，只计增大 */
function convolverLoudnessDb(
    node: Extract<EffectNode, { type: 'convolver' }>,
): number {
    const wet = node.wet * 10 ** (CONVOLVER_WET_LOUDNESS_DB / 20);
    const power = node.dry * node.dry + wet * wet;
    return power > 1 ? 10 * Math.log10(power) : 0;
}

/**
 * 估计一串节点（编排后的 middle：已去重 id、已限 convolver 个数）开启后的响度变化（LU）
 * stereo / crossfeed / compressor / reverb / limiter 等记 0（由峰值上限兜底）；结果不是有限数时按 0
 */
function estimateLoudnessDeltaDb(nodes: readonly EffectNode[]): number {
    let delta = linearLoudnessDb(nodes);
    for (const node of nodes) {
        if (node.bypass) {
            continue;
        }
        if (node.type === 'builtin') {
            delta += builtinLoudnessDb(node.id, node.knobs);
        } else if (node.type === 'convolver') {
            delta += convolverLoudnessDb(node);
        }
    }
    return Number.isFinite(delta) ? delta : 0;
}

export {
    BUILTIN_LOUDNESS,
    builtinLoudnessDb,
    CONVOLVER_WET_LOUDNESS_DB,
    estimateLoudnessDeltaDb,
    MUSIC_SPECTRUM_WEIGHTS,
    PEAK_RELAX_DB,
    SHARED_HEADROOM_DB,
};
export type { BuiltinLoudness, BuiltinLoudnessTable, KnobLoudness };
