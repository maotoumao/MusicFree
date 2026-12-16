/**
 * .mfeffect manifest 校验与分类（契约 §5.1、§5.2）
 * 不认识的东西也可能是用户瞎写的：只有 format / chainVersion 明确声称更新的版本时才提示「可能需要更新 App」
 *
 * 移动端 src/core/audioEffect/spec 与桌面端 src/common/audioEffect 按桌面端 Prettier 配置格式化后内容一致。
 * 本目录只允许纯 TS、零外部 import（只能 import 目录内文件），不依赖 RN / Node / DOM。
 */
import {
    isValidParamPath,
    readParam,
    sanitizeNode,
    setNodeParam,
} from './chain';
import { parseBoundedJson } from './json';
import {
    ID_MAX,
    ID_PATTERN,
    IR_PATH_MAX,
    MAX_CONVOLVERS,
    MAX_JSON_DEPTH,
    MAX_KNOB_TARGETS,
    MAX_KNOBS,
    MAX_PACK_PRESETS,
    MAX_PRESET_NODES,
    PACK_LIMITS,
    RESERVED_PACK_IDS,
    SLOT_ID_PREFIX,
    SUPPORTED_CHAIN_VERSION,
    SUPPORTED_PACK_FORMAT,
    TEXT_MAX,
} from './limits';

import type {
    BuiltinKnobSpec,
    DroppedPreset,
    EffectNode,
    EffectPreset,
    EngineSupport,
    Knob,
    KnobTarget,
    PackErrorCode,
    PackManifest,
    ParseManifestResult,
    PresetDropReason,
} from './types';

type PresetResult =
    | { ok: true; preset: EffectPreset; irRefs: string[] }
    | { ok: false; reason: PresetDropReason };

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPositiveInteger(value: unknown): value is number {
    return (
        typeof value === 'number' && Number.isSafeInteger(value) && value > 0
    );
}

function isId(value: unknown): value is string {
    return (
        typeof value === 'string' &&
        value.length >= 1 &&
        value.length <= ID_MAX &&
        ID_PATTERN.test(value)
    );
}

/** 截断到 max 个 UTF-16 码元；落在代理对中间时回退一位 */
function truncate(value: string, max: number): string {
    if (value.length <= max) {
        return value;
    }
    const last = value.charCodeAt(max - 1);
    return value.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 1 : max);
}

/** 必填名称：去首尾空白后非空，超长截断；否则 undefined */
function readName(value: unknown, max: number): string | undefined {
    if (typeof value !== 'string') {
        return undefined;
    }
    // 先截再 trim：巨型字符串不做整串 trim
    const name = truncate(value, max * 4).trim();
    return name.length > 0 ? truncate(name, max) : undefined;
}

/** 可选文本：类型不对就当没写（不因选填字段拒包） */
function readOptionalText(value: unknown, max: number): string | undefined {
    return readName(value, max);
}

function readHomepage(value: unknown): string | undefined {
    const text = readOptionalText(value, TEXT_MAX.homepage);
    return text && /^https?:\/\/\S+$/i.test(text) ? text : undefined;
}

/**
 * 包内 ir 相对路径：只认规范形式——不许绝对路径、scheme、反斜杠、空段 / `.` / `..` 段；必须是 .wav
 * 不做规范化（`./ir/a.wav` 与 zip 条目 `ir/a.wav` 未必是同一个东西），合法原样返回，否则 undefined
 */
function normalizeIrPath(path: string): string | undefined {
    if (
        path.length > IR_PATH_MAX ||
        path.startsWith('/') ||
        path.includes('\\') ||
        /^[a-z][a-z0-9+.-]*:/i.test(path)
    ) {
        return undefined;
    }
    const segments = path.split('/');
    if (segments.some(s => s === '' || s === '.' || s === '..')) {
        return undefined;
    }
    return /\.wav$/i.test(path) ? path : undefined;
}

/** 从坏预设里尽力取出 id / name 给用户看 */
function describeDropped(
    raw: unknown,
    index: number,
    reason: PresetDropReason,
): DroppedPreset {
    const dropped: DroppedPreset = { index, reason };
    try {
        if (isRecord(raw)) {
            if (isId(raw.id)) {
                dropped.id = raw.id;
            }
            const name = readName(raw.name, TEXT_MAX.name);
            if (name) {
                dropped.name = name;
            }
        }
    } catch {
        // getter 抛错：只留下标
    }
    return dropped;
}

function readNodes(
    raw: unknown,
    chainVersion: number,
    support: EngineSupport,
): { ok: true; nodes: EffectNode[] } | { ok: false; reason: PresetDropReason } {
    if (
        !Array.isArray(raw) ||
        raw.length < 1 ||
        raw.length > MAX_PRESET_NODES
    ) {
        return { ok: false, reason: 'invalid' };
    }
    const nodes: EffectNode[] = [];
    const ids = new Set<string>();
    let unknownType = false;
    let invalid = false;
    let convolvers = 0;
    for (let i = 0; i < raw.length; i += 1) {
        const result = sanitizeNode(raw[i]);
        if (result.ok === false) {
            if (result.reason === 'unknownType') {
                unknownType = true;
            } else {
                invalid = true;
            }
            continue;
        }
        let node = result.node;
        // 槽位节点的保留前缀；同一预设里 id 重复（含同一个内置音效出现两次）
        if (node.id.startsWith(SLOT_ID_PREFIX) || ids.has(node.id)) {
            invalid = true;
            continue;
        }
        if (node.type === 'convolver') {
            convolvers += 1;
            if (convolvers > MAX_CONVOLVERS) {
                invalid = true;
                continue;
            }
        }
        if (node.type === 'builtin' && support.builtins) {
            // 未知内置音效 id / 旋钮名与未知节点类型同一规则（契约 §11）
            const specs = support.builtins.get(node.id);
            const knobs = specs
                ? clampBuiltinKnobs(node.knobs, specs)
                : undefined;
            if (!knobs) {
                unknownType = true;
                continue;
            }
            node = { ...node, knobs };
        }
        ids.add(node.id);
        nodes.push(node);
    }
    // 作者声称更新的链版本时，未知类型可能是新节点，同一预设里别的怪处也可能由新版本解释，按「可能需要更新」报
    if (unknownType) {
        return {
            ok: false,
            reason:
                chainVersion > support.chainVersion
                    ? 'maybeNeedsUpdate'
                    : 'invalid',
        };
    }
    if (invalid) {
        return { ok: false, reason: 'invalid' };
    }
    return { ok: true, nodes };
}

/** 按引擎清单夹紧 builtin 旋钮值；有不认识的旋钮名返回 undefined */
function clampBuiltinKnobs(
    knobs: Readonly<Record<string, number>>,
    specs: readonly BuiltinKnobSpec[],
): Record<string, number> | undefined {
    const entries: [string, number][] = [];
    for (const name of Object.keys(knobs)) {
        const spec = specs.find(k => k.id === name);
        if (!spec) {
            return undefined;
        }
        entries.push([
            name,
            Math.min(spec.max, Math.max(spec.min, knobs[name]!)),
        ]);
    }
    return Object.fromEntries(entries);
}

function readTarget(
    raw: unknown,
    nodes: readonly EffectNode[],
    support: EngineSupport,
): KnobTarget | undefined {
    if (!isRecord(raw)) {
        return undefined;
    }
    const { node: nodeId, param, from, to } = raw;
    if (typeof nodeId !== 'string' || typeof param !== 'string') {
        return undefined;
    }
    if (
        typeof from !== 'number' ||
        !Number.isFinite(from) ||
        typeof to !== 'number' ||
        !Number.isFinite(to)
    ) {
        return undefined;
    }
    const node = nodes.find(n => n.id === nodeId);
    if (!node || !isValidParamPath(node, param)) {
        return undefined;
    }
    if (node.type === 'builtin' && support.builtins) {
        // 旋钮目标必须是引擎清单里的旋钮，from / to 夹进它的范围
        const spec = (support.builtins.get(node.id) ?? []).find(
            k => k.id === param,
        );
        if (!spec) {
            return undefined;
        }
        const clampKnob = (v: number) =>
            Math.min(spec.max, Math.max(spec.min, v));
        return {
            node: nodeId,
            param,
            from: clampKnob(from),
            to: clampKnob(to),
        };
    }
    // from / to 越界同样夹紧：借 setNodeParam 的夹紧规则读回夹好的值
    const clampTo = (value: number): number => {
        const probe = setNodeParam(node, param, value);
        return readParam(probe, param) ?? value;
    };
    return { node: nodeId, param, from: clampTo(from), to: clampTo(to) };
}

function readKnobs(
    raw: unknown,
    nodes: readonly EffectNode[],
    support: EngineSupport,
): Knob[] | undefined {
    if (raw === undefined) {
        return [];
    }
    if (!Array.isArray(raw) || raw.length > MAX_KNOBS) {
        return undefined;
    }
    const knobs: Knob[] = [];
    for (let i = 0; i < raw.length; i += 1) {
        const knob = raw[i];
        if (
            !isRecord(knob) ||
            !isId(knob.id) ||
            knobs.some(k => k.id === knob.id)
        ) {
            return undefined;
        }
        const label = readName(knob.label, TEXT_MAX.knobLabel);
        const def = knob.default === undefined ? 0.5 : knob.default;
        if (!label || typeof def !== 'number' || !Number.isFinite(def)) {
            return undefined;
        }
        const rawTargets = knob.targets;
        if (
            !Array.isArray(rawTargets) ||
            rawTargets.length < 1 ||
            rawTargets.length > MAX_KNOB_TARGETS
        ) {
            return undefined;
        }
        const targets: KnobTarget[] = [];
        for (let j = 0; j < rawTargets.length; j += 1) {
            const target = readTarget(rawTargets[j], nodes, support);
            if (!target) {
                return undefined;
            }
            targets.push(target);
        }
        knobs.push({
            id: knob.id,
            label,
            default: Math.min(1, Math.max(0, def)),
            targets,
        });
    }
    return knobs;
}

/** 校验单个预设（id 唯一性由调用方用 seen 判） */
function readPreset(
    raw: unknown,
    chainVersion: number,
    seen: Set<string>,
    support: EngineSupport,
): PresetResult {
    if (!isRecord(raw)) {
        return { ok: false, reason: 'invalid' };
    }
    const { id, kind } = raw;
    const name = readName(raw.name, TEXT_MAX.name);
    if (
        !isId(id) ||
        seen.has(id) ||
        !name ||
        (kind !== 'eq' && kind !== 'effect')
    ) {
        return { ok: false, reason: 'invalid' };
    }
    const read = readNodes(raw.nodes, chainVersion, support);
    if (read.ok === false) {
        return read;
    }
    const irRefs: string[] = [];
    const nodes: EffectNode[] = [];
    for (const node of read.nodes) {
        if (node.type !== 'convolver') {
            nodes.push(node);
            continue;
        }
        const ir = normalizeIrPath(node.ir);
        if (!ir) {
            return { ok: false, reason: 'missingIr' };
        }
        if (!irRefs.includes(ir)) {
            irRefs.push(ir);
        }
        nodes.push({ ...node, ir });
    }
    const knobs = readKnobs(raw.knobs, nodes, support);
    if (!knobs) {
        return { ok: false, reason: 'invalid' };
    }
    return { ok: true, preset: { id, name, kind, nodes, knobs }, irRefs };
}

/** 全部预设都被丢弃时整包的原因：取占多数的那个，平局按 invalid */
function majorityReason(dropped: readonly DroppedPreset[]): PackErrorCode {
    if (dropped.length > 0 && dropped.every(d => d.reason === 'irTooLong')) {
        return 'irTooLong';
    }
    const counts = new Map<PackErrorCode, number>();
    for (const d of dropped) {
        // 混合失败时沿用原先的整包归类
        const reason = d.reason === 'irTooLong' ? 'missingIr' : d.reason;
        counts.set(reason, (counts.get(reason) ?? 0) + 1);
    }
    let best: PackErrorCode = 'invalid';
    let bestCount = -1;
    let tie = false;
    for (const [reason, count] of counts) {
        if (count > bestCount) {
            best = reason;
            bestCount = count;
            tie = false;
        } else if (count === bestCount) {
            tie = true;
        }
    }
    return tie ? 'invalid' : best;
}

/** 不知道引擎能力时的默认：本 spec 的链版本、不核对内置音效 id */
const DEFAULT_SUPPORT: EngineSupport = {
    chainVersion: SUPPORTED_CHAIN_VERSION,
};

/**
 * 校验已解析的 manifest 对象（也用于读回已安装包的索引）
 * @param support 引擎能力；导入时必须传引擎给的（含 builtinIds），读回索引时可省略
 */
function parseManifestObject(
    raw: unknown,
    support: EngineSupport = DEFAULT_SUPPORT,
): ParseManifestResult {
    try {
        return parseManifestUnsafe(raw, support);
    } catch {
        // getter 抛错等意外：整包无效
        return { ok: false, error: 'invalid', dropped: [] };
    }
}

function parseManifestUnsafe(
    raw: unknown,
    support: EngineSupport,
): ParseManifestResult {
    const fail = (
        error: PackErrorCode,
        dropped: DroppedPreset[] = [],
    ): ParseManifestResult => ({
        ok: false,
        error,
        dropped,
    });
    if (!isRecord(raw)) {
        return fail('invalid');
    }
    const { format } = raw;
    if (!isPositiveInteger(format)) {
        return fail('invalid');
    }
    // 先看 format：容器格式更新了，其余字段的含义都可能变了，不必再往下判
    if (format > SUPPORTED_PACK_FORMAT) {
        return fail('maybeNeedsUpdate');
    }
    const chainVersion =
        raw.chainVersion === undefined
            ? SUPPORTED_CHAIN_VERSION
            : raw.chainVersion;
    if (!isPositiveInteger(chainVersion)) {
        return fail('invalid');
    }
    const { id } = raw;
    const name = readName(raw.name, TEXT_MAX.name);
    const rawPresets = raw.presets;
    if (
        !isId(id) ||
        (RESERVED_PACK_IDS as readonly string[]).includes(id) ||
        !name ||
        !Array.isArray(rawPresets)
    ) {
        return fail('invalid');
    }
    if (rawPresets.length < 1 || rawPresets.length > MAX_PACK_PRESETS) {
        return fail('invalid');
    }
    const presets: EffectPreset[] = [];
    const dropped: DroppedPreset[] = [];
    const irRefs = new Set<string>();
    const seen = new Set<string>();
    for (let i = 0; i < rawPresets.length; i += 1) {
        const item = rawPresets[i];
        let result: PresetResult;
        try {
            result = readPreset(item, chainVersion, seen, support);
        } catch {
            result = { ok: false, reason: 'invalid' };
        }
        if (result.ok === false) {
            dropped.push(describeDropped(item, i, result.reason));
            continue;
        }
        seen.add(result.preset.id);
        presets.push(result.preset);
        result.irRefs.forEach(ir => irRefs.add(ir));
    }
    if (presets.length === 0) {
        return fail(majorityReason(dropped), dropped);
    }
    const manifest: PackManifest = { format, id, name, chainVersion, presets };
    const author = readOptionalText(raw.author, TEXT_MAX.author);
    const description = readOptionalText(raw.description, TEXT_MAX.description);
    const license = readOptionalText(raw.license, TEXT_MAX.license);
    const homepage = readHomepage(raw.homepage);
    if (author) manifest.author = author;
    if (description) manifest.description = description;
    if (license) manifest.license = license;
    if (homepage) manifest.homepage = homepage;
    return { ok: true, manifest, dropped, irRefs: [...irRefs] };
}

/** 校验 manifest.json 文本；support 同 parseManifestObject */
function parseManifest(
    text: string,
    support: EngineSupport = DEFAULT_SUPPORT,
): ParseManifestResult {
    // 原生 readText 已按字节卡过，这里按 UTF-8 字节再兜一道（桌面端直接读文件），并限制嵌套深度
    const parsed = parseBoundedJson(
        text,
        PACK_LIMITS.manifestBytes,
        MAX_JSON_DEPTH,
    );
    if (parsed.ok === false) {
        return { ok: false, error: parsed.error, dropped: [] };
    }
    return parseManifestObject(parsed.value, support);
}

/**
 * ir 校验之后：丢弃引用了不合格 ir 的预设，重算保留的 ir 列表
 */
function dropPresetsWithBadIr(
    result: ParseManifestResult,
    isIrOk: (ir: string) => boolean,
    tooLongIrs?: ReadonlySet<string>,
): ParseManifestResult {
    if (result.ok === false) {
        return result;
    }
    const presets: EffectPreset[] = [];
    const dropped = [...result.dropped];
    const irRefs = new Set<string>();
    result.manifest.presets.forEach(preset => {
        const refs = presetIrRefs(preset);
        const badRefs = refs.filter(ir => !isIrOk(ir));
        if (badRefs.length === 0) {
            presets.push(preset);
            refs.forEach(ir => irRefs.add(ir));
        } else {
            dropped.push({
                index: -1,
                id: preset.id,
                name: preset.name,
                reason: badRefs.every(ir => tooLongIrs?.has(ir))
                    ? 'irTooLong'
                    : 'missingIr',
            });
        }
    });
    if (presets.length === 0) {
        return { ok: false, error: majorityReason(dropped), dropped };
    }
    return {
        ok: true,
        manifest: { ...result.manifest, presets },
        dropped,
        irRefs: [...irRefs],
    };
}

/** 预设引用到的 ir（去重） */
function presetIrRefs(preset: EffectPreset): string[] {
    const refs: string[] = [];
    for (const node of preset.nodes) {
        if (node.type === 'convolver' && !refs.includes(node.ir)) {
            refs.push(node.ir);
        }
    }
    return refs;
}

/** 不可变地改写所有 convolver.ir（导入时相对 → 私有目录，导出时反向） */
function rewriteIrPaths(
    nodes: readonly EffectNode[],
    map: (ir: string) => string,
): EffectNode[] {
    return nodes.map(node =>
        node.type === 'convolver' ? { ...node, ir: map(node.ir) } : node,
    );
}

export {
    dropPresetsWithBadIr,
    normalizeIrPath,
    parseManifest,
    parseManifestObject,
    presetIrRefs,
    rewriteIrPaths,
};
