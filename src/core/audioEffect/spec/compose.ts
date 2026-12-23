/**
 * 槽位编排：用户选择 → 扁平音效链（契约 §4、设计 §4.1）
 * 槽位顺序：增益余量（自动） → 均衡器 → 音效 → 限幅器（-1 dBFS）
 * 均衡与音效都不做实际处理（如「原声」+「无」）、音量提升为 0 = 关闭音效，不另设总开关：关态链只剩共用余量 −A
 * （单个 _sharedHeadroom 增益；宿主已在链前施加 −A 时为空链、直通）。「音效是否生效」看 isEffectActive
 * 音量提升加在增益余量上、由限幅器兜底，不单占节点（两个槽 + 余量 + 限幅器已到引擎的节点上限）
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
    VOLUME_BOOST,
} from './limits';
import {
    estimateLoudnessDeltaDb,
    PEAK_RELAX_DB,
    SHARED_HEADROOM_DB,
} from './loudness';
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
    /** 音量提升（dB，见 VOLUME_BOOST）；缺省 = 0 */
    volumeBoostDb?: number;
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

/**
 * 开态链增益余量节点的 id：_headroom.<中间节点结构 + 音量提升的哈希>
 * 拖动（结构不变）时 id 不变，照常走 fxSetParam；换成结构不同的链时 id 跟着变，
 * 暂停时积压在引擎队列里的旧 _headroom 参数恢复后落不到新链上（引擎按 id 施加参数，找不到就丢掉）
 * 音量提升也算进 id：它每变一格换一次整链，不发参数，免得暂停时先调高再调低、恢复后停在高的那格
 */
function headroomNodeId(
    middle: readonly EffectNode[],
    volumeBoostDb: number,
): string {
    const structure = chainStructure({
        version: SUPPORTED_CHAIN_VERSION,
        nodes: [...middle],
    });
    const text =
        volumeBoostDb > 0 ? `${structure}|boost:${volumeBoostDb}` : structure;
    // FNV-1a 32 位
    let hash = 0x811c9dc5;
    for (let i = 0; i < text.length; i += 1) {
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return `${HEADROOM_NODE_ID}.${hash.toString(36)}`;
}

/** 是不是开态链的增益余量节点 */
function isHeadroomNodeId(id: string): boolean {
    return id.startsWith(`${HEADROOM_NODE_ID}.`);
}
/**
 * 关态链的共用余量节点：与开态的 _headroom 用不同 id，暂停时积压在引擎队列里的 _headroom 参数
 * 恢复后落不到关态链上（否则会把关态增益改掉并一直卡住）
 */
const SHARED_HEADROOM_NODE_ID = `${SLOT_ID_PREFIX}sharedHeadroom`;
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

/** 音量提升归一：非有限数归 0、取整、夹到范围 */
function normalizeVolumeBoost(value: unknown): number {
    return typeof value === 'number' && Number.isFinite(value)
        ? clamp(Math.round(value), VOLUME_BOOST.min, VOLUME_BOOST.max)
        : 0;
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
 * 最坏情况峰值增益 B（dB，≥ 0，不夹值）：两个槽线性部分合成频响的最大正增益（全量），加上各内置音效的
 * 峰值增益（满幅输入下，不用小信号最坏增益）、各 convolver 的峰值增益、各 compressor 的正 makeup
 */
function peakBoostDb(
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
        } else if (node.type === 'compressor') {
            // ratio 1 + makeup 时压缩器就是纯增益，不计入会让开音效突然变响
            boost += node.makeup > 0 ? node.makeup : 0;
        }
    }
    return boost;
}

/**
 * 增益值落到 0.01 dB：向下取（多压不多放，方向安全）；加一点容差免得 −4.03 这类值被浮点尾差压成 −4.04；
 * 再夹到 gain 参数范围
 */
function roundGainDb(db: number): number {
    const rounded = Math.floor(db * 100 + 1e-6) / 100;
    // + 0 把 −0 归成 0
    return clamp(rounded, NODE_PARAMS.gain.db.min, NODE_PARAMS.gain.db.max) + 0;
}

/**
 * 关音效时的链：共用余量 O = −A 里宿主没施加的部分由单个 _sharedHeadroom 补上（没有限幅器，负增益不会过载）；
 * 正好抵消（桌面在 <audio>.volume 上施加了 −A）时为空链、直通
 * @param hostPreGainDb 宿主在链之前已经施加的增益（dB）：Android 0，桌面 −A
 */
function effectOffChain(hostPreGainDb = 0): EffectChain {
    const db = -SHARED_HEADROOM_DB - hostPreGainDb;
    return {
        version: SUPPORTED_CHAIN_VERSION,
        nodes:
            db === 0
                ? []
                : [
                      {
                          id: SHARED_HEADROOM_NODE_ID,
                          type: 'gain',
                          bypass: false,
                          db: roundGainDb(db),
                      },
                  ],
    };
}

/** 增益余量 + 中间节点 + 限幅器；db = 余量相对原声的增益（含音量提升）减去宿主前级增益 */
function limitedChain(
    middle: readonly EffectNode[],
    db: number,
    volumeBoostDb: number,
): EffectChain {
    return {
        version: SUPPORTED_CHAIN_VERSION,
        nodes: [
            {
                id: headroomNodeId(middle, volumeBoostDb),
                type: 'gain',
                bypass: false,
                db: roundGainDb(db),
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

/** 均衡与音效都不做实际处理时的链：没有音量提升 = effectOffChain；有则余量加上提升量、接限幅器 */
function flatChain(volumeBoostDb = 0, hostPreGainDb = 0): EffectChain {
    const boost = normalizeVolumeBoost(volumeBoostDb);
    return boost > 0
        ? limitedChain([], -SHARED_HEADROOM_DB + boost - hostPreGainDb, boost)
        : effectOffChain(hostPreGainDb);
}

/**
 * 用户选择 → 扁平链
 * - 均衡与音效都不做实际处理：flatChain
 * - 开：_headroom 相对原声的增益 G = clamp(min(O − ΔL̂, −B + X), −24, 0)，O = −A：
 *   让开音效后的响度 ≈ 关音效时，同时不比最坏峰值估计放宽超过 X；节点值 = G + 音量提升 − hostPreGainDb
 * @param builtinPeakDb 内置音效的峰值增益（计入 B）；省略 = 都按 0
 * @param hostPreGainDb 宿主在链之前已经施加的增益（dB）：Android 0，桌面 −A
 */
function composeChain(
    state: ComposeState,
    lookup: PresetLookup,
    builtinPeakDb?: BuiltinPeakLookup,
    hostPreGainDb = 0,
): EffectChain {
    const middle = capConvolvers(
        uniqueIds([
            ...eqSlotNodes(state, lookup),
            ...effectSlotNodes(state, lookup),
        ]),
    );
    if (middle.every(isIdentityNode)) {
        return flatChain(state.volumeBoostDb, hostPreGainDb);
    }
    const boost = normalizeVolumeBoost(state.volumeBoostDb);
    const offGain = -SHARED_HEADROOM_DB;
    const gain = clamp(
        Math.min(
            offGain - estimateLoudnessDeltaDb(middle),
            -peakBoostDb(middle, builtinPeakDb) + PEAK_RELAX_DB,
        ),
        NODE_PARAMS.gain.db.min,
        0,
    );
    return limitedChain(middle, gain + boost - hostPreGainDb, boost);
}

/** 音效是否生效：链里有编排生成的尾部限幅器（关态链只有共用余量或为空） */
function isEffectActive(chain: EffectChain): boolean {
    return chain.nodes.some(node => node.id === LIMITER_NODE_ID);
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
    effectOffChain,
    effectSlotNodeId,
    effectSlotNodes,
    eqSlotNodeId,
    eqSlotNodes,
    flatChain,
    GRAPHIC_EQ_NODE_ID,
    graphicEqNode,
    HEADROOM_NODE_ID,
    isHeadroomNodeId,
    chainStructure,
    diffChainParams,
    isEffectActive,
    knobValueOf,
    LIMITER_NODE_ID,
    normalizeGraphicGains,
    normalizeVolumeBoost,
    peakBoostDb,
};
export type {
    BuiltinPeakLookup,
    ComposeState,
    KnobValues,
    ParamUpdate,
    PresetLookup,
};
