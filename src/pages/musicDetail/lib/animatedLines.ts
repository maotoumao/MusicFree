/**
 * 歌词页的「动画行」：整行渲染的行里，此刻哪几行要挂带动画的组件（纯计算）
 *
 * 一份歌词可以有几千行，任一时刻颜色 / 大小在变的只有当前行附近那几行。其余的行挂不带动画的
 * 静态行（components/LyricLineView 的 StaticLyricLine），观感与高亮进度停在 0 的整行渲染一致。
 *
 * 动画行 = 当前行前后各 ANIMATED_RADIUS 行 + 刚失去当前行身份、淡出还没走完的行。
 * 后者必须留着：静态行没有过渡，提前换过去那一行会从半亮直接跳成普通色
 */
import type { LyricLine } from '@/types';

/** 一条淡出中的行 */
interface FadingLine {
    index: number;
    /** 这一次淡出的编号：同一行再次失去当前行身份是新的一次，到期只撤销对应的那一次 */
    seq: number;
}

/** 上一次渲染的歌词与当前行，以及由它们的变化得出的淡出名单 */
interface FadeState {
    lines: readonly LyricLine[];
    activeIndex: number;
    fading: readonly FadingLine[];
    /** 下一次淡出用的编号；只增不减 */
    nextSeq: number;
}

/**
 * 当前行前后各几行提前挂好带动画的组件
 *
 * 顺序播放时下一行在成为当前行之前已经挂好，高亮起步不用等组件挂载；取 2 而不是 1，
 * 让「越过一行」（很短的行夹在两次进度上报之间）也落在已挂好的行上。再大没有收益：
 * 更远的跳转走「挂载即淡入」那条路，观感相同，只是那一帧多挂一个组件
 */
const ANIMATED_RADIUS = 2;

const NO_FADING: readonly FadingLine[] = [];

function startFadeState(
    lines: readonly LyricLine[],
    activeIndex: number,
): FadeState {
    return { lines, activeIndex, fading: NO_FADING, nextSeq: 0 };
}

/**
 * 歌词或当前行变了之后的淡出名单；都没变返回原对象
 *
 * 当前行变了：原来的当前行开始淡出——它若已经在名单里（A→B→A→C），换成新的一次，从这一刻重新计时。
 * 歌词原地换了一份（列表没有重挂）：行组件按行号原地保留、过渡照常走完，所以名单也留着，
 * 只丢掉新歌词里已经没有的行号；同一次里当前行也变了的话，原来的当前行照常进名单
 */
function advanceFadeState(
    state: FadeState,
    lines: readonly LyricLine[],
    activeIndex: number,
): FadeState {
    const left = state.activeIndex;
    if (state.lines === lines && left === activeIndex) {
        return state;
    }
    let { fading, nextSeq } = state;
    if (fading.some(line => line.index >= lines.length)) {
        fading = fading.filter(line => line.index < lines.length);
    }
    if (left !== activeIndex && left >= 0 && left < lines.length) {
        fading = [
            ...fading.filter(line => line.index !== left),
            { index: left, seq: nextSeq },
        ];
        nextSeq += 1;
    }
    return { lines, activeIndex, fading, nextSeq };
}

/** 编号为 seq 的那一次淡出走完了；已经不在名单里（被新的一次顶掉、行号越界被丢掉）返回原对象 */
function finishFading(state: FadeState, seq: number): FadeState {
    if (!state.fading.some(line => line.seq === seq)) {
        return state;
    }
    return {
        ...state,
        fading: state.fading.filter(line => line.seq !== seq),
    };
}

/** 动画行的行号，升序、不重复；数量只与 ANIMATED_RADIUS 和淡出中的行数有关，与全曲行数无关 */
function animatedLineIndices(
    activeIndex: number,
    fading: readonly FadingLine[],
    lineCount: number,
): number[] {
    const animated = new Set<number>();
    if (activeIndex >= 0 && activeIndex < lineCount) {
        const last = Math.min(lineCount - 1, activeIndex + ANIMATED_RADIUS);
        for (
            let i = Math.max(0, activeIndex - ANIMATED_RADIUS);
            i <= last;
            i += 1
        ) {
            animated.add(i);
        }
    }
    for (const { index } of fading) {
        if (index >= 0 && index < lineCount) {
            animated.add(index);
        }
    }
    return [...animated].sort((a, b) => a - b);
}

export {
    advanceFadeState,
    ANIMATED_RADIUS,
    animatedLineIndices,
    finishFading,
    startFadeState,
};
export type { FadeState, FadingLine };
