/**
 * 音效规范类型：音效链（契约 §1）、预设与旋钮（§4）、.mfeffect manifest（§5）
 *
 * 移动端 src/core/audioEffect/spec 与桌面端 src/common/audioEffect 按桌面端 Prettier 配置格式化后内容一致。
 * 本目录只允许纯 TS、零外部 import（只能 import 目录内文件），不依赖 RN / Node / DOM。
 *
 * 这里的类型都是**校验之后**的形态：缺省字段已补默认值、数值已夹紧，读到即可直接用
 */
import type { EQ_FILTERS, NODE_TYPES } from './limits';

type EqFilter = (typeof EQ_FILTERS)[number];
type EffectNodeType = (typeof NODE_TYPES)[number];

/** eq 的一段；gain 只对 peaking / shelf 生效，其余类型恒为 0 也无妨 */
interface EqBand {
    filter: EqFilter;
    /** Hz */
    freq: number;
    /** RBJ 线性 Q（shelf 同样是 Q 形式，不是 S） */
    q: number;
    /** dB */
    gain: number;
}

interface NodeBase {
    /** 链内唯一，fxSetParam 按它寻址 */
    id: string;
    /** 旁路但保留参数 */
    bypass: boolean;
}

interface GainFx extends NodeBase {
    type: 'gain';
    db: number;
}

interface EqFx extends NodeBase {
    type: 'eq';
    bands: EqBand[];
}

interface StereoFx extends NodeBase {
    type: 'stereo';
    /** M/S 加宽：0 = 单声道，1 = 原样，2 = 最宽 */
    width: number;
}

interface CrossfeedFx extends NodeBase {
    type: 'crossfeed';
    /** Hz */
    cutoff: number;
    /** dB */
    feed: number;
}

interface CompressorFx extends NodeBase {
    type: 'compressor';
    threshold: number;
    ratio: number;
    knee: number;
    attack: number;
    release: number;
    makeup: number;
}

interface LimiterFx extends NodeBase {
    type: 'limiter';
    ceiling: number;
    release: number;
}

interface ReverbFx extends NodeBase {
    type: 'reverb';
    roomSize: number;
    damping: number;
    width: number;
    wet: number;
    dry: number;
    preDelay: number;
}

interface ConvolverFx extends NodeBase {
    type: 'convolver';
    /** 链里是 file:// 绝对路径；包内是相对路径（如 ir/hall.wav） */
    ir: string;
    wet: number;
    dry: number;
    normalize: boolean;
}

/**
 * 内置音效（引擎内部展开成子链）：id 既是节点 id，也是引擎里内置音效的 id，
 * 所以同一条链里同一个内置音效最多出现一次；knobs 是旋钮名 → 值（引擎负责夹紧，未知旋钮名引擎忽略）
 * 拖动时 fxSetParam(id, <旋钮名>, 值)
 */
interface BuiltinFx extends NodeBase {
    type: 'builtin';
    knobs: Record<string, number>;
}

type EffectNode =
    | GainFx
    | EqFx
    | StereoFx
    | CrossfeedFx
    | CompressorFx
    | LimiterFx
    | ReverbFx
    | ConvolverFx
    | BuiltinFx;

/** 交给原生 / Web Audio 执行的扁平链 */
interface EffectChain {
    version: number;
    nodes: EffectNode[];
}

/** 旋钮驱动的一个参数：0..1 线性映射到 from..to */
interface KnobTarget {
    /** 预设内的节点 id */
    node: string;
    /** 与 fxSetParam 同一寻址（如 db、bands.2.gain） */
    param: string;
    from: number;
    to: number;
}

interface Knob {
    id: string;
    /** 内置预设是 i18n 短 key，音效包里是原文 */
    label: string;
    /** 0..1 */
    default: number;
    targets: KnobTarget[];
}

type PresetKind = 'eq' | 'effect';

/** 引擎清单里的一个旋钮（形状以引擎 Builtins.h 为准；目前引擎给的都是 0..1） */
interface BuiltinKnobSpec {
    /** 旋钮名：链里 knobs 的键，也是 fxSetParam 的 param */
    id: string;
    /** i18n 短 key */
    labelKey: string;
    min: number;
    max: number;
    default: number;
    /** 0 = 连续 */
    step: number;
}

/**
 * 引擎能力（契约 §11）：校验音效包时用
 * - chainVersion：引擎能力版本（新增节点类型或内置音效 id 都 +1）；取引擎给的与 SUPPORTED_CHAIN_VERSION 的较小者
 * - builtins：引擎认识的内置音效 id → 旋钮清单；省略 = 不核对（读回已安装包的索引时用：安装时已核对过）
 */
interface EngineSupport {
    chainVersion: number;
    builtins?: ReadonlyMap<string, readonly BuiltinKnobSpec[]>;
}

/** 引擎给的内置音效清单；chainVersion 缺省 = 引擎没报（旧形状：直接是数组） */
interface BuiltinList {
    chainVersion?: number;
    effects: BuiltinEffect[];
}

/** 引擎清单里的一个内置音效 */
interface BuiltinEffect {
    id: string;
    /** i18n key（各端按它查文案） */
    nameKey: string;
    knobs: BuiltinKnobSpec[];
    /** 旋钮全范围内的最大正增益（dB，小信号最坏情况）；引擎没给时为 undefined */
    maxGainDb?: number;
    /**
     * 满幅输入下的峰值增益（dB，计入增益余量；通常小于 maxGainDb，压缩类约 0）；引擎没给时为 undefined，
     * 余量按 builtinPeakGainDb 的回退规则取（peakGainDb → maxGainDb → 0）
     */
    peakGainDb?: number;
}

/**
 * 预设：内置的 id 形如 `builtin/pop`、name 是 i18n 短 id；
 * 音效包内的 id 是包内 id，对外完整 id 为 `<pack.id>/<preset.id>`，name 是原文
 */
interface EffectPreset {
    id: string;
    name: string;
    kind: PresetKind;
    nodes: EffectNode[];
    knobs: Knob[];
}

/** 音效包 manifest（校验后） */
interface PackManifest {
    format: number;
    id: string;
    name: string;
    chainVersion: number;
    author?: string;
    description?: string;
    license?: string;
    homepage?: string;
    presets: EffectPreset[];
}

/** 整包导入失败的原因 */
type PackErrorCode =
    | 'invalid'
    | 'maybeNeedsUpdate'
    | 'tooLarge'
    | 'missingIr'
    | 'irTooLong';
/** 单个预设被丢弃的原因 */
type PresetDropReason =
    | 'invalid'
    | 'maybeNeedsUpdate'
    | 'missingIr'
    | 'irTooLong';

/** 被丢弃的预设；id / name 是从原文里尽力取出的，取不到就缺省 */
interface DroppedPreset {
    /** 在 manifest.presets 里的下标 */
    index: number;
    id?: string;
    name?: string;
    reason: PresetDropReason;
}

type ParseManifestResult =
    | {
          ok: true;
          manifest: PackManifest;
          dropped: DroppedPreset[];
          /** 保留下来的预设引用到的 ir 相对路径（去重） */
          irRefs: string[];
      }
    | { ok: false; error: PackErrorCode; dropped: DroppedPreset[] };

export type {
    BuiltinEffect,
    BuiltinList,
    EngineSupport,
    BuiltinFx,
    BuiltinKnobSpec,
    CompressorFx,
    ConvolverFx,
    CrossfeedFx,
    DroppedPreset,
    EffectChain,
    EffectNode,
    EffectNodeType,
    EffectPreset,
    EqBand,
    EqFilter,
    EqFx,
    GainFx,
    Knob,
    KnobTarget,
    LimiterFx,
    PackErrorCode,
    PackManifest,
    ParseManifestResult,
    PresetDropReason,
    PresetKind,
    ReverbFx,
    StereoFx,
};
