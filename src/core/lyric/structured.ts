/**
 * 结构化歌词（插件协议的 `lines`，可带逐字时间）：校验降级、选源、合并顶层译文 / 音译，产出内部歌词行
 *
 * 来源是完全不可信的输入（插件返回、缓存读回），一律先归一再用：
 * - 只按已知字段、固定层数读取，不递归、不序列化原始对象；每个属性只读一次（getter 可能每次给不同的值）
 * - 读取途中任何一步都可能抛错（getter、Proxy）：读 `lines` 抛错就当 `lines` 无效，读顶层文本抛错就当无词，不往外抛
 * - 体量有上限（行数、片段数、字数），见下面的常量
 *
 * 校验的原则是**不修复，只降级**：片段数组 → 字符串 → 去掉这段文本 → 去掉这一行 → 放弃 `lines`。
 * 放弃之后完全走旧路径（`rawLrc` + `translation` + `romanization` 交给 parser），所以只给行级文本的插件结果不变
 *
 * 协议里的时间是毫秒，内部歌词行沿用秒；换算只在本文件做一次
 */
import { isFiniteNumber, isRecord } from '@/utils/guards';

import { decodeLyric, parseLyric } from './parser';

import type { CompanionRole, ParseLyricResult } from './types';
import type {
    LyricLine,
    LyricSegment,
    RawLyric,
    RawLyricLine,
    RawLyricSegment,
    RawLyricText,
} from '@/types';

/** 一行里三类文本各自的整行字段，以及对应的片段字段 */
type TextRole = 'text' | CompanionRole;

/** 校验一份 lines 途中累计用掉的体量，用来对整首的总预算 */
interface TextUsage {
    /** 已保留的片段数 */
    segments: number;
    /** 已保留的文字长度（UTF-16 码元） */
    length: number;
}

/** 行数上限：超过即放弃 lines。正常歌词几十到几百行，这道闸拦的是插件误把别的数据塞进来 */
const MAX_LINES = 3000;
/** 单段文本的片段数上限：超过即去掉这段文本 */
const MAX_SEGMENTS = 300;
/**
 * 整首的片段总预算：超过即把所有文本降级为字符串（行还在，只是没有逐字时间）
 * 正常歌曲两千个片段上下；不设这道闸，行数与单段上限乘起来能到两百多万个片段
 */
const MAX_TOTAL_SEGMENTS = 20_000;
/** 单段文本的字数上限（UTF-16 码元）：超过即去掉这段文本。一句歌词到不了这么长 */
const MAX_TEXT_LENGTH = 1000;
/**
 * 整首的字数总预算（三类文本合计）：超过即放弃 lines
 * 与手工编辑歌词的上限（正文、译文各十万）同一量级
 */
const MAX_TOTAL_TEXT_LENGTH = 300_000;
/** 演唱者标识的长度上限：它只用来比「相同 / 不同」，超长的视为没有 */
const MAX_VOICE_LENGTH = 100;
/** 顶层带时间轴的译文 / 音译配到结构化行上时，两边开始时刻最多差这么多 */
const TOP_LEVEL_MATCH_TOLERANCE_MS = 300;

const TOP_LEVEL_TEXT_FIELDS = [
    'rawLrc',
    'translation',
    'romanization',
] as const;

const COMPANION_ROLES: readonly CompanionRole[] = [
    'translation',
    'romanization',
];

const TEXT_FIELDS = ['original', 'translation', 'romanization'] as const;

const SEGMENTS_FIELD = {
    text: 'textSegments',
    translation: 'translationSegments',
    romanization: 'romanizationSegments',
} as const satisfies Record<TextRole, keyof LyricLine>;

/**
 * 把一份歌词来源归一成协议对象：只留认识的字段，类型不对的字段去掉，`lines` 按校验表降级
 * 结果只含新建的纯数据、可直接 JSON 落盘；对已归一的对象再调一次结果不变。不抛错
 */
function normalizeRawLyric(raw: unknown): RawLyric {
    const lyric: RawLyric = {};
    try {
        if (!isRecord(raw)) {
            return lyric;
        }
        for (const field of TOP_LEVEL_TEXT_FIELDS) {
            const value = raw[field];
            if (typeof value === 'string') {
                lyric[field] = value;
            }
        }
    } catch {
        // 连顶层文本都读不下来：行级路径也走不了，按无词处理
        return {};
    }
    try {
        const lines = validateLines(raw.lines);
        if (lines) {
            lyric.lines = lines;
        }
    } catch {
        // 读 lines 途中抛错：当它无效，走行级路径
    }
    return lyric;
}

/**
 * 解析一份歌词来源：`lines` 有效时原文取自它，否则走 parser 的行级路径
 * 译文、音译各自判断：`lines` 里有任意一行带了就只用行内的，一行都没带才把顶层同名字符串合进来
 * 不抛错：解析途中出了意外按无词处理
 */
function parseRawLyric(raw: RawLyric | null | undefined): ParseLyricResult {
    return parseNormalizedLyric(normalizeRawLyric(raw));
}

/**
 * 把插件返回的歌词归一为可落盘的协议对象；解析不出可显示的行时返回 null
 *
 * 判「到底有没有词」必须真解析一次，不能只看 rawLrc 非空：插件可能返回一串空白，
 * 或只有 [ti:]/[ar:] 标签的空壳。把这些当成有词缓存下来，之后每次都是空白画布且不再联网
 */
function toCacheableLyric(raw: unknown): RawLyric | null {
    const lyric = normalizeRawLyric(raw);
    return parseNormalizedLyric(lyric).lines.length === 0 ? null : lyric;
}

function parseNormalizedLyric(lyric: RawLyric): ParseLyricResult {
    try {
        if (!lyric.lines) {
            return parseLyric(lyric.rawLrc ?? '', {
                translation: lyric.translation,
                romanization: lyric.romanization,
            });
        }
        const rawLines = lyric.lines;
        const lines = rawLines.map(toLyricLine);
        for (const role of COMPANION_ROLES) {
            const topLevel = lyric[role]?.trim();
            if (topLevel && !lines.some(line => line[role] !== undefined)) {
                mergeTopLevelText(lines, rawLines, topLevel, role);
            }
        }
        // 结构化歌词的时间已是最终值（协议要求插件先算好偏移），没有 LRC 头部标签可读
        return { lines, meta: {}, timed: true, sourceLines: lines.length };
    } catch {
        // 归一后的数据不该让解析抛错；真出了意外也只当无词，不让异常冒到界面
        return { lines: [], meta: {}, timed: false, sourceLines: 0 };
    }
}

// —— 校验降级 ——

/** 校验 lines；整体不可用（不是数组、行数超限、字数超出总预算、没有一行有效）返回 undefined */
function validateLines(value: unknown): RawLyricLine[] | undefined {
    if (!Array.isArray(value)) {
        return undefined;
    }
    // 长度只读一次、按下标取，不走迭代器：数组若是 Proxy，也没法让这里一直读下去
    const items: unknown[] = value;
    const count = items.length;
    if (!(count <= MAX_LINES)) {
        return undefined;
    }
    const usage: TextUsage = { segments: 0, length: 0 };
    const lines: RawLyricLine[] = [];
    for (let i = 0; i < count; i += 1) {
        const line = validateLine(items[i], usage);
        if (usage.length > MAX_TOTAL_TEXT_LENGTH) {
            return undefined;
        }
        if (line) {
            lines.push(line);
        }
    }
    if (lines.length === 0) {
        return undefined;
    }
    if (usage.segments > MAX_TOTAL_SEGMENTS) {
        lines.forEach(dropSegments);
    }
    // 引擎的 sort 是稳定的：start 相同的行（对唱、叠句）保持插件给的先后
    return lines.sort((a, b) => a.start - b.start);
}

/**
 * 校验一行；不是对象、start 不合法、原文降级后没有可显示的文字时返回 null
 * 区间与先后一律拿插件给的原值比，比完再取整——先取整再比，会把「差不到 1 毫秒的越界」放过去
 */
function validateLine(value: unknown, usage: TextUsage): RawLyricLine | null {
    if (!isRecord(value)) {
        return null;
    }
    const rawStart = value.start;
    if (!isStartTime(rawStart)) {
        return null;
    }
    const rawEnd = toKnownEnd(value.end, rawStart);
    const original = validateText(value.original, rawStart, rawEnd, usage);
    if (original === undefined) {
        return null;
    }
    const start = roundMs(rawStart);
    const line: RawLyricLine = { start, original };
    const end = roundEnd(rawEnd, start);
    if (end !== undefined) {
        line.end = end;
    }
    for (const role of COMPANION_ROLES) {
        const text = validateText(value[role], rawStart, rawEnd, usage);
        if (text !== undefined) {
            line[role] = text;
        }
    }
    const voice = value.voice;
    if (
        typeof voice === 'string' &&
        voice.length > 0 &&
        voice.length <= MAX_VOICE_LENGTH
    ) {
        line.voice = voice;
    }
    if (value.isBackground === true) {
        line.isBackground = true;
    }
    return line;
}

/**
 * 校验一段文本（原文 / 译文 / 音译共用）；lineStart / lineEnd 是所在行的原值
 * 形状不对、超长或没有可显示的文字 → undefined（去掉这段文本）；片段时间不合规 → 降级为拼接后的字符串
 */
function validateText(
    value: unknown,
    lineStart: number,
    lineEnd: number | undefined,
    usage: TextUsage,
): RawLyricText | undefined {
    if (typeof value === 'string') {
        if (value.length > MAX_TEXT_LENGTH || value.trim() === '') {
            return undefined;
        }
        usage.length += value.length;
        return value;
    }
    if (!Array.isArray(value)) {
        return undefined;
    }
    const items: unknown[] = value;
    const count = items.length;
    if (!(count <= MAX_SEGMENTS)) {
        return undefined;
    }
    const segments: RawLyricSegment[] = [];
    let text = '';
    // 整首的片段预算已经用完时，后面的文本不必再留片段（收尾时前面的也会一并降级）
    let keepSegments = usage.segments <= MAX_TOTAL_SEGMENTS;
    // 片段不能早于所在行的开始，也不能早于前一个片段
    let earliestStart = lineStart;
    for (let i = 0; i < count; i += 1) {
        const item = items[i];
        if (!isRecord(item)) {
            return undefined;
        }
        const segmentText = item.text;
        if (typeof segmentText !== 'string') {
            return undefined;
        }
        // 空片段不显示也不参与时间校验
        if (segmentText === '') {
            continue;
        }
        text += segmentText;
        if (text.length > MAX_TEXT_LENGTH) {
            return undefined;
        }
        if (!keepSegments) {
            continue;
        }
        const rawStart = item.start;
        if (
            !isStartTime(rawStart) ||
            rawStart < earliestStart ||
            (lineEnd !== undefined && rawStart > lineEnd)
        ) {
            keepSegments = false;
            continue;
        }
        earliestStart = rawStart;
        const start = roundMs(rawStart);
        const end = roundEnd(toKnownEnd(item.end, rawStart), start);
        segments.push(
            end === undefined
                ? { start, text: segmentText }
                : { start, end, text: segmentText },
        );
    }
    if (text.trim() === '') {
        return undefined;
    }
    usage.length += text.length;
    if (!keepSegments) {
        return text;
    }
    usage.segments += segments.length;
    return segments;
}

/** 把一行里带片段的文本都降成字符串（整首片段数超出总预算时用） */
function dropSegments(line: RawLyricLine): void {
    for (const field of TEXT_FIELDS) {
        const text = line[field];
        if (Array.isArray(text)) {
            line[field] = text.map(segment => segment.text).join('');
        }
    }
}

/** 开始时刻的原值是否合法：非负有限数 */
function isStartTime(value: unknown): value is number {
    return isFiniteNumber(value) && value >= 0;
}

/** 结束时刻的原值：有限数且不早于开始时刻的原值；否则视为未知 */
function toKnownEnd(value: unknown, rawStart: number): number | undefined {
    return isFiniteNumber(value) && value >= rawStart ? value : undefined;
}

/** 四舍五入到整数毫秒；`|| 0` 把 -0 归成 0 */
function roundMs(value: number): number {
    return Math.round(value) || 0;
}

/** 结束时刻取整；取整后若早于取整后的开始时刻，同样视为未知 */
function roundEnd(
    rawEnd: number | undefined,
    start: number,
): number | undefined {
    if (rawEnd === undefined) {
        return undefined;
    }
    const end = roundMs(rawEnd);
    return end < start ? undefined : end;
}

// —— 协议行 → 内部歌词行 ——

function toLyricLine(raw: RawLyricLine, index: number): LyricLine {
    const line: LyricLine = { time: raw.start / 1000, text: '', index };
    if (raw.end !== undefined) {
        line.end = raw.end / 1000;
    }
    applyText(line, 'text', raw.original);
    if (raw.translation !== undefined) {
        applyText(line, 'translation', raw.translation);
    }
    if (raw.romanization !== undefined) {
        applyText(line, 'romanization', raw.romanization);
    }
    if (raw.isBackground) {
        line.isBackground = true;
    }
    if (raw.voice !== undefined) {
        line.voice = raw.voice;
    }
    return line;
}

/** 写入一类文本：整行字符串恒有；来源是片段数组时再附上片段 */
function applyText(line: LyricLine, role: TextRole, text: RawLyricText): void {
    if (typeof text === 'string') {
        line[role] = text;
        return;
    }
    line[role] = text.map(segment => segment.text).join('');
    line[SEGMENTS_FIELD[role]] = text.map(toLyricSegment);
}

function toLyricSegment(raw: RawLyricSegment): LyricSegment {
    const segment: LyricSegment = { time: raw.start / 1000, text: raw.text };
    if (raw.end !== undefined) {
        segment.end = raw.end / 1000;
    }
    return segment;
}

// —— 顶层译文 / 音译合进结构化行 ——

/**
 * 把顶层的译文 / 音译字符串配到结构化行上（背景行不参与）
 *
 * 顶层有时间轴：每个结构化行取开始时刻最接近的顶层行，差值不超过容差；一个顶层行最多用一次，
 * 按差值从小到大贪心分配，差值相同时排在前面的结构化行先挑，配不上的行就没有这类文本。
 * 顶层是纯文本：按行序号逐行配，与行级路径的纯文本配对规则一致
 */
function mergeTopLevelText(
    lines: LyricLine[],
    rawLines: RawLyricLine[],
    topLevel: string,
    role: CompanionRole,
): void {
    // 匹配用协议里的整数毫秒，不拿换算成秒之后的浮点数比
    const targets: { line: LyricLine; start: number }[] = [];
    lines.forEach((line, index) => {
        const raw = rawLines[index];
        if (raw && !line.isBackground) {
            targets.push({ line, start: raw.start });
        }
    });
    const decoded = decodeLyric(topLevel);
    if (!decoded.timed) {
        decoded.lines.forEach((source, ordinal) => {
            const target = targets[ordinal];
            if (target && source.text) {
                target.line[role] = source.text;
            }
        });
        return;
    }
    // 顶层行按开始时刻（整数毫秒）归组：同一时刻的多行按原先后排队，用掉队头就往后挪。
    // 只有时间戳、没有文字的顶层行没东西可配，不进队
    const queues = new Map<number, { texts: string[]; next: number }>();
    let unused = 0;
    for (const source of decoded.lines) {
        if (source.text === '') {
            continue;
        }
        const start = Math.round(source.time * 1000);
        const queue = queues.get(start);
        if (queue) {
            queue.texts.push(source.text);
        } else {
            queues.set(start, { texts: [source.text], next: 0 });
        }
        unused += 1;
    }
    const take = (start: number): string | undefined => {
        const queue = queues.get(start);
        if (!queue || queue.next >= queue.texts.length) {
            return undefined;
        }
        const text = queue.texts[queue.next];
        queue.next += 1;
        return text;
    };
    // 差值从 0 到容差逐档消费：每一档里结构化行按先后去取恰好差这么多的顶层行（先早的一侧、后晚的一侧）。
    // 等价于「把所有候选对按差值升序贪心」，但不把候选对摆出来——同一时刻挤着几千行时那是行数的平方。
    // 工作量上限是（容差档数 × 行数）
    let pending = targets;
    for (
        let gap = 0;
        gap <= TOP_LEVEL_MATCH_TOLERANCE_MS && pending.length > 0 && unused > 0;
        gap += 1
    ) {
        const unmatched: typeof pending = [];
        for (const target of pending) {
            const text =
                take(target.start - gap) ??
                (gap > 0 ? take(target.start + gap) : undefined);
            if (text === undefined) {
                unmatched.push(target);
                continue;
            }
            target.line[role] = text;
            unused -= 1;
        }
        pending = unmatched;
    }
}

export { normalizeRawLyric, parseRawLyric, toCacheableLyric };
