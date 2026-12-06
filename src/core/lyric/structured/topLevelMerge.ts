/**
 * 把顶层的译文 / 音译字符串（行级 LRC 或纯文本）配到结构化歌词行上
 * 只在 `lines` 里没有任何一行自带这类文本时才用得到
 */
import { decodeLyric } from '../parser';

import { MAX_TEXT_LENGTH } from './validation';

import type { CompanionRole } from '../types';
import type { LyricLine, RawLyricLine } from '@/types';

/** 顶层带时间轴的译文 / 音译配到结构化行上时，两边开始时刻最多差这么多 */
const TOP_LEVEL_MATCH_TOLERANCE_MS = 300;

/** 行分隔符：CR / LF，以及 U+2028 / U+2029（它们同样算一行的开头） */
const LINE_TERMINATOR = /[\r\n\u2028\u2029]/;
/** 纯文本顶层按行切分用的换行，与桌面端一致 */
const PLAIN_ROW_BREAK = /\r?\n/;
/** 一行开头的时间标签（只看写法，不管数值）；只用在切好的单行上，不带多行标志 */
const LEADING_TIME_TAG = /^\s*\[\d+:\d+(?::\d+)?(?:\.\d+)?\]/;

/**
 * 有没有哪一行以时间标签开头。顶层文本解析不出任何带时间的行、却有这种标签时，
 * 说明标签的数值溢出了：这份文本本意是带时间轴的，不能当纯文本按行序号配
 *
 * 先按行分隔符切开再逐行判，每个字符只看一遍。不能写成一条多行正则：
 * U+2028 / U+2029 既是行首又是空白，一长串这种字符会让每个行首都把后面的空白重扫一遍（平方级）
 */
function hasLeadingTimeTag(text: string): boolean {
    return text.split(LINE_TERMINATOR).some(row => LEADING_TIME_TAG.test(row));
}

/**
 * 把顶层的译文 / 音译字符串配到结构化行上（背景行不参与）
 *
 * 顶层有时间轴：每个结构化行取开始时刻最接近的顶层行，差值不超过容差；一个顶层行最多用一次，
 * 按差值从小到大贪心分配，差值相同时排在前面的结构化行先挑，配不上的行就没有这类文本。
 * 顶层是纯文本：按行序号逐行配。空行也占一个序号，对应的那一行没有这类文本——
 * 插件把每行的译文按行拼起来、没有译文的留空，就能逐行对上。整段首尾的空行不算，规则与桌面端一致
 *
 * 配进来的文字记在整首的字数预算上（budget.remaining，两类文本共用）：
 * 按分配的先后累计，遇到第一条放不下的，这一类就此停止合并。一行多时间戳会把同一句展开成很多行，
 * 不设这道闸，一小段顶层文本就能被放大成几百万字
 *
 * 单行超过 MAX_TEXT_LENGTH 的顶层文本与行内文本同一个上限：这一行当作配不上，
 * 不占预算、也不让这一类停止合并
 */
function mergeTopLevelText(
    lines: LyricLine[],
    rawLines: RawLyricLine[],
    topLevel: string,
    role: CompanionRole,
    budget: { remaining: number },
): void {
    // 匹配用协议里的整数毫秒，不拿换算成秒之后的浮点数比
    const targets: { line: LyricLine; start: number }[] = [];
    lines.forEach((line, index) => {
        const raw = rawLines[index];
        if (raw && !line.isBackground) {
            targets.push({ line, start: raw.start });
        }
    });
    /** 把一句配给一行；预算放不下时不配并返回 false */
    const assign = (line: LyricLine, text: string): boolean => {
        if (text.length > budget.remaining) {
            return false;
        }
        budget.remaining -= text.length;
        line[role] = text;
        return true;
    };
    const decoded = decodeLyric(topLevel);
    // 没解析出带时间的行、行首也没有时间标签，才是纯文本；
    // 有标签而数值全部溢出的，本意是带时间轴，按下面的时间匹配走（结果是一行都配不上）
    if (!decoded.timed && !hasLeadingTimeTag(topLevel)) {
        const rows = topLevel.trim().split(PLAIN_ROW_BREAK);
        for (let ordinal = 0; ordinal < rows.length; ordinal += 1) {
            const target = targets[ordinal];
            const text = rows[ordinal]?.trim();
            if (!target) {
                return;
            }
            // 空行、超长的一行照样占着它的行序号：对应的结构化行没有这类文本，后面的行不前移
            if (
                text &&
                text.length <= MAX_TEXT_LENGTH &&
                !assign(target.line, text)
            ) {
                return;
            }
        }
        return;
    }
    // 顶层行按开始时刻（整数毫秒）归组：同一时刻的多行按原先后排队，用掉队头就往后挪。
    // 不进队的：没解析出时间的（标签溢出）、时间超出安全整数的、只有时间戳没有文字的、文字超长的
    const queues = new Map<number, { texts: string[]; next: number }>();
    let unused = 0;
    for (const source of decoded.timed ? decoded.lines : []) {
        const start = Math.round(source.time * 1000);
        if (
            source.text === '' ||
            source.text.length > MAX_TEXT_LENGTH ||
            !Number.isSafeInteger(start)
        ) {
            continue;
        }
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
            if (!assign(target.line, text)) {
                return;
            }
            unused -= 1;
        }
        pending = unmatched;
    }
}

export { mergeTopLevelText };
