/**
 * Equalizer APO 参数格式（AutoEq 的 ParametricEQ.txt）→ 音效包 manifest（契约 §4）
 * 只认 `Preamp:` 与 `Filter n: ON <类型> Fc .. Gain .. Q ..`；OFF 跳过；其它行一律忽略
 * 不支持 GraphicEQ（127 点）格式：那种文件没有 Filter 行，按无效处理
 *
 * 移动端 src/core/audioEffect/spec 与桌面端 src/common/audioEffect 按桌面端 Prettier 配置格式化后内容一致。
 * 本目录只允许纯 TS、零外部 import（只能 import 目录内文件），不依赖 RN / Node / DOM。
 */
import { sanitizeNode } from './chain';
import {
    APO_LIMITS,
    SUPPORTED_CHAIN_VERSION,
    SUPPORTED_PACK_FORMAT,
    TEXT_MAX,
} from './limits';

import type { EffectNode, EqBand, PackManifest } from './types';

type ParseApoResult =
    | { ok: true; manifest: PackManifest }
    | { ok: false; error: 'invalid' | 'tooLarge' };

/** 二阶巴特沃斯 Q：APO 里不带 Q 的 LP / HP / LS / HS 都按这个 */
const BUTTERWORTH_Q = Math.SQRT1_2;

/** APO 类型 → 频段滤波器；Q 缺省时用 defaultQ（undefined = 必须写 Q） */
const FILTER_TYPES: Record<
    string,
    { filter: EqBand['filter']; defaultQ?: number }
> = {
    PK: { filter: 'peaking' },
    LSC: { filter: 'lowshelf', defaultQ: BUTTERWORTH_Q },
    HSC: { filter: 'highshelf', defaultQ: BUTTERWORTH_Q },
    LS: { filter: 'lowshelf', defaultQ: BUTTERWORTH_Q },
    HS: { filter: 'highshelf', defaultQ: BUTTERWORTH_Q },
    LP: { filter: 'lowpass', defaultQ: BUTTERWORTH_Q },
    LPQ: { filter: 'lowpass', defaultQ: BUTTERWORTH_Q },
    HP: { filter: 'highpass', defaultQ: BUTTERWORTH_Q },
    HPQ: { filter: 'highpass', defaultQ: BUTTERWORTH_Q },
    NO: { filter: 'notch', defaultQ: BUTTERWORTH_Q },
};

// 整数部分与小数部分互斥地匹配，避免 `\d+\.?\d*` 这类写法在长数字串上回溯成 O(n²)
const NUMBER = '([-+]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][-+]?\\d+)?)';
const PREAMP_LINE = new RegExp(`^\\s*Preamp\\s*:\\s*${NUMBER}\\s*dB`, 'i');
const FILTER_LINE =
    /^\s*Filter\s*(?:\d+\s*)?:\s*(ON|OFF)\s+([A-Za-z]+)\b(.*)$/i;
const FC = new RegExp(`\\bFc\\s+${NUMBER}`, 'i');
const GAIN = new RegExp(`\\bGain\\s+${NUMBER}`, 'i');
const Q = new RegExp(`\\bQ\\s+${NUMBER}`, 'i');

function readNumber(pattern: RegExp, text: string): number | undefined {
    const match = pattern.exec(text);
    if (!match) {
        return undefined;
    }
    const value = Number(match[1]);
    return Number.isFinite(value) ? value : undefined;
}

/** 解析一行 Filter；不认识 / 缺字段返回 undefined（该行忽略），OFF 返回 null */
function parseFilterLine(line: string): EqBand | null | undefined {
    const match = FILTER_LINE.exec(line);
    if (!match) {
        return undefined;
    }
    if (match[1]!.toUpperCase() === 'OFF') {
        return null;
    }
    const key = match[2]!.toUpperCase();
    const type = Object.prototype.hasOwnProperty.call(FILTER_TYPES, key)
        ? FILTER_TYPES[key]
        : undefined;
    if (!type) {
        return undefined;
    }
    const rest = match[3]!;
    const freq = readNumber(FC, rest);
    const q = readNumber(Q, rest) ?? type.defaultQ;
    const gain = readNumber(GAIN, rest) ?? 0;
    if (freq === undefined || q === undefined) {
        return undefined;
    }
    return { filter: type.filter, freq, q, gain };
}

/**
 * APO 文本 → 只含一个 kind: 'eq' 预设的 manifest
 * id / name 由调用方给（APO 文本里没有）：id 建议用 packId.ts 的 apoPackId(text)，name 用文件名
 */
function parseApo(
    text: string,
    pack: { id: string; name: string },
): ParseApoResult {
    if (typeof text !== 'string') {
        return { ok: false, error: 'invalid' };
    }
    if (text.length > APO_LIMITS.bytes) {
        return { ok: false, error: 'tooLarge' };
    }
    const lines = text.split(/\r\n|\r|\n/);
    if (lines.length > APO_LIMITS.lines) {
        return { ok: false, error: 'tooLarge' };
    }
    let preamp = 0;
    const bands: EqBand[] = [];
    for (const line of lines) {
        const pre = PREAMP_LINE.exec(line);
        if (pre) {
            const value = Number(pre[1]);
            if (Number.isFinite(value)) {
                // APO 里多条 Preamp 是累加的
                preamp += value;
            }
            continue;
        }
        const band = parseFilterLine(line);
        if (band) {
            bands.push(band);
            if (bands.length > APO_LIMITS.filters) {
                return { ok: false, error: 'invalid' };
            }
        }
    }
    if (bands.length === 0) {
        return { ok: false, error: 'invalid' };
    }
    const rawNodes: unknown[] = [];
    if (preamp !== 0) {
        rawNodes.push({ id: 'preamp', type: 'gain', db: preamp });
    }
    rawNodes.push({ id: 'eq', type: 'eq', bands });
    // 复用链校验做夹紧（频率 / Q / 增益越界）
    const nodes: EffectNode[] = [];
    for (const raw of rawNodes) {
        const result = sanitizeNode(raw);
        if (result.ok === false) {
            return { ok: false, error: 'invalid' };
        }
        nodes.push(result.node);
    }
    const name = pack.name.trim().slice(0, TEXT_MAX.name) || pack.id;
    return {
        ok: true,
        manifest: {
            format: SUPPORTED_PACK_FORMAT,
            id: pack.id,
            name,
            chainVersion: SUPPORTED_CHAIN_VERSION,
            presets: [{ id: 'eq', name, kind: 'eq', nodes, knobs: [] }],
        },
    };
}

export { parseApo };
export type { ParseApoResult };
