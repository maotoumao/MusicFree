/**
 * 音效规范常量：版本号、各类上限、节点参数范围表（契约 §1、§4、§5.3）
 *
 * 移动端 src/core/audioEffect/spec 与桌面端 src/common/audioEffect 按桌面端 Prettier 配置格式化后内容一致。
 * 本目录只允许纯 TS、零外部 import（只能 import 目录内文件），不依赖 RN / Node / DOM。
 */

/**
 * 本 App 认识的音效链规范版本 = 引擎能力版本（契约 §11）：新增节点类型或内置音效 id 都 +1
 * 引擎接受 1 ≤ version ≤ 它自己的版本；JS 以引擎报的与本常量的较小者为准
 */
const SUPPORTED_CHAIN_VERSION = 1;
/** 本 App 认识的 .mfeffect 容器格式版本 */
const SUPPORTED_PACK_FORMAT = 1;

/** 一条链最多几个节点 */
const MAX_CHAIN_NODES = 16;
/** eq 节点最多几段 */
const MAX_EQ_BANDS = 20;
/**
 * 一个预设最多几个节点：增益余量 1 + 均衡器槽 7 + 音效槽 7 + 限幅器 1 = 16，
 * 保证任意组合都不超过链上限（契约 §11 补充）
 */
const MAX_PRESET_NODES = 7;
/** 一条链最多几个 convolver（引擎丢弃多余的；包里超出的预设判 invalid） */
const MAX_CONVOLVERS = 2;
/**
 * 卷积湿声的峰值增益上限（dB，归一化之后、乘 wet 之前）：引擎与桌面载入 IR 后按三分之一倍频程峰值
 * 把湿声压到不超过它（只压不抬），编排据此把 convolver 计入增益余量（契约 §11）
 */
const CONVOLVER_WET_PEAK_DB = 3;
/** JSON 嵌套深度上限：正常的 manifest / 清单不超过 6 层，挡住病态嵌套 */
const MAX_JSON_DEPTH = 32;

/**
 * 编排生成的槽位节点 id 前缀：包里的节点 id 不许以它开头，内置音效 id 也不会以它开头，
 * 所以槽位节点与 builtin 节点（id 就是引擎 id）永不撞名
 */
const SLOT_ID_PREFIX = '_';
/** 保留的包 id：内置预设用 `builtin/…`，包 id 叫 builtin 会与之混淆 */
const RESERVED_PACK_IDS = ['builtin'] as const;

/** 节点 id 长度上限 */
const NODE_ID_MAX = 64;
/** 包 / 预设 / 旋钮 id 长度上限 */
const ID_MAX = 128;
/** 包 / 预设 / 旋钮 id 允许的字符 */
const ID_PATTERN = /^[A-Za-z0-9._-]+$/;
/** 名称 / 作者等文本字段的长度上限（UTF-16 码元，超长截断） */
const TEXT_MAX = {
    name: 64,
    author: 256,
    description: 1000,
    license: 64,
    homepage: 256,
    knobLabel: 64,
} as const;

/** 一个包最多几个预设 */
const MAX_PACK_PRESETS = 32;
/** 一个预设最多几个旋钮 */
const MAX_KNOBS = 2;
/** 一个旋钮最多驱动几个参数 */
const MAX_KNOB_TARGETS = 8;
/** convolver.ir 路径长度上限 */
const IR_PATH_MAX = 256;

/** .mfeffect 体量上限（契约 §5.3） */
const PACK_LIMITS = {
    /** 压缩文件 */
    compressedBytes: 20 * 1024 * 1024,
    /** 解压总量（按实际读出字节累计） */
    totalBytes: 50 * 1024 * 1024,
    /** 条目数 */
    entries: 32,
    /** manifest.json */
    manifestBytes: 256 * 1024,
    /** 单个 wav */
    wavBytes: 10 * 1024 * 1024,
    /** 单个 wav 时长（秒） */
    wavSeconds: 4,
    /** 采样率下限 / 上限 */
    wavMinSampleRate: 8000,
    wavMaxSampleRate: 192000,
} as const;

/** Equalizer APO 文本上限 */
const APO_LIMITS = {
    lines: 1000,
    filters: 20,
    /** 文本字节数：与 manifest 同量级即可 */
    bytes: 256 * 1024,
} as const;

/** 单个连续参数的取值范围与默认值 */
interface ParamRange {
    min: number;
    max: number;
    default: number;
}

/** 各节点类型的数值参数（eq 的频段与 convolver.ir / normalize 另行处理） */
const NODE_PARAMS = {
    gain: {
        db: { min: -24, max: 12, default: 0 },
    },
    stereo: {
        width: { min: 0, max: 2, default: 1 },
    },
    crossfeed: {
        cutoff: { min: 300, max: 2000, default: 700 },
        feed: { min: 1, max: 15, default: 4.5 },
    },
    compressor: {
        threshold: { min: -60, max: 0, default: -18 },
        ratio: { min: 1, max: 20, default: 3 },
        knee: { min: 0, max: 24, default: 6 },
        attack: { min: 0.1, max: 100, default: 10 },
        release: { min: 10, max: 2000, default: 150 },
        makeup: { min: 0, max: 24, default: 0 },
    },
    limiter: {
        ceiling: { min: -12, max: 0, default: -1 },
        release: { min: 10, max: 500, default: 100 },
    },
    reverb: {
        roomSize: { min: 0, max: 1, default: 0.5 },
        damping: { min: 0, max: 1, default: 0.5 },
        width: { min: 0, max: 1, default: 1 },
        wet: { min: 0, max: 1, default: 0.25 },
        dry: { min: 0, max: 1, default: 1 },
        preDelay: { min: 0, max: 200, default: 0 },
    },
    convolver: {
        wet: { min: 0, max: 1, default: 0.3 },
        dry: { min: 0, max: 1, default: 1 },
    },
} as const satisfies Record<string, Record<string, ParamRange>>;

/** eq 频段的范围（filter 无默认，freq / q 必填，gain 缺省 0） */
const EQ_BAND_RANGE = {
    freq: { min: 20, max: 20000 },
    q: { min: 0.1, max: 10 },
    gain: { min: -24, max: 12, default: 0 },
} as const;

/** 频段滤波器类型 */
const EQ_FILTERS = [
    'peaking',
    'lowshelf',
    'highshelf',
    'lowpass',
    'highpass',
    'notch',
] as const;

/** 节点类型（链版本 1） */
const NODE_TYPES = [
    'gain',
    'eq',
    'stereo',
    'crossfeed',
    'compressor',
    'limiter',
    'reverb',
    'convolver',
    'builtin',
] as const;

/**
 * builtin 节点：内置音效随闭源引擎分发（契约 §11），链里只写 id 与旋钮值，由引擎展开成子链
 * 旋钮名的字符集与 id 相同；值要求有限数，知道引擎清单时按清单的范围夹紧，否则交引擎夹紧
 */
const BUILTIN_NODE = {
    maxKnobs: 16,
    knobNameMax: 64,
} as const;

/** 引擎给的内置音效清单：上限只为挡住异常数据 */
const BUILTIN_LIST_LIMITS = {
    effects: 64,
    nameKeyMax: 64,
    /** JSON 文本 */
    bytes: 64 * 1024,
} as const;

/** 图形均衡器：固定 10 段 peaking */
const GRAPHIC_EQ = {
    freqs: [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000],
    q: 1.41,
    /** UI 范围；链里仍按 eq 频段范围夹紧 */
    minGain: -12,
    maxGain: 12,
} as const;

/** 「音量提升」的取值（dB）：再高对本来就响的歌几乎没有增益，只会让限幅器压得更狠 */
const VOLUME_BOOST = { min: 0, max: 6, step: 1 } as const;

/** 链尾固定限幅器 */
const TAIL_LIMITER = { ceiling: -1, release: 100 } as const;

/** 增益余量计算的默认采样率（频响只看 20 Hz–20 kHz，取常见输出采样率即可） */
const RESPONSE_SAMPLE_RATE = 48000;

export {
    APO_LIMITS,
    BUILTIN_LIST_LIMITS,
    BUILTIN_NODE,
    CONVOLVER_WET_PEAK_DB,
    EQ_BAND_RANGE,
    EQ_FILTERS,
    GRAPHIC_EQ,
    ID_MAX,
    ID_PATTERN,
    IR_PATH_MAX,
    MAX_CHAIN_NODES,
    MAX_CONVOLVERS,
    MAX_EQ_BANDS,
    MAX_JSON_DEPTH,
    MAX_KNOB_TARGETS,
    MAX_KNOBS,
    MAX_PACK_PRESETS,
    MAX_PRESET_NODES,
    NODE_ID_MAX,
    NODE_PARAMS,
    NODE_TYPES,
    PACK_LIMITS,
    RESERVED_PACK_IDS,
    RESPONSE_SAMPLE_RATE,
    SLOT_ID_PREFIX,
    SUPPORTED_CHAIN_VERSION,
    SUPPORTED_PACK_FORMAT,
    TAIL_LIMITER,
    TEXT_MAX,
    VOLUME_BOOST,
};
export type { ParamRange };
