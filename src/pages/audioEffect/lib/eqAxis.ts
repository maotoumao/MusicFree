/**
 * 频响曲线的横轴：每段中心正对自己那根推杆（推杆等分整行，第 i 段在 (i + 0.5) / N 处）
 * 锚点 20 Hz（左端）/ 各段中心 / 20 kHz（右端），相邻锚点之间按对数插值
 * 曲线按屏幕上等距的点取样：先定位置再反算频率，交给 useEqCurve 算增益
 */
import { GRAPHIC_EQ } from '@/core/audioEffect';

interface Anchor {
    hz: number;
    /** 0..1 横向位置 */
    at: number;
}

const MIN_HZ = 20;
const MAX_HZ = 20000;
/** 曲线取样点数：两点相距约 3 dp，曲线足够平滑 */
const SAMPLE_COUNT = 121;

const ANCHORS: readonly Anchor[] = [
    { hz: MIN_HZ, at: 0 },
    ...GRAPHIC_EQ.freqs.map((hz, i) => ({
        hz,
        at: (i + 0.5) / GRAPHIC_EQ.freqs.length,
    })),
    { hz: MAX_HZ, at: 1 },
];

/** 第 index 段中心的横向位置（0..1） */
function bandPosition(index: number): number {
    return (index + 0.5) / GRAPHIC_EQ.freqs.length;
}

/** 横向位置（0..1，越界夹住）→ 频率（Hz） */
function hzAtPosition(at: number): number {
    const x = Math.min(1, Math.max(0, at));
    for (let i = 1; i < ANCHORS.length; i += 1) {
        const lo = ANCHORS[i - 1]!;
        const hi = ANCHORS[i]!;
        if (x <= hi.at) {
            const t = (x - lo.at) / (hi.at - lo.at);
            return lo.hz * Math.pow(hi.hz / lo.hz, t);
        }
    }
    return MAX_HZ;
}

/** 屏幕上等距的取样位置（0..1）与对应频率；模块常量，useEqCurve 拿到的是稳定引用 */
const EQ_AXIS_POSITIONS: readonly number[] = Array.from(
    { length: SAMPLE_COUNT },
    (_, i) => i / (SAMPLE_COUNT - 1),
);
const EQ_AXIS_FREQS: readonly number[] = EQ_AXIS_POSITIONS.map(hzAtPosition);

export { bandPosition, EQ_AXIS_FREQS, EQ_AXIS_POSITIONS, hzAtPosition };
