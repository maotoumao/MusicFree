/**
 * 内置音效清单（随闭源引擎分发，契约 §11）：校验引擎给的 JSON，并把每个内置音效包装成可编排的预设
 * 清单形状（以引擎 Builtins.h 为准）：
 *   { chainVersion, builtins: [{ id, nameKey, maxGainDb, peakGainDb, knobs: [{ id, labelKey, min, max, default, step }] }] }
 * 也认旧形状（直接是 builtins 数组，没有 chainVersion）；JSON.parse 出来的对象没有 getter，不必防抛错
 * 包装后的预设只有一个 builtin 节点；旋钮沿用 0..1 → from..to 的线性映射（from / to = 引擎给的 min / max），
 * 所以导出、编排、拖动都与音效包里的预设走同一套逻辑
 *
 * 移动端 src/core/audioEffect/spec 与桌面端 src/common/audioEffect 按桌面端 Prettier 配置格式化后内容一致。
 * 本目录只允许纯 TS、零外部 import（只能 import 目录内文件），不依赖 RN / Node / DOM。
 */
import { parseBoundedJson } from './json';
import {
    BUILTIN_LIST_LIMITS,
    BUILTIN_NODE,
    MAX_JSON_DEPTH,
    MAX_KNOBS,
    SLOT_ID_PREFIX,
    SUPPORTED_CHAIN_VERSION,
} from './limits';
import { BUILTIN_PREFIX } from './presets';

import type {
    BuiltinEffect,
    BuiltinKnobSpec,
    BuiltinList,
    EffectPreset,
    EngineSupport,
} from './types';

/** 内置音效的预设 id 前缀：`builtin/fx.<引擎 id>`（与内置均衡预设 `builtin/<短 id>` 不会撞） */
const BUILTIN_EFFECT_PREFIX = `${BUILTIN_PREFIX}fx.`;

const ENGINE_ID = /^[A-Za-z0-9_-]{1,64}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value);
}

function readKnob(raw: unknown): BuiltinKnobSpec | undefined {
    if (!isRecord(raw)) {
        return undefined;
    }
    const { id, min, max, step } = raw;
    const def = raw.default;
    const labelKey =
        typeof raw.labelKey === 'string' &&
        raw.labelKey.length >= 1 &&
        raw.labelKey.length <= BUILTIN_LIST_LIMITS.nameKeyMax
            ? raw.labelKey
            : id;
    if (
        typeof id !== 'string' ||
        id.length > BUILTIN_NODE.knobNameMax ||
        !ENGINE_ID.test(id) ||
        typeof labelKey !== 'string' ||
        !isFiniteNumber(min) ||
        !isFiniteNumber(max) ||
        !(max > min) ||
        // 差值溢出成 Infinity 时线性映射会算出 NaN
        !Number.isFinite(max - min) ||
        !isFiniteNumber(def)
    ) {
        return undefined;
    }
    return {
        id,
        labelKey,
        min,
        max,
        default: Math.min(max, Math.max(min, def)),
        step: isFiniteNumber(step) && step > 0 && step <= max - min ? step : 0,
    };
}

function readEffect(raw: unknown): BuiltinEffect | undefined {
    if (!isRecord(raw)) {
        return undefined;
    }
    const { id, nameKey, maxGainDb, peakGainDb } = raw;
    // `_` 开头是槽位节点的保留前缀
    if (
        typeof id !== 'string' ||
        !ENGINE_ID.test(id) ||
        id.startsWith(SLOT_ID_PREFIX)
    ) {
        return undefined;
    }
    if (
        typeof nameKey !== 'string' ||
        nameKey.length < 1 ||
        nameKey.length > BUILTIN_LIST_LIMITS.nameKeyMax
    ) {
        return undefined;
    }
    const knobs: BuiltinKnobSpec[] = [];
    if (Array.isArray(raw.knobs)) {
        for (const item of raw.knobs.slice(0, MAX_KNOBS)) {
            const knob = readKnob(item);
            if (knob && !knobs.some(k => k.id === knob.id)) {
                knobs.push(knob);
            }
        }
    }
    const effect: BuiltinEffect = { id, nameKey, knobs };
    if (isFiniteNumber(maxGainDb)) {
        effect.maxGainDb = Math.max(0, maxGainDb);
    }
    if (isFiniteNumber(peakGainDb)) {
        effect.peakGainDb = Math.max(0, peakGainDb);
    }
    return effect;
}

/**
 * 校验引擎给的清单 JSON；坏项跳过
 * 整体坏了（不是 JSON / 没有 builtins 数组）返回 undefined = 不知道引擎有哪些内置音效，
 * 调用方别把它当成空清单去过滤音效包
 */
function parseBuiltinList(json: string): BuiltinList | undefined {
    const parsed = parseBoundedJson(
        json,
        BUILTIN_LIST_LIMITS.bytes,
        MAX_JSON_DEPTH,
    );
    if (parsed.ok === false) {
        return undefined;
    }
    let raw = parsed.value;
    let chainVersion: number | undefined;
    if (isRecord(raw)) {
        const version = raw.chainVersion;
        chainVersion =
            typeof version === 'number' &&
            Number.isSafeInteger(version) &&
            version >= 1
                ? version
                : undefined;
        raw = raw.builtins;
    }
    if (!Array.isArray(raw)) {
        return undefined;
    }
    const effects: BuiltinEffect[] = [];
    const seen = new Set<string>();
    for (const item of raw.slice(0, BUILTIN_LIST_LIMITS.effects)) {
        const effect = readEffect(item);
        if (effect && !seen.has(effect.id)) {
            seen.add(effect.id);
            effects.push(effect);
        }
    }
    const list: BuiltinList = { effects };
    if (chainVersion !== undefined) {
        list.chainVersion = chainVersion;
    }
    return list;
}

/**
 * 引擎能力：链版本取引擎报的与本 spec 支持的较小者（引擎没报按本 spec）；
 * mismatch = 两者不一致（调用方记日志）
 */
function engineSupportOf(list: BuiltinList): {
    support: EngineSupport;
    mismatch: boolean;
} {
    const engine =
        list.chainVersion === undefined
            ? SUPPORTED_CHAIN_VERSION
            : list.chainVersion;
    return {
        support: {
            chainVersion: Math.min(engine, SUPPORTED_CHAIN_VERSION),
            builtins: new Map(list.effects.map(e => [e.id, e.knobs])),
        },
        mismatch: engine !== SUPPORTED_CHAIN_VERSION,
    };
}

/** 计入增益余量的峰值增益（dB）：peakGainDb，缺失回退 maxGainDb，再缺按 0 */
function builtinPeakGainDb(effect: BuiltinEffect): number {
    return effect.peakGainDb ?? effect.maxGainDb ?? 0;
}

/** 内置音效 → 可编排的预设（name 是 nameKey，旋钮 label 是 labelKey，都是 i18n 短 key） */
function builtinEffectPreset(effect: BuiltinEffect): EffectPreset {
    // fromEntries 按数据属性写入：名为 __proto__ 的旋钮也不会改到原型
    const defaults = Object.fromEntries(
        effect.knobs.map(knob => [knob.id, knob.default]),
    );
    return {
        id: BUILTIN_EFFECT_PREFIX + effect.id,
        name: effect.nameKey,
        kind: 'effect',
        nodes: [
            { id: effect.id, type: 'builtin', bypass: false, knobs: defaults },
        ],
        knobs: effect.knobs.map(knob => ({
            id: knob.id,
            label: knob.labelKey,
            default: (knob.default - knob.min) / (knob.max - knob.min),
            targets: [
                {
                    node: effect.id,
                    param: knob.id,
                    from: knob.min,
                    to: knob.max,
                },
            ],
        })),
    };
}

/** 预设 id 是不是内置音效 */
function isBuiltinEffectId(id: string): boolean {
    return id.startsWith(BUILTIN_EFFECT_PREFIX);
}

export {
    BUILTIN_EFFECT_PREFIX,
    builtinPeakGainDb,
    builtinEffectPreset,
    engineSupportOf,
    isBuiltinEffectId,
    parseBuiltinList,
};
