/**
 * 结构化歌词的时间判定（纯计算）：哪几行交给时钟驱动、每行唱到什么时候、片段何时唱完
 *
 * 歌词行来自插件，按不可信输入对待：数据层已校验过一遍，这里仍不假设字段齐全——
 * 任何一步拿到的不是有限数 / 字符串，就让这一行退回整行渲染，不往外抛
 *
 * 带 'worklet' 的几个函数会在 UI 线程逐帧调用，只做常数次算术
 */
import type { LyricLine, LyricSegment } from '@/types';

/** 一行在时间轴上的起止 */
interface LineSpan {
    /** 开始时刻（秒） */
    start: number;
    /** 高亮到什么时候为止（秒）；没有上界时是 OPEN_END */
    liveEnd: number;
    /** 末尾片段缺结束时刻时拿什么补（秒）；都没有就是 undefined */
    textEnd: number | undefined;
}

/** 时钟窗口里的一行：起止，以及是否逐字渲染 */
interface ClockedLine extends LineSpan {
    /** 逐字渲染（有可显示的片段，且没超出窗口的片段预算） */
    karaoke: boolean;
}

/** 当前行附近、交给时钟驱动的那几行 */
interface ClockedWindow {
    /** 窗口首行的行号 */
    from: number;
    /** 自 from 起逐行；null = 该行时间不可用，按整行渲染 */
    lines: (ClockedLine | null)[];
    /** 窗口里是否有逐字行：有才需要逐帧推进时钟 */
    animated: boolean;
}

/**
 * 没有上界的结束时刻（末行、往后找不到主行）
 * 用有限大数而不是 Infinity：这个值要进 worklet 参与比较
 */
const OPEN_END = Number.MAX_SAFE_INTEGER;

/** 当前行之前 / 之后各有几行进时钟窗口：之前的要收尾（淡出、重叠行还在唱），之后的要提前挂好 */
const WINDOW_BEFORE = 3;
const WINDOW_AFTER = 4;

/** 往后找下一条主行最多看几行：中间夹的是背景行或同时开始的主行，正常不过一两条 */
const NEXT_MAIN_SCAN = 16;

/** 单段文本的片段数上限，与数据层的校验一致；超过的不逐字渲染 */
const MAX_LINE_SEGMENTS = 300;

/**
 * 窗口里逐字渲染的片段总数上限：每个片段是一个逐帧求值的样式，这是每帧开销的硬顶
 * 取一行原文 + 一行音译各自的上限之和，保证当前行本身总能逐字
 */
const MAX_WINDOW_SEGMENTS = MAX_LINE_SEGMENTS * 2;

function isTime(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value);
}

/**
 * 这份歌词是否带结构化信息（逐字片段、结束时刻、背景人声）
 * 一行都不带（所有只给 LRC 的插件）就完全走旧渲染，不起时钟
 */
function isStructuredLyric(lines: readonly LyricLine[]): boolean {
    return lines.some(
        line =>
            line.end !== undefined ||
            line.isBackground === true ||
            line.textSegments !== undefined ||
            line.romanizationSegments !== undefined,
    );
}

/** 第 index 行之后、开始得比它晚的最近一条主行的开始时刻（规则见 scanNextMain） */
function nextMainTime(
    lines: readonly LyricLine[],
    index: number,
): number | undefined {
    return scanNextMain(lines, index).time;
}

/**
 * 从第 index 行往后找开始得比它晚的最近一条主行，顺带报告途中是否见到与本行同时开始的主行（sameStart）
 *
 * 同时开始的主行（对唱、叠句）要跳过：拿它当上界，这一行一到点就算唱完，永远不亮。
 * time 的取值：
 * - 找到更晚的主行：它的开始时刻；
 * - 一直扫到曲末都没有：undefined（与末行一样没有上界）；
 * - 扫描窗口在曲末之前就用完、窗口里见过同时开始的主行：本行的开始。没填 end 的本行因此到点即结束、
 *   不与别的行同亮，不会因为没看完就变成没有上界一直亮；
 * - 窗口里只有背景行，或遇到时间不可用的主行：undefined（原口径）
 * 更早开始的主行只会出现在未排序的输入里，直接跳过、不算同时开始
 */
function scanNextMain(
    lines: readonly LyricLine[],
    index: number,
): { time: number | undefined; sameStart: boolean } {
    const start = lines[index]?.time;
    if (!isTime(start)) {
        return { time: undefined, sameStart: false };
    }
    let sawSameStart = false;
    const stop = Math.min(lines.length, index + 1 + NEXT_MAIN_SCAN);
    for (let i = index + 1; i < stop; i += 1) {
        const line = lines[i];
        if (!line || line.isBackground) {
            continue;
        }
        if (!isTime(line.time)) {
            return { time: undefined, sameStart: sawSameStart };
        }
        if (line.time > start) {
            return { time: line.time, sameStart: sawSameStart };
        }
        if (line.time === start) {
            sawSameStart = true;
        }
    }
    return {
        time: sawSameStart && stop < lines.length ? start : undefined,
        sameStart: sawSameStart,
    };
}

/**
 * 一行的起止
 *
 * 主行：唱到下一条更晚开始的主行为止；自身结束得更晚就以自身为准——被下一行叠上去的那段时间里它还在唱。
 * 后面紧跟着同时开始的主行时，它不是当前行（当前行是同 start 里排在最后的那条），
 * 没有「亮到下一行接替」这回事：给了结束就只亮到自身结束，没给才亮到下一条更晚开始的主行。
 * 背景行：只看自身的结束时刻，没给就到下一条更晚开始的主行
 */
function resolveLineSpan(
    lines: readonly LyricLine[],
    index: number,
): LineSpan | null {
    const line = lines[index];
    if (!line || !isTime(line.time)) {
        return null;
    }
    const start = line.time;
    const ownEnd = isTime(line.end) && line.end >= start ? line.end : undefined;
    const { time: next, sameStart } = scanNextMain(lines, index);
    const textEnd = ownEnd ?? next;
    if (line.isBackground) {
        return { start, liveEnd: textEnd ?? OPEN_END, textEnd };
    }
    if (sameStart && ownEnd !== undefined) {
        return { start, liveEnd: ownEnd, textEnd };
    }
    if (next === undefined) {
        return { start, liveEnd: OPEN_END, textEnd };
    }
    return {
        start,
        liveEnd: ownEnd === undefined ? next : Math.max(ownEnd, next),
        textEnd,
    };
}

/**
 * 取一段文本可用的片段：数组、条数在上限内、每条都有有限的开始时刻与字符串文字，
 * 且拼起来就是整行文字。任何一条不满足都返回 null，调用方按整行文字渲染
 */
function usableSegments(
    segments: unknown,
    text: string | undefined,
): LyricSegment[] | null {
    if (
        !Array.isArray(segments) ||
        segments.length === 0 ||
        segments.length > MAX_LINE_SEGMENTS
    ) {
        return null;
    }
    let joined = '';
    for (const segment of segments as unknown[]) {
        if (typeof segment !== 'object' || segment === null) {
            return null;
        }
        const { time, text: part } = segment as Partial<LyricSegment>;
        if (!isTime(time) || typeof part !== 'string') {
            return null;
        }
        joined += part;
    }
    return joined === text ? (segments as LyricSegment[]) : null;
}

/**
 * 每个片段唱完的时刻：自身的结束时刻 → 下一片段的开始 → 行的结束（textEnd）
 * 都没有、或者比自己的开始还早，就取自己的开始（到点整段亮起，没有过渡）
 */
function resolveSegmentEnds(
    segments: readonly LyricSegment[],
    textEnd: number | undefined,
): number[] {
    return segments.map((segment, i) => {
        const start = segment.time;
        const ownEnd =
            isTime(segment.end) && segment.end >= start
                ? segment.end
                : undefined;
        const candidate = ownEnd ?? segments[i + 1]?.time ?? textEnd;
        return isTime(candidate) && candidate > start ? candidate : start;
    });
}

/** 一行里会逐字渲染的片段数（原文，以及显示音译时的音译）；只看数组长度，细查留给渲染时 */
function countSegments(line: LyricLine, showRomanization: boolean): number {
    const count = (segments: unknown) =>
        Array.isArray(segments) && segments.length <= MAX_LINE_SEGMENTS
            ? segments.length
            : 0;
    return (
        count(line.textSegments) +
        (showRomanization ? count(line.romanizationSegments) : 0)
    );
}

/**
 * 圈出交给时钟驱动的那几行：当前行前后固定几行，与全曲行数无关
 *
 * 片段预算先给当前行，再给后面的行（马上要唱），最后才是前面的行；
 * 预算用完的行仍由时钟驱动整行高亮，只是不逐字
 */
function planClockedWindow(
    lines: readonly LyricLine[],
    activeIndex: number,
    showRomanization: boolean,
): ClockedWindow {
    const anchor = Math.max(-1, Math.min(activeIndex, lines.length - 1));
    const from = Math.max(0, anchor - WINDOW_BEFORE);
    const to = Math.min(lines.length, anchor + 1 + WINDOW_AFTER);
    const planned: (ClockedLine | null)[] = [];
    for (let i = from; i < to; i += 1) {
        const span = resolveLineSpan(lines, i);
        planned.push(span ? { ...span, karaoke: false } : null);
    }
    // 当前行 → 之后 → 之前
    const order: number[] = [];
    for (let i = Math.max(anchor, from); i < to; i += 1) {
        order.push(i);
    }
    for (let i = anchor - 1; i >= from; i -= 1) {
        order.push(i);
    }
    let budget = MAX_WINDOW_SEGMENTS;
    let animated = false;
    for (const i of order) {
        const plan = planned[i - from];
        const line = lines[i];
        if (!plan || !line) {
            continue;
        }
        const count = countSegments(line, showRomanization);
        if (count > 0 && count <= budget) {
            budget -= count;
            plan.karaoke = true;
            animated = true;
        }
    }
    return { from, lines: planned, animated };
}

/** 把时刻钳进 [low, high]：出了区间就停在端点不再变，读它的样式也就不再重算 */
function clampTime(time: number, low: number, high: number): number {
    'worklet';
    if (!(time > low)) {
        return low;
    }
    return time < high ? time : high;
}

/**
 * 片段读的行内时刻：行开始后钳进 [start, segmentsEnd]；行还没开始时恒为 -1
 * （歌词时间不为负，-1 早于任何片段的起点，所有片段进度为 0；它是常量，读它的样式不会逐帧重算）
 * 开始前不能钳到 start：起点就在行首、时长为 0 的片段会被当成「到点」，行还没唱就亮了
 */
function lineClock(time: number, start: number, segmentsEnd: number): number {
    'worklet';
    if (!(time >= start)) {
        return -1;
    }
    return clampTime(time, start, segmentsEnd);
}

/** 一行此刻处于哪一段：0 = 还没唱到，1 = 正在唱，2 = 唱完了 */
function linePhase(time: number, start: number, liveEnd: number): 0 | 1 | 2 {
    'worklet';
    if (!(time >= start)) {
        return 0;
    }
    return time < liveEnd ? 1 : 2;
}

/** 片段唱了多少：0 = 没唱到，1 = 唱完，中间按时间线性过渡；起止相同就是到点即 1 */
function segmentProgress(time: number, start: number, end: number): number {
    'worklet';
    if (!(time > start)) {
        // 时长为 0 的片段：到点整段亮起
        return time === start && !(end > start) ? 1 : 0;
    }
    if (!(time < end)) {
        return 1;
    }
    return (time - start) / (end - start);
}

export {
    clampTime,
    isStructuredLyric,
    lineClock,
    linePhase,
    MAX_LINE_SEGMENTS,
    MAX_WINDOW_SEGMENTS,
    nextMainTime,
    OPEN_END,
    planClockedWindow,
    resolveLineSpan,
    resolveSegmentEnds,
    segmentProgress,
    usableSegments,
    WINDOW_AFTER,
    WINDOW_BEFORE,
};
export type { ClockedWindow, LineSpan };
