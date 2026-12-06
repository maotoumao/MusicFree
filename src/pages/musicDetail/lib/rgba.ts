/**
 * 逐字高亮用的颜色混合
 *
 * 不用 Reanimated 的 interpolateColor：它每次调用都要把两端的颜色字符串重新解析一遍，
 * 而这里是每帧、每个片段各算一次。两端先在 JS 线程拆成通道，UI 线程上只剩几次乘加
 */
import { colord } from '@/utils/color';

/** 拆成通道的颜色：r / g / b 为 0–255，a 为 0–1 */
interface Rgba {
    r: number;
    g: number;
    b: number;
    a: number;
}

/**
 * 把颜色字符串拆成通道，alphaScale 再把不透明度乘上一个系数（背景人声用它调淡）
 * 认不出的颜色 colord 按黑色处理，不抛错
 */
function toRgba(color: string, alphaScale = 1): Rgba {
    const { r, g, b, a } = colord(color).toRgb();
    return { r, g, b, a: a * alphaScale };
}

/** 通道 → 颜色字符串；JS 线程与 UI 线程共用，保证两边给出的写法逐字一致 */
function rgbaString(color: Rgba): string {
    'worklet';
    return `rgba(${Math.round(color.r)}, ${Math.round(color.g)}, ${Math.round(
        color.b,
    )}, ${Math.round(color.a * 1000) / 1000})`;
}

/**
 * 按 amount（0–1）从 from 混到 to，返回颜色字符串
 * amount 不是有限数时按 0 处理：给动画样式一个非法颜色会直接抛错
 */
function mixRgba(from: Rgba, to: Rgba, amount: number): string {
    'worklet';
    const k = amount > 0 ? (amount < 1 ? amount : 1) : 0;
    if (k === 0) {
        return rgbaString(from);
    }
    if (k === 1) {
        return rgbaString(to);
    }
    return rgbaString({
        r: from.r + (to.r - from.r) * k,
        g: from.g + (to.g - from.g) * k,
        b: from.b + (to.b - from.b) * k,
        a: from.a + (to.a - from.a) * k,
    });
}

export { mixRgba, rgbaString, toRgba };
export type { Rgba };
