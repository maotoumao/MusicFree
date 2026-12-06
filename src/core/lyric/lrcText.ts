/**
 * 交到用户手里的歌词文本（编辑器预填，以及由它保存下来的自定义词）：只给标准行级 LRC
 *
 * 逐字时间、音译、背景人声这些是插件协议里的结构，LRC 表达不了，也不该让用户在文本框里面对它们。
 * 来源是结构化歌词时，由解析出的歌词行（也就是界面上显示的那份）重新生成；本来就是行级文本的原样给
 */
import { normalizeRawLyric, parseRawLyric } from './structured';

import type { LyricText } from './types';
import type { ParsedLyric, RawLyric } from '@/types';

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
 * 时间舍入到百分之一秒。舍入后撞上前一行时间戳的行（对唱、叠句的开始时刻相同）顺延 0.01 秒：
 * 时间戳相同的行在按时间戳配译文时分不开，会拿到同一句
 */
function formatLrc(lines: ParsedLyric): LyricText {
    const main: string[] = [];
    const translated: string[] = [];
    let previous = -1;
    for (const line of lines) {
        // 先回到整数毫秒再舍入，避开秒制浮点数乘 100 的误差
        let centiseconds = Math.round(Math.round(line.time * 1000) / 10);
        if (centiseconds <= previous) {
            centiseconds = previous + 1;
        }
        previous = centiseconds;
        const tag = formatTimeTag(centiseconds);
        main.push(`${tag}${line.text}`);
        if (line.translation) {
            translated.push(`${tag}${line.translation}`);
        }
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
