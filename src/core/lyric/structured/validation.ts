/**
 * 结构化歌词的校验降级：把插件给的 `lines` 收成可信的协议行，或者判它整体不可用
 *
 * 输入完全不可信：
 * - 只按已知字段、固定层数读取，不递归、不序列化原始对象；每个属性只读一次（getter 可能每次给不同的值）
 * - 读任何属性都可能抛错（getter、Proxy）：读不到就当这个字段没有，再按校验表处理——可选字段只丢它自己，
 *   必填字段丢所在的文本 / 行。全程不往外抛
 * - 体量有上限（行数、片段数、字数、扫描量），见下面的常量
 */
import { isFiniteNumber, isRecord } from '@/utils/guards';

import type { CompanionRole } from '../types';
import type { RawLyricLine, RawLyricSegment, RawLyricText } from '@/types';

/** 校验一份 lines 途中累计用掉的体量，用来对整首的总预算 */
interface TextUsage {
    /** 已保留的片段数 */
    segments: number;
    /** 已保留的文字长度（UTF-16 码元） */
    length: number;
    /** 已扫过的原始片段数：空片段、最后没留下的也算，量的是插件让宿主干了多少活 */
    scanned: number;
}

/** 确认过长度的数组：count 是校验过的原始整数，之后的比较与循环只用它，不再读 length */
interface BoundedArray {
    items: unknown[];
    count: number;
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
/**
 * 整首最多扫描的原始片段数：超过即放弃 lines
 * 空片段不留、也不占上面的预算，但扫它们同样花时间；这道闸封住「塞满空片段」的输入
 */
const MAX_SCANNED_SEGMENTS = 60_000;
/**
 * 单段文本的字数上限（UTF-16 码元）：超过即去掉这段文本。一句歌词到不了这么长
 * 顶层译文 / 音译合进来的单行也按它拦（见 topLevelMerge）
 */
const MAX_TEXT_LENGTH = 1000;
/**
 * 整首的字数总预算（三类文本合计）：行内文本超过即放弃 lines；
 * 顶层译文 / 音译合进来的文字也记在这本账上，放不下时那一类停止合并
 * 与手工编辑歌词的上限（正文、译文各十万）同一量级
 */
const MAX_TOTAL_TEXT_LENGTH = 300_000;
/** 演唱者标识的长度上限：它只用来比「相同 / 不同」，超长的视为没有 */
const MAX_VOICE_LENGTH = 100;

const TEXT_FIELDS = ['original', 'translation', 'romanization'] as const;

const COMPANION_ROLES: readonly CompanionRole[] = [
    'translation',
    'romanization',
];

/**
 * 校验 lines；整体不可用返回 undefined：不是数组、行数超限、字数或扫描量超出总预算、没有一行有效
 * 不抛错：正常情况下每一步读取都自己兜住了，最外层这道 catch 只是保险
 */
function validateLines(value: unknown): RawLyricLine[] | undefined {
    try {
        return validateLineItems(value);
    } catch {
        return undefined;
    }
}

function validateLineItems(value: unknown): RawLyricLine[] | undefined {
    const array = asBoundedArray(value, MAX_LINES);
    if (!array) {
        return undefined;
    }
    const usage: TextUsage = { segments: 0, length: 0, scanned: 0 };
    const lines: RawLyricLine[] = [];
    for (let i = 0; i < array.count; i += 1) {
        const line = validateLine(readItem(array.items, i), usage);
        if (
            usage.length > MAX_TOTAL_TEXT_LENGTH ||
            usage.scanned > MAX_SCANNED_SEGMENTS
        ) {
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
    // 全是背景行就等于没有主行：没有当前行可定位，给用户的 LRC 也会是空的。这时都当普通行
    if (lines.every(line => line.isBackground)) {
        for (const line of lines) {
            delete line.isBackground;
        }
    }
    // start 相同时主行排在背景行前面：数组顺序不承载信息，背景行要挂在同时开始的主行下面显示，
    // 而不是挂到上一句。同 start 有多条主行时挂在最后一条（即当前行）下面。
    // 引擎的 sort 是稳定的：同 start 的主行之间、背景行之间保持插件给的先后。
    // isBackground 经 validateLine 归一后只会是 true 或缺省
    return lines.sort(
        (a, b) =>
            a.start - b.start ||
            (a.isBackground ? 1 : 0) - (b.isBackground ? 1 : 0),
    );
}

/**
 * 校验一行；不是对象、start 不合法、原文降级后没有可显示的文字时返回 null
 * 区间与先后一律拿插件给的原值比，比完再取整——先取整再比，会把「差不到 1 毫秒的越界」放过去
 */
function validateLine(value: unknown, usage: TextUsage): RawLyricLine | null {
    const source = asRecord(value);
    if (!source) {
        return null;
    }
    const rawStart = readField(source, 'start');
    if (!isStartTime(rawStart)) {
        return null;
    }
    const rawEnd = toKnownEnd(readField(source, 'end'), rawStart);
    const original = validateText(
        readField(source, 'original'),
        rawStart,
        rawEnd,
        usage,
    );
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
        const text = validateText(
            readField(source, role),
            rawStart,
            rawEnd,
            usage,
        );
        if (text !== undefined) {
            line[role] = text;
        }
    }
    const voice = readField(source, 'voice');
    if (
        typeof voice === 'string' &&
        voice.length > 0 &&
        voice.length <= MAX_VOICE_LENGTH
    ) {
        line.voice = voice;
    }
    if (readField(source, 'isBackground') === true) {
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
    const array = asBoundedArray(value, MAX_SEGMENTS);
    if (!array) {
        return undefined;
    }
    const segments: RawLyricSegment[] = [];
    let text = '';
    // 整首的片段预算已经用完时，后面的文本不必再留片段（收尾时前面的也会一并降级）
    let keepSegments = usage.segments <= MAX_TOTAL_SEGMENTS;
    // 片段不能早于所在行的开始，也不能早于前一个片段
    let earliestStart = lineStart;
    for (let i = 0; i < array.count; i += 1) {
        usage.scanned += 1;
        const item = asRecord(readItem(array.items, i));
        if (!item) {
            return undefined;
        }
        const segmentText = readField(item, 'text');
        if (typeof segmentText !== 'string') {
            return undefined;
        }
        // 空片段不显示也不参与时间校验
        if (segmentText === '') {
            continue;
        }
        // 先看拼上去会不会超长，超了就不拼
        if (text.length + segmentText.length > MAX_TEXT_LENGTH) {
            return undefined;
        }
        text += segmentText;
        if (!keepSegments) {
            continue;
        }
        const rawStart = readField(item, 'start');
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
        const end = roundEnd(
            toKnownEnd(readField(item, 'end'), rawStart),
            start,
        );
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

// —— 读不可信对象 ——

/** 读一个属性；读取抛错（getter、Proxy）当作没有 */
function readField(source: Record<string, unknown>, key: string): unknown {
    try {
        return source[key];
    } catch {
        return undefined;
    }
}

/** 读数组的一项；读取抛错当作没有 */
function readItem(items: unknown[], index: number): unknown {
    try {
        return items[index];
    } catch {
        return undefined;
    }
}

/** 普通对象才返回；判定本身也可能抛错（已撤销的 Proxy），同样当作不是 */
function asRecord(value: unknown): Record<string, unknown> | undefined {
    try {
        return isRecord(value) ? value : undefined;
    } catch {
        return undefined;
    }
}

/**
 * 长度在 [0, max] 内的数组才返回，连同确认过的长度
 * length 只读这一次，而且必须是整数原始值：数组若是 Proxy，length 可以是每次转换都变大的对象，
 * 拿它直接比大小、当循环上界，既拦不住上限也停不下来
 */
function asBoundedArray(value: unknown, max: number): BoundedArray | undefined {
    try {
        if (!Array.isArray(value)) {
            return undefined;
        }
        const items: unknown[] = value;
        const count: unknown = items.length;
        return typeof count === 'number' &&
            Number.isInteger(count) &&
            count >= 0 &&
            count <= max
            ? { items, count }
            : undefined;
    } catch {
        return undefined;
    }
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

/** 毫秒时刻的原值是否在可用范围内：非负、不超过安全整数（再大就不是精确的毫秒数了） */
function isTimeMs(value: unknown): value is number {
    return (
        isFiniteNumber(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER
    );
}

/** 开始时刻的原值是否合法 */
function isStartTime(value: unknown): value is number {
    return isTimeMs(value);
}

/** 结束时刻的原值：在可用范围内且不早于开始时刻的原值；否则视为未知 */
function toKnownEnd(value: unknown, rawStart: number): number | undefined {
    return isTimeMs(value) && value >= rawStart ? value : undefined;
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

export {
    asRecord,
    COMPANION_ROLES,
    MAX_TEXT_LENGTH,
    MAX_TOTAL_TEXT_LENGTH,
    readField,
    validateLines,
};
