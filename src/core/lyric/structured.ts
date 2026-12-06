/**
 * 结构化歌词（插件协议的 `lines`，可带逐字时间）：校验降级、选源、合并顶层译文 / 音译，产出内部歌词行
 *
 * 来源是不可信输入（插件返回、缓存读回），一律先归一再用。校验的原则是**不修复，只降级**：
 * 片段数组 → 字符串 → 去掉这段文本 → 去掉这一行 → 放弃 `lines`。放弃之后完全走旧路径
 * （`rawLrc` + `translation` + `romanization` 交给 parser），所以只给行级文本的插件结果不变
 *
 * 协议里的时间是毫秒，内部歌词行沿用秒；换算只在本文件做一次
 */
import { isFiniteNumber, isNonEmptyString, isRecord } from '@/utils/guards';

import { decodeLyric, parseLyric } from './parser';

import type { ParseLyricResult } from './types';
import type {
    LyricLine,
    LyricSegment,
    RawLyric,
    RawLyricLine,
    RawLyricSegment,
    RawLyricText,
} from '@/types';

/** 能由顶层字符串补进结构化行的两类文本 */
type CompanionRole = 'translation' | 'romanization';

/** 一行里三类文本各自的整行字段，以及对应的片段字段 */
type TextRole = 'text' | CompanionRole;

/** 行数上限：超过即放弃 lines。正常歌词几十到几百行，这道闸拦的是插件误把别的数据塞进来 */
const MAX_LINES = 3000;
/** 单段文本的片段数上限：超过即去掉这段文本 */
const MAX_SEGMENTS = 300;
/** 顶层带时间轴的译文 / 音译配到结构化行上时，两边开始时刻最多差这么多 */
const TOP_LEVEL_MATCH_TOLERANCE_MS = 300;

const COMPANION_ROLES: readonly CompanionRole[] = [
    'translation',
    'romanization',
];

const SEGMENTS_FIELD = {
    text: 'textSegments',
    translation: 'translationSegments',
    romanization: 'romanizationSegments',
} as const satisfies Record<TextRole, keyof LyricLine>;

/**
 * 把一份歌词来源归一成协议对象：只留认识的字段，类型不对的字段去掉，`lines` 按校验表降级
 * 结果只含纯数据、可直接 JSON 落盘；对已归一的对象再调一次结果不变
 */
function normalizeRawLyric(raw: unknown): RawLyric {
    const source = isRecord(raw) ? raw : {};
    const lyric: RawLyric = {};
    if (typeof source.rawLrc === 'string') {
        lyric.rawLrc = source.rawLrc;
    }
    if (typeof source.translation === 'string') {
        lyric.translation = source.translation;
    }
    if (typeof source.romanization === 'string') {
        lyric.romanization = source.romanization;
    }
    const lines = validateLines(source.lines);
    if (lines) {
        lyric.lines = lines;
    }
    return lyric;
}

/**
 * 解析一份歌词来源：`lines` 有效时原文取自它，否则走 parser 的行级路径
 * 译文、音译各自判断：`lines` 里有任意一行带了就只用行内的，一行都没带才把顶层同名字符串合进来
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
}

// —— 校验降级 ——

/** 校验 lines；整体不可用（不是数组、行数超限、没有一行有效）返回 undefined */
function validateLines(value: unknown): RawLyricLine[] | undefined {
    if (!Array.isArray(value) || value.length > MAX_LINES) {
        return undefined;
    }
    const lines: RawLyricLine[] = [];
    for (const item of value) {
        const line = validateLine(item);
        if (line) {
            lines.push(line);
        }
    }
    if (lines.length === 0) {
        return undefined;
    }
    // 引擎的 sort 是稳定的：start 相同的行（对唱、叠句）保持插件给的先后
    return lines.sort((a, b) => a.start - b.start);
}

/** 校验一行；不是对象、start 不合法、原文降级后没有可显示的文字时返回 null */
function validateLine(value: unknown): RawLyricLine | null {
    if (!isRecord(value)) {
        return null;
    }
    const start = toStartMs(value.start);
    if (start === undefined) {
        return null;
    }
    const end = toEndMs(value.end, start);
    const original = validateText(value.original, start, end);
    if (original === undefined) {
        return null;
    }
    const line: RawLyricLine = { start, original };
    if (end !== undefined) {
        line.end = end;
    }
    for (const role of COMPANION_ROLES) {
        const text = validateText(value[role], start, end);
        if (text !== undefined) {
            line[role] = text;
        }
    }
    if (isNonEmptyString(value.voice)) {
        line.voice = value.voice;
    }
    if (value.isBackground === true) {
        line.isBackground = true;
    }
    return line;
}

/**
 * 校验一段文本（原文 / 译文 / 音译共用）
 * 形状不对或没有可显示的文字 → undefined（去掉这段文本）；片段时间不合规 → 降级为拼接后的字符串
 */
function validateText(
    value: unknown,
    lineStart: number,
    lineEnd: number | undefined,
): RawLyricText | undefined {
    if (typeof value === 'string') {
        return value.trim() === '' ? undefined : value;
    }
    if (!Array.isArray(value) || value.length > MAX_SEGMENTS) {
        return undefined;
    }
    const segments: RawLyricSegment[] = [];
    let text = '';
    let timingValid = true;
    // 片段不能早于所在行的开始，也不能早于前一个片段
    let earliestStart = lineStart;
    for (const item of value) {
        if (!isRecord(item) || typeof item.text !== 'string') {
            return undefined;
        }
        // 空片段不显示也不参与时间校验
        if (item.text === '') {
            continue;
        }
        text += item.text;
        if (!timingValid) {
            continue;
        }
        const start = toStartMs(item.start);
        if (
            start === undefined ||
            start < earliestStart ||
            (lineEnd !== undefined && start > lineEnd)
        ) {
            timingValid = false;
            continue;
        }
        earliestStart = start;
        const end = toEndMs(item.end, start);
        segments.push(
            end === undefined
                ? { start, text: item.text }
                : { start, end, text: item.text },
        );
    }
    if (text.trim() === '') {
        return undefined;
    }
    return timingValid ? segments : text;
}

/** 开始时刻：非负有限数，四舍五入到整数毫秒；否则 undefined */
function toStartMs(value: unknown): number | undefined {
    return isFiniteNumber(value) && value >= 0 ? Math.round(value) : undefined;
}

/** 结束时刻：有限数且不早于开始时刻，四舍五入到整数毫秒；否则视为未知 */
function toEndMs(value: unknown, start: number): number | undefined {
    if (!isFiniteNumber(value)) {
        return undefined;
    }
    const end = Math.round(value);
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
 * 按差值从小到大贪心分配，配不上的行就没有这类文本。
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
    // 只有时间戳、没有文字的顶层行没东西可配
    const sources = decoded.lines
        .filter(source => source.text !== '')
        .map(source => ({
            start: Math.round(source.time * 1000),
            text: source.text,
        }));
    // 两边都按时间升序：窗口下界只会往后挪，候选对的数量与行数同阶
    const candidates: { target: number; source: number; gap: number }[] = [];
    let windowStart = 0;
    targets.forEach((target, targetIndex) => {
        const earliest = target.start - TOP_LEVEL_MATCH_TOLERANCE_MS;
        const latest = target.start + TOP_LEVEL_MATCH_TOLERANCE_MS;
        while (
            windowStart < sources.length &&
            (sources[windowStart]?.start ?? Infinity) < earliest
        ) {
            windowStart += 1;
        }
        for (let i = windowStart; i < sources.length; i += 1) {
            const sourceStart = sources[i]?.start ?? Infinity;
            if (sourceStart > latest) {
                break;
            }
            candidates.push({
                target: targetIndex,
                source: i,
                gap: Math.abs(sourceStart - target.start),
            });
        }
    });
    // 稳定排序：差值相同的保持「结构化行在前的先挑」
    candidates.sort((a, b) => a.gap - b.gap);
    const matchedTargets = new Set<number>();
    const usedSources = new Set<number>();
    for (const { target, source } of candidates) {
        const text = sources[source]?.text;
        const line = targets[target]?.line;
        if (
            !text ||
            !line ||
            matchedTargets.has(target) ||
            usedSources.has(source)
        ) {
            continue;
        }
        matchedTargets.add(target);
        usedSources.add(source);
        line[role] = text;
    }
}

export { normalizeRawLyric, parseRawLyric, toCacheableLyric };
