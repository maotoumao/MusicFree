/**
 * 音效链校验：把不可信的原始对象变成合法的 EffectNode / EffectChain（契约 §1）
 * 规则：越界夹紧；缺失补默认；类型错 / 非有限数 → 该节点无效；未知字段忽略
 * 只读需要的字段、长度先判再遍历，复杂度与输入线性；getter 抛错按无效处理
 *
 * 移动端 src/core/audioEffect/spec 与桌面端 src/common/audioEffect 按桌面端 Prettier 配置格式化后内容一致。
 * 本目录只允许纯 TS、零外部 import（只能 import 目录内文件），不依赖 RN / Node / DOM。
 */
import {
    BUILTIN_NODE,
    EQ_BAND_RANGE,
    EQ_FILTERS,
    ID_PATTERN,
    IR_PATH_MAX,
    MAX_CHAIN_NODES,
    MAX_CONVOLVERS,
    MAX_EQ_BANDS,
    NODE_ID_MAX,
    NODE_PARAMS,
    SUPPORTED_CHAIN_VERSION,
} from './limits';

import type { ParamRange } from './limits';
import type { EffectChain, EffectNode, EqBand, EqFilter } from './types';

type NodeSanitizeResult =
    | { ok: true; node: EffectNode }
    | { ok: false; reason: 'unknownType' | 'invalid' };

/** 整链校验时节点被丢弃的原因；index = -1 表示整链层面的问题 */
type ChainDropReason =
    | 'unknownType'
    | 'invalid'
    | 'duplicateId'
    | 'overLimit'
    | 'unsupportedVersion';

interface ChainDrop {
    index: number;
    reason: ChainDropReason;
}

/** 节点类型非法时抛出，sanitizeNode 统一接住转成 invalid */
class InvalidNode extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clamp(value: number, min: number, max: number): number {
    return value < min ? min : value > max ? max : value;
}

/** 数值参数：缺失 → 默认；非数 / 非有限 → 抛 InvalidNode；越界夹紧 */
function readNumber(
    raw: Record<string, unknown>,
    key: string,
    range: ParamRange,
): number {
    const value = raw[key];
    if (value === undefined) {
        return range.default;
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new InvalidNode();
    }
    return clamp(value, range.min, range.max);
}

function readBoolean(
    raw: Record<string, unknown>,
    key: string,
    fallback: boolean,
): boolean {
    const value = raw[key];
    if (value === undefined) {
        return fallback;
    }
    if (typeof value !== 'boolean') {
        throw new InvalidNode();
    }
    return value;
}

/** 必填有限数（eq 的 freq / q），缺失同样无效 */
function readRequiredNumber(
    raw: Record<string, unknown>,
    key: string,
    min: number,
    max: number,
): number {
    const value = raw[key];
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new InvalidNode();
    }
    return clamp(value, min, max);
}

function isEqFilter(value: unknown): value is EqFilter {
    return (
        typeof value === 'string' &&
        (EQ_FILTERS as readonly string[]).includes(value)
    );
}

function readBand(raw: unknown): EqBand {
    if (!isRecord(raw) || !isEqFilter(raw.filter)) {
        throw new InvalidNode();
    }
    return {
        filter: raw.filter,
        freq: readRequiredNumber(
            raw,
            'freq',
            EQ_BAND_RANGE.freq.min,
            EQ_BAND_RANGE.freq.max,
        ),
        q: readRequiredNumber(
            raw,
            'q',
            EQ_BAND_RANGE.q.min,
            EQ_BAND_RANGE.q.max,
        ),
        gain: readNumber(raw, 'gain', EQ_BAND_RANGE.gain),
    };
}

function readBands(raw: unknown): EqBand[] {
    if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_EQ_BANDS) {
        throw new InvalidNode();
    }
    const bands: EqBand[] = [];
    for (let i = 0; i < raw.length; i += 1) {
        bands.push(readBand(raw[i]));
    }
    return bands;
}

/** 按参数表读出一组数值参数 */
function readParams<T extends Record<string, ParamRange>>(
    raw: Record<string, unknown>,
    table: T,
): { [K in keyof T]: number } {
    const out = {} as { [K in keyof T]: number };
    for (const key of Object.keys(table) as (keyof T & string)[]) {
        out[key] = readNumber(raw, key, table[key] as ParamRange);
    }
    return out;
}

function readIr(raw: Record<string, unknown>): string {
    const ir = raw.ir;
    if (typeof ir !== 'string' || ir.length < 1 || ir.length > IR_PATH_MAX) {
        throw new InvalidNode();
    }
    return ir;
}

/** builtin 旋钮：名字 → 有限数的小对象；缺省为空；名字或值不合法 → 节点无效 */
function readBuiltinKnobs(raw: unknown): Record<string, number> {
    if (raw === undefined) {
        return {};
    }
    if (!isRecord(raw)) {
        throw new InvalidNode();
    }
    const keys = Object.keys(raw);
    if (keys.length > BUILTIN_NODE.maxKnobs) {
        throw new InvalidNode();
    }
    const entries: [string, number][] = [];
    for (const key of keys) {
        const value = raw[key];
        if (
            !isBuiltinKnobName(key) ||
            typeof value !== 'number' ||
            !Number.isFinite(value)
        ) {
            throw new InvalidNode();
        }
        entries.push([key, value]);
    }
    // fromEntries 按数据属性写入：名为 __proto__ 的旋钮也不会改到原型
    return Object.fromEntries(entries);
}

function isBuiltinKnobName(name: string): boolean {
    return (
        name.length >= 1 &&
        name.length <= BUILTIN_NODE.knobNameMax &&
        ID_PATTERN.test(name)
    );
}

/** 校验单个节点；未知 type 与其他无效分开报，供 manifest 按 chainVersion 区分原因 */
function sanitizeNode(raw: unknown): NodeSanitizeResult {
    try {
        if (!isRecord(raw)) {
            return { ok: false, reason: 'invalid' };
        }
        const { id, type } = raw;
        if (
            typeof id !== 'string' ||
            id.length < 1 ||
            id.length > NODE_ID_MAX
        ) {
            return { ok: false, reason: 'invalid' };
        }
        if (typeof type !== 'string') {
            return { ok: false, reason: 'invalid' };
        }
        const bypass = readBoolean(raw, 'bypass', false);
        switch (type) {
            case 'gain':
                return {
                    ok: true,
                    node: {
                        id,
                        type,
                        bypass,
                        ...readParams(raw, NODE_PARAMS.gain),
                    },
                };
            case 'eq':
                return {
                    ok: true,
                    node: { id, type, bypass, bands: readBands(raw.bands) },
                };
            case 'stereo':
                return {
                    ok: true,
                    node: {
                        id,
                        type,
                        bypass,
                        ...readParams(raw, NODE_PARAMS.stereo),
                    },
                };
            case 'crossfeed':
                return {
                    ok: true,
                    node: {
                        id,
                        type,
                        bypass,
                        ...readParams(raw, NODE_PARAMS.crossfeed),
                    },
                };
            case 'compressor':
                return {
                    ok: true,
                    node: {
                        id,
                        type,
                        bypass,
                        ...readParams(raw, NODE_PARAMS.compressor),
                    },
                };
            case 'limiter':
                return {
                    ok: true,
                    node: {
                        id,
                        type,
                        bypass,
                        ...readParams(raw, NODE_PARAMS.limiter),
                    },
                };
            case 'reverb':
                return {
                    ok: true,
                    node: {
                        id,
                        type,
                        bypass,
                        ...readParams(raw, NODE_PARAMS.reverb),
                    },
                };
            case 'convolver':
                return {
                    ok: true,
                    node: {
                        id,
                        type,
                        bypass,
                        ir: readIr(raw),
                        ...readParams(raw, NODE_PARAMS.convolver),
                        normalize: readBoolean(raw, 'normalize', true),
                    },
                };
            case 'builtin':
                return {
                    ok: true,
                    node: {
                        id,
                        type,
                        bypass,
                        knobs: readBuiltinKnobs(raw.knobs),
                    },
                };
            default:
                return { ok: false, reason: 'unknownType' };
        }
    } catch {
        // InvalidNode 或 getter 抛错：一律按无效
        return { ok: false, reason: 'invalid' };
    }
}

function isPositiveInteger(value: unknown): value is number {
    return (
        typeof value === 'number' && Number.isSafeInteger(value) && value > 0
    );
}

/**
 * 校验整条链：版本须在 [1, SUPPORTED_CHAIN_VERSION]（链版本 = 引擎能力版本），否则整链为空；
 * 单个节点无效 / 未知 / id 重复 / 超出上限（节点数、convolver 数）→ 丢弃该节点，其余保留
 * （原生侧的容错语义，见设计 §3.4）
 */
function sanitizeChain(raw: unknown): {
    chain: EffectChain;
    dropped: ChainDrop[];
} {
    const empty: EffectChain = { version: SUPPORTED_CHAIN_VERSION, nodes: [] };
    let version: unknown;
    let rawNodes: unknown;
    try {
        if (!isRecord(raw)) {
            return {
                chain: empty,
                dropped: [{ index: -1, reason: 'invalid' }],
            };
        }
        version = raw.version;
        rawNodes = raw.nodes;
    } catch {
        return { chain: empty, dropped: [{ index: -1, reason: 'invalid' }] };
    }
    if (!isPositiveInteger(version)) {
        return { chain: empty, dropped: [{ index: -1, reason: 'invalid' }] };
    }
    if (version > SUPPORTED_CHAIN_VERSION) {
        return {
            chain: empty,
            dropped: [{ index: -1, reason: 'unsupportedVersion' }],
        };
    }
    if (!Array.isArray(rawNodes)) {
        return { chain: empty, dropped: [{ index: -1, reason: 'invalid' }] };
    }
    const nodes: EffectNode[] = [];
    const dropped: ChainDrop[] = [];
    const seen = new Set<string>();
    let convolvers = 0;
    const scan = Math.min(rawNodes.length, MAX_CHAIN_NODES);
    for (let i = 0; i < scan; i += 1) {
        let item: unknown;
        try {
            item = rawNodes[i];
        } catch {
            // 数组元素上的 getter 抛错
            dropped.push({ index: i, reason: 'invalid' });
            continue;
        }
        const result = sanitizeNode(item);
        if (result.ok === false) {
            dropped.push({ index: i, reason: result.reason });
        } else if (seen.has(result.node.id)) {
            dropped.push({ index: i, reason: 'duplicateId' });
        } else if (
            result.node.type === 'convolver' &&
            convolvers >= MAX_CONVOLVERS
        ) {
            dropped.push({ index: i, reason: 'overLimit' });
        } else {
            if (result.node.type === 'convolver') {
                convolvers += 1;
            }
            seen.add(result.node.id);
            nodes.push(result.node);
        }
    }
    if (rawNodes.length > MAX_CHAIN_NODES) {
        // 超出部分只记一条，不逐个遍历（输入可能是巨型数组）
        dropped.push({ index: MAX_CHAIN_NODES, reason: 'overLimit' });
    }
    return { chain: { version, nodes }, dropped };
}

/** 该节点类型的数值参数表；eq 返回 undefined（参数按频段寻址） */
function paramRangeOf(node: EffectNode, param: string): ParamRange | undefined {
    if (node.type === 'eq' || node.type === 'builtin') {
        return undefined;
    }
    const table = NODE_PARAMS[node.type] as Record<string, ParamRange>;
    return Object.prototype.hasOwnProperty.call(table, param)
        ? table[param]
        : undefined;
}

/** 解析 eq 的参数寻址 `bands.<i>.<gain|freq|q>`；不合法返回 undefined */
function parseBandParam(
    param: string,
): { index: number; field: 'gain' | 'freq' | 'q' } | undefined {
    const match = /^bands\.(\d{1,2})\.(gain|freq|q)$/.exec(param);
    if (!match) {
        return undefined;
    }
    return {
        index: Number(match[1]),
        field: match[2] as 'gain' | 'freq' | 'q',
    };
}

/** builtin 的参数寻址就是旋钮名（与引擎 fxSetParam 一致）；不合法返回 undefined */
function parseBuiltinKnobParam(param: string): string | undefined {
    return isBuiltinKnobName(param) ? param : undefined;
}

/** 参数寻址对这个节点是否有效（与 fxSetParam 同一套，契约 §1.1）；builtin 的旋钮名是否存在由引擎判 */
function isValidParamPath(node: EffectNode, param: string): boolean {
    if (node.type === 'builtin') {
        return parseBuiltinKnobParam(param) !== undefined;
    }
    if (node.type === 'eq') {
        const parsed = parseBandParam(param);
        return parsed !== undefined && parsed.index < node.bands.length;
    }
    return paramRangeOf(node, param) !== undefined;
}

/** 把值夹进该参数的范围；寻址无效返回 undefined */
function clampParamValue(
    node: EffectNode,
    param: string,
    value: number,
): number | undefined {
    if (!Number.isFinite(value)) {
        return undefined;
    }
    if (node.type === 'builtin') {
        // 范围只有引擎知道，原样交给它夹紧
        return parseBuiltinKnobParam(param) !== undefined ? value : undefined;
    }
    if (node.type === 'eq') {
        const parsed = parseBandParam(param);
        if (!parsed || parsed.index >= node.bands.length) {
            return undefined;
        }
        const range = EQ_BAND_RANGE[parsed.field];
        return clamp(value, range.min, range.max);
    }
    const range = paramRangeOf(node, param);
    return range ? clamp(value, range.min, range.max) : undefined;
}

/** 不可变地改一个参数（夹紧）；寻址无效 / 非有限数时原样返回 */
function setNodeParam<T extends EffectNode>(
    node: T,
    param: string,
    value: number,
): T {
    const clamped = clampParamValue(node, param, value);
    if (clamped === undefined) {
        return node;
    }
    if (node.type === 'builtin') {
        const knobs = Object.fromEntries([
            ...Object.entries(node.knobs),
            [parseBuiltinKnobParam(param)!, clamped],
        ]);
        return { ...node, knobs };
    }
    if (node.type === 'eq') {
        const parsed = parseBandParam(param)!;
        const bands = node.bands.map((band, i) =>
            i === parsed.index ? { ...band, [parsed.field]: clamped } : band,
        );
        return { ...node, bands };
    }
    return { ...node, [param]: clamped };
}

/** 读一个参数的当前值（寻址规则同 isValidParamPath）；不存在返回 undefined */
function readParam(node: EffectNode, param: string): number | undefined {
    if (node.type === 'builtin') {
        const name = parseBuiltinKnobParam(param);
        return name !== undefined &&
            Object.prototype.hasOwnProperty.call(node.knobs, name)
            ? node.knobs[name]
            : undefined;
    }
    if (node.type === 'eq') {
        const parsed = parseBandParam(param);
        const band = parsed ? node.bands[parsed.index] : undefined;
        return band && parsed ? band[parsed.field] : undefined;
    }
    if (paramRangeOf(node, param) === undefined) {
        return undefined;
    }
    const value = (node as unknown as Record<string, unknown>)[param];
    return typeof value === 'number' ? value : undefined;
}

export {
    clampParamValue,
    parseBuiltinKnobParam,
    isValidParamPath,
    readParam,
    sanitizeChain,
    sanitizeNode,
    setNodeParam,
};
export type { ChainDrop, ChainDropReason, NodeSanitizeResult };
