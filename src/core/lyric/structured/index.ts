/**
 * 结构化歌词（插件协议的 `lines`，可带逐字时间）：校验降级、选源、合并顶层译文 / 音译，产出内部歌词行
 *
 * 来源是完全不可信的输入（插件返回、缓存读回），一律先归一再用，归一的规矩见 validation。
 * 校验的原则是**不修复，只降级**：片段数组 → 字符串 → 去掉这段文本 → 去掉这一行 → 放弃 `lines`。
 * 放弃之后完全走旧路径（`rawLrc` + `translation` + `romanization` 交给 parser），所以只给行级文本的插件结果不变
 *
 * 协议里的时间是毫秒，内部歌词行沿用秒；换算只在本文件做一次
 */
import { parseLyric } from '../parser';

import { mergeTopLevelText } from './topLevelMerge';
import {
    asRecord,
    COMPANION_ROLES,
    MAX_TOTAL_TEXT_LENGTH,
    readField,
    validateLines,
} from './validation';

import type { CompanionRole, ParseLyricResult } from '../types';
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

const SEGMENTS_FIELD = {
    text: 'textSegments',
    translation: 'translationSegments',
    romanization: 'romanizationSegments',
} as const satisfies Record<TextRole, keyof LyricLine>;

/**
 * 把一份歌词来源归一成协议对象：只留认识的字段，类型不对的字段去掉，`lines` 按校验表降级
 * - `lines` 有效时正文就是它，顶层 `rawLrc` 用不到，不读也不留
 * - 译文、音译读不到（getter 抛错）只当没有这一项；正文读不到——`lines` 不可用、读 `rawLrc` 又抛错——才是无词
 * 结果只含新建的纯数据、可直接 JSON 落盘；对已归一的对象再调一次结果不变。不抛错
 */
function normalizeRawLyric(raw: unknown): RawLyric {
    const lyric: RawLyric = {};
    const source = asRecord(raw);
    if (!source) {
        return lyric;
    }
    const lines = validateLines(readField(source, 'lines'));
    if (lines) {
        lyric.lines = lines;
    } else {
        let rawLrc: unknown;
        try {
            rawLrc = source.rawLrc;
        } catch {
            // 正文读不到：不拿译文顶上，按无词处理
            return {};
        }
        if (typeof rawLrc === 'string') {
            lyric.rawLrc = rawLrc;
        }
    }
    for (const role of COMPANION_ROLES) {
        const text = readField(source, role);
        if (typeof text === 'string') {
            lyric[role] = text;
        }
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
        // 行内文本已经用掉的字数；顶层合进来的接着记，两类文本共用剩下的额度
        const budget = {
            remaining:
                MAX_TOTAL_TEXT_LENGTH -
                lines.reduce(
                    (sum, line) =>
                        sum +
                        line.text.length +
                        (line.translation?.length ?? 0) +
                        (line.romanization?.length ?? 0),
                    0,
                ),
        };
        for (const role of COMPANION_ROLES) {
            const topLevel = lyric[role]?.trim();
            if (topLevel && !lines.some(line => line[role] !== undefined)) {
                mergeTopLevelText(lines, rawLines, topLevel, role, budget);
            }
        }
        // 结构化歌词的时间已是最终值（协议要求插件先算好偏移），没有 LRC 头部标签可读
        return { lines, meta: {}, timed: true, sourceLines: lines.length };
    } catch {
        // 归一后的数据不该让解析抛错；真出了意外也只当无词，不让异常冒到界面
        return { lines: [], meta: {}, timed: false, sourceLines: 0 };
    }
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

export { normalizeRawLyric, parseRawLyric, toCacheableLyric };
