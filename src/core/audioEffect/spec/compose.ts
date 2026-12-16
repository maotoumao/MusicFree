/**
 * 槽位编排：用户选择 → 扁平音效链（契约 §4、设计 §4.1）
 * 槽位顺序：增益余量（自动） → 均衡器 → 音效 → 限幅器（-1 dBFS）
 * 均衡与音效都不做实际处理（如「原声」+「无」）→ 空链，引擎直通：这就是「关闭音效」，不另设总开关
 *
 * 节点 id 由编排统一改写成按位置的稳定 id（_headroom / _eq0.. / _fx0.. / _limiter），
 * 两个槽的预设各自起名也不会撞车；拖动时 fxSetParam 按同一规则寻址
 * builtin 节点保留引擎 id；槽位 id 都以保留前缀 `_` 开头，与之永不撞名
 *
 * 移动端 src/core/audioEffect/spec 与桌面端 src/common/audioEffect 按桌面端 Prettier 配置格式化后内容一致。
 * 本目录只允许纯 TS、零外部 import（只能 import 目录内文件），不依赖 RN / Node / DOM。
 */
import { setNodeParam } from './chain';
import {
    CONVOLVER_WET_PEAK_DB,
    GRAPHIC_EQ,
    MAX_CONVOLVERS,
    NODE_PARAMS,
    SLOT_ID_PREFIX,
    SUPPORTED_CHAIN_VERSION,
    TAIL_LIMITER,
} from './limits';
import { maxBoostDb } from './response';

import type { EffectChain, EffectNode, EffectPreset, EqFx } from './types';

/** 旋钮值：presetId → knobId → 0..1 */
type KnobValues = Readonly<Record<string, Readonly<Record<string, number>>>>;

/** 编排输入：已经过持久化读回校验的用户选择 */
interface ComposeState {
    eq: {
        /** 10 段图形均衡增益（dB） */
        gains: readonly number[];
        /** 选中的均衡预设；缺省或查不到 = 用图形曲线 */
        presetId?: string;
    };
    effect: {
        /** 选中的音效；缺省或查不到 = 无 */
        presetId?: string;
        knobs?: KnobValues;
    };
}

type PresetLookup = (id: string) => EffectPreset | undefined;

/** 内置音效满幅输入下的峰值增益（dB，引擎清单给，见 builtinPeakGainDb）；不知道时按 0 */
type BuiltinPeakLookup = (builtinId: string) => number;

/** 按参数更新（fxSetParam 用） */
interface ParamUpdate {
    node: string;
    param: string;
    value: number;
}

const HEADROOM_NODE_ID = `${SLOT_ID_PREFIX}headroom`;
const LIMITER_NODE_ID = `${SLOT_ID_PREFIX}limiter`;
/** 图形均衡器节点就是均衡器槽的第一个节点 */
const GRAPHIC_EQ_NODE_ID = `${SLOT_ID_PREFIX}eq0`;

function eqSlotNodeId(index: number): string {
    return `${SLOT_ID_PREFIX}eq${index}`;
}

function effectSlotNodeId(index: number): string {
    return `${SLOT_ID_PREFIX}fx${index}`;
}

function clamp(value: number, min: number, max: number): number {
    return value < min ? min : value > max ? max : value;
}

/** 图形均衡增益归一：长度不足补 0、非有限数归 0、夹到 UI 范围 */
function normalizeGraphicGains(gains: readonly unknown[]): number[] {
    return GRAPHIC_EQ.freqs.map((_, i) => {
        const g = gains[i];
        return typeof g === 'number' && Number.isFinite(g)
            ? clamp(g, GRAPHIC_EQ.minGain, GRAPHIC_EQ.maxGain)
            : 0;
    });
}

/** 10 段图形均衡节点 */
function graphicEqNode(
    gains: readonly number[],
    id: string = GRAPHIC_EQ_NODE_ID,
): EqFx {
    const normalized = normalizeGraphicGains(gains);
    return {
        id,
        type: 'eq',
        bypass: false,
        bands: GRAPHIC_EQ.freqs.map((freq, i) => ({
            filter: 'peaking',
            freq,
            q: GRAPHIC_EQ.q,
            gain: normalized[i]!,
        })),
    };
}

/** 旋钮当前值：存过就用存的（夹到 0..1），否则用预设默认 */
function knobValueOf(
    preset: EffectPreset,
    knobId: string,
    values?: KnobValues,
): number | undefined {
    const knob = preset.knobs.find(k => k.id === knobId);
    if (!knob) {
        return undefined;
    }
    const stored = values?.[preset.id]?.[knobId];
    return typeof stored === 'number' && Number.isFinite(stored)
        ? clamp(stored, 0, 1)
        : knob.default;
}

/** 旋钮值 → 各目标参数的值（线性映射，再夹进参数范围由 setNodeParam 负责） */
function knobTargetValue(from: number, to: number, value: number): number {
    return from + (to - from) * clamp(value, 0, 1);
}

/** 把预设的旋钮套到节点上（预设内 id，不改名） */
function applyKnobs(preset: EffectPreset, values?: KnobValues): EffectNode[] {
    let nodes = preset.nodes;
    for (const knob of preset.knobs) {
        const value = knobValueOf(preset, knob.id, values) ?? knob.default;
        for (const target of knob.targets) {
            nodes = nodes.map(node =>
                node.id === target.node
                    ? setNodeParam(
                          node,
                          target.param,
                          knobTargetValue(target.from, target.to, value),
                      )
                    : node,
            );
        }
    }
    return nodes;
}

/** 预设内 id → 编排后的按位置 id */
function renameNodes(
    nodes: readonly EffectNode[],
    idOf: (index: number) => string,
): EffectNode[] {
    // builtin 的 id 就是引擎里内置音效的 id，不能改名
    return nodes.map((node, i) =>
        node.type === 'builtin' ? node : { ...node, id: idOf(i) },
    );
}

/** 均衡器槽：选了查得到的均衡预设就用它，否则用图形曲线 */
function eqSlotNodes(state: ComposeState, lookup: PresetLookup): EffectNode[] {
    const preset = state.eq.presetId ? lookup(state.eq.presetId) : undefined;
    if (preset && preset.kind === 'eq') {
        return renameNodes(applyKnobs(preset), eqSlotNodeId);
    }
    return [graphicEqNode(state.eq.gains)];
}

/** 音效槽：选了查得到的音效就套上旋钮，否则为空 */
function effectSlotNodes(
    state: ComposeState,
    lookup: PresetLookup,
): EffectNode[] {
    const preset = state.effect.presetId
        ? lookup(state.effect.presetId)
        : undefined;
    if (!preset || preset.kind !== 'effect') {
        return [];
    }
    return renameNodes(
        applyKnobs(preset, state.effect.knobs),
        effectSlotNodeId,
    );
}

/** 不改变信号的节点：旁路；0 dB 增益；各段都是 0 dB 的 peaking / shelf 均衡（「原声」就是这种） */
function isIdentityNode(node: EffectNode): boolean {
    if (node.bypass) {
        return true;
    }
    if (node.type === 'gain') {
        return node.db === 0;
    }
    if (node.type === 'eq') {
        return node.bands.every(
            band =>
                band.gain === 0 &&
                (band.filter === 'peaking' ||
                    band.filter === 'lowshelf' ||
                    band.filter === 'highshelf'),
        );
    }
    return false;
}

/**
 * builtin 节点保留引擎 id，可能与别的节点撞 id（两个槽选了同一个内置音效）：后出现的丢掉，
 * 否则整链会因 id 重复被引擎拒绝
 */
function uniqueIds(nodes: EffectNode[]): EffectNode[] {
    const seen = new Set<string>([HEADROOM_NODE_ID, LIMITER_NODE_ID]);
    return nodes.filter(node => {
        if (seen.has(node.id)) {
            return false;
        }
        seen.add(node.id);
        return true;
    });
}

/** 一条链最多 MAX_CONVOLVERS 个 convolver（两个槽各带卷积时可能超）：多出的丢掉，与引擎一致 */
function capConvolvers(nodes: EffectNode[]): EffectNode[] {
    let count = 0;
    return nodes.filter(node => {
        if (node.type !== 'convolver') {
            return true;
        }
        count += 1;
        return count <= MAX_CONVOLVERS;
    });
}

/**
 * convolver 的峰值增益（dB）：湿声被引擎压到 ≤ CONVOLVER_WET_PEAK_DB，混响尾与原声基本不相关，按功率相加
 */
function convolverPeakDb(
    node: Extract<EffectNode, { type: 'convolver' }>,
): number {
    const wetPeak = node.wet * 10 ** (CONVOLVER_WET_PEAK_DB / 20);
    const power = node.dry * node.dry + wetPeak * wetPeak;
    return power > 1 ? 10 * Math.log10(power) : 0;
}

/**
 * 增益余量：两个槽线性部分合成频响的最大正增益（全量），加上各内置音效的峰值增益（满幅输入下，
 * 不用小信号最坏增益，免得开音效后响度掉太多）与各 convolver 的峰值增益，取负；
 * 保留两位小数，夹到 gain 下限
 */
function headroomDb(
    nodes: readonly EffectNode[],
    builtinPeakDb?: BuiltinPeakLookup,
): number {
    let boost = Math.max(0, maxBoostDb(nodes));
    for (const node of nodes) {
        if (node.bypass) {
            continue;
        }
        if (node.type === 'builtin' && builtinPeakDb) {
            const gain = builtinPeakDb(node.id);
            boost += Number.isFinite(gain) && gain > 0 ? gain : 0;
        } else if (node.type === 'convolver') {
            boost += convolverPeakDb(node);
        }
    }
    if (!(boost > 0)) {
        return 0;
    }
    return Math.max(NODE_PARAMS.gain.db.min, -Math.ceil(boost * 100) / 100);
}

/**
 * 用户选择 → 扁平链；均衡与音效都不做实际处理 → 空链（直通）
 * @param builtinPeakDb 内置音效的峰值增益（计入增益余量）；省略 = 都按 0
 */
function composeChain(
    state: ComposeState,
    lookup: PresetLookup,
    builtinPeakDb?: BuiltinPeakLookup,
): EffectChain {
    const middle = capConvolvers(
        uniqueIds([
            ...eqSlotNodes(state, lookup),
            ...effectSlotNodes(state, lookup),
        ]),
    );
    if (middle.every(isIdentityNode)) {
        return { version: SUPPORTED_CHAIN_VERSION, nodes: [] };
    }
    return {
        version: SUPPORTED_CHAIN_VERSION,
        nodes: [
            {
                id: HEADROOM_NODE_ID,
                type: 'gain',
                bypass: false,
                db: headroomDb(middle, builtinPeakDb),
            },
            ...middle,
            {
                id: LIMITER_NODE_ID,
                type: 'limiter',
                bypass: false,
                ...TAIL_LIMITER,
            },
        ],
    };
}

/** 节点上可经 fxSetParam 调的数值参数（eq 展开成 bands.<i>.<field>） */
function numericParams(node: EffectNode): [string, number][] {
    if (node.type === 'builtin') {
        return Object.keys(node.knobs).map(name => [name, node.knobs[name]!]);
    }
    if (node.type === 'eq') {
        const out: [string, number][] = [];
        node.bands.forEach((band, i) => {
            out.push(
                [`bands.${i}.gain`, band.gain],
                [`bands.${i}.freq`, band.freq],
                [`bands.${i}.q`, band.q],
            );
        });
        return out;
    }
    return Object.keys(node)
        .filter(
            key =>
                typeof (node as unknown as Record<string, unknown>)[key] ===
                'number',
        )
        .map(key => [key, (node as unknown as Record<string, number>)[key]!]);
}

/** 结构指纹：参数之外的东西（节点 id / 类型 / 旁路 / 段的滤波器类型 / IR）都算结构 */
function chainStructure(chain: EffectChain): string {
    return chain.nodes
        .map(node => {
            const extra =
                node.type === 'eq'
                    ? node.bands.map(b => b.filter).join(',')
                    : node.type === 'convolver'
                    ? `${node.ir}:${node.normalize}`
                    : node.type === 'builtin'
                    ? // 旋钮集合变了（少了某个旋钮）参数差表达不了「恢复引擎默认」，按结构变化整链替换
                      Object.keys(node.knobs).sort().join(',')
                    : '';
            return `${node.id}:${node.type}:${node.bypass}:${extra}`;
        })
        .join('|');
}

/**
 * 两条链之间只差参数时，给出把 from 变成 to 要发的 fxSetParam 更新；结构不同返回 undefined（要整链替换）
 * 拖动时用：均衡段、旋钮、增益余量的变化都在这里一并算出
 */
function diffChainParams(
    from: EffectChain,
    to: EffectChain,
): ParamUpdate[] | undefined {
    if (chainStructure(from) !== chainStructure(to)) {
        return undefined;
    }
    const updates: ParamUpdate[] = [];
    to.nodes.forEach((node, i) => {
        const before = new Map(numericParams(from.nodes[i]!));
        for (const [param, value] of numericParams(node)) {
            if (before.get(param) !== value) {
                updates.push({ node: node.id, param, value });
            }
        }
    });
    return updates;
}

export {
    applyKnobs,
    composeChain,
    effectSlotNodeId,
    effectSlotNodes,
    eqSlotNodeId,
    eqSlotNodes,
    GRAPHIC_EQ_NODE_ID,
    graphicEqNode,
    HEADROOM_NODE_ID,
    chainStructure,
    diffChainParams,
    knobValueOf,
    LIMITER_NODE_ID,
    normalizeGraphicGains,
};
export type {
    BuiltinPeakLookup,
    ComposeState,
    KnobValues,
    ParamUpdate,
    PresetLookup,
};
