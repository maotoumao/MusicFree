/**
 * 交到用户手里的歌词文本（编辑器预填，以及由它保存下来的自定义词）：只给标准行级 LRC
 *
 * 逐字时间、音译、背景人声这些是插件协议里的结构，LRC 表达不了，也不该让用户在文本框里面对它们。
 * 来源是结构化歌词时，由解析出的歌词行（也就是界面上显示的那份）重新生成；本来就是行级文本的原样给
 */
import { normalizeRawLyric, parseRawLyric } from './structured';

import type { LyricText } from './types';
import type { LyricLine, ParsedLyric, RawLyric } from '@/types';

/** 某份歌词来源对应的行级文本；没有来源返回 null */
function toLyricText(raw: RawLyric | null): LyricText | null {
    if (!raw) {
        return null;
    }
    const lyric = normalizeRawLyric(raw);
    if (lyric.lines) {
        return formatLrc(parseRawLyric(lyric).lines);
    }
    return lyric.translation === undefined
        ? { rawLrc: lyric.rawLrc ?? '' }
        : { rawLrc: lyric.rawLrc ?? '', translation: lyric.translation };
}

/**
 * 带时间轴的歌词行 → 行级 LRC：每行一条 `[mm:ss.xx]正文`，译文另成一份、时间戳与正文逐行对齐
 * （两份都有时间轴时，解析按时间戳把译文配回正文）
 *
 * 不写进去的行：
 * - 背景人声。LRC 没有这个概念，写进去再读回来就成了普通行，会抢当前行
 * - 时间没法写成时间戳的行（负数、非有限、大到不是安全整数）
 *
 * 时间舍入到百分之一秒。舍入后时间戳相同的一组行（对唱、叠句的开始时刻相同）在组内逐行顺延 0.01 秒，
 * 否则按时间戳配译文时分不开、会拿到同一句。顺延不越过下一组原本的时间戳：挤不下的行停在最后一格，
 * 这几行的译文可能配错，但后面各行的时间不受牵连
 */
function formatLrc(lines: ParsedLyric): LyricText {
    const rows: { stamp: number; line: LyricLine }[] = [];
    for (const line of lines) {
        if (line.isBackground) {
            continue;
        }
        // 先回到整数毫秒再舍入，避开秒制浮点数乘 100 的误差
        const stamp = Math.round(Math.round(line.time * 1000) / 10);
        if (Number.isSafeInteger(stamp) && stamp >= 0) {
            rows.push({ stamp, line });
        }
    }
    const main: string[] = [];
    const translated: string[] = [];
    let groupStart = 0;
    while (groupStart < rows.length) {
        const base = rows[groupStart]?.stamp ?? 0;
        let groupEnd = groupStart + 1;
        while (rows[groupEnd]?.stamp === base) {
            groupEnd += 1;
        }
        // 组内最晚能用到下一组时间戳的前一格
        const latest = Math.max(base, (rows[groupEnd]?.stamp ?? Infinity) - 1);
        for (let i = groupStart; i < groupEnd; i += 1) {
            const line = rows[i]?.line;
            if (!line) {
                continue;
            }
            const tag = formatTimeTag(
                Math.min(base + (i - groupStart), latest),
            );
            main.push(`${tag}${line.text}`);
            if (line.translation) {
                translated.push(`${tag}${line.translation}`);
            }
        }
        groupStart = groupEnd;
    }
    const rawLrc = main.join('\n');
    return translated.length > 0
        ? { rawLrc, translation: translated.join('\n') }
        : { rawLrc };
}

/** 百分之一秒 → `[mm:ss.xx]`；超过 99 分钟时分钟位照实写长 */
function formatTimeTag(centiseconds: number): string {
    const minutes = Math.floor(centiseconds / 6000);
    const seconds = Math.floor((centiseconds % 6000) / 100);
    const fraction = centiseconds % 100;
    return `[${pad2(minutes)}:${pad2(seconds)}.${pad2(fraction)}]`;
}

function pad2(value: number): string {
    return String(value).padStart(2, '0');
}

export { formatLrc, toLyricText };
