/**
 * 内置均衡预设（设计 §4.3）：12 条 10 段曲线
 * id 形如 `builtin/pop`；name 是 i18n 短 id（各端按短 id 查文案）
 * 内置**音效**（演唱会、KTV 等）随闭源引擎分发，清单经引擎接口取得，见 builtins.ts（契约 §11）
 *
 * 取值原则：曲线参照 AOSP 系统预设的走向（迁移时同名对应），但正增益普遍收在 +6 dB 以内、
 * 并在相对的频段做少量衰减来表达「倾向」，避免增益余量把整体音量压得太低
 *
 * 移动端 src/core/audioEffect/spec 与桌面端 src/common/audioEffect 按桌面端 Prettier 配置格式化后内容一致。
 * 本目录只允许纯 TS、零外部 import（只能 import 目录内文件），不依赖 RN / Node / DOM。
 */
import { graphicEqNode } from './compose';

import type { EffectPreset } from './types';

const BUILTIN_PREFIX = 'builtin/';

/** 10 段图形均衡曲线（31 Hz … 16 kHz，dB） */
type GraphicCurve = readonly [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
];

/** 均衡预设的短 id → 曲线 */
const EQ_CURVES = {
    /** 原声：平直；AOSP 的 Normal 与 Flat 都迁到这里 */
    flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    /** 流行：中频前移、托出人声（AOSP Pop 在 910 Hz 附近隆起），两端轻微收 */
    pop: [-1.5, -0.5, 1, 2.5, 3.5, 3, 1.5, 0, -0.5, -1],
    /** 摇滚：经典「微笑」曲线，低频鼓、高频镲片都提，中低频略收 */
    rock: [4.5, 3.5, 2, 0, -1.5, -1, 1, 2.5, 3.5, 4],
    /** 古典：温和的等响补偿，两端轻提、中频不动，保持乐器原貌 */
    classical: [3, 2.5, 1.5, 0.5, 0, -0.5, 0, 1.5, 2.5, 3],
    /** 爵士：低频温暖、中频平顺、高频通透（AOSP Jazz 的走向） */
    jazz: [3, 2.5, 1.5, 1, -1, -1.5, -0.5, 1, 2.5, 3.5],
    /** 舞曲：强调 60 Hz 以下的底鼓与 2–4 kHz 的打击感 */
    dance: [5.5, 5, 3, 0.5, 0, 1, 2, 3, 2, 1],
    /** 民谣：木吉他的低频饱满与 2–4 kHz 的拨弦细节，顶端略收 */
    folk: [2, 1.5, 0.5, 0, 0, 0.5, 1.5, 2, 0.5, -1],
    /** 重金属：低频厚度加上 500 Hz–2 kHz 的失真吉他中频（AOSP 在 910 Hz 拉得很猛，这里收敛） */
    heavyMetal: [3.5, 3, 1.5, 1, 2.5, 4, 3.5, 2, 1, 0],
    /** 嘻哈：重低音 + 人声清晰度，中频轻收 */
    hipHop: [5, 4.5, 3, 1.5, 0, -0.5, 0.5, 1, 1.5, 2.5],
    /** 人声：衰减低频浑浊，提升 1–4 kHz 的可懂度区 */
    vocal: [-2, -2, -1, 0, 1.5, 3, 3.5, 2.5, 1, -0.5],
    /** 低音：250 Hz 以下逐级抬升 */
    bass: [6, 5, 3.5, 1.5, 0, 0, 0, 0, 0, 0],
    /** 高音：2 kHz 以上逐级抬升 */
    treble: [0, 0, 0, 0, 0, 0.5, 1.5, 3.5, 5, 6],
} as const satisfies Record<string, GraphicCurve>;

type BuiltinEqId = keyof typeof EQ_CURVES;

function eqPreset(shortId: BuiltinEqId): EffectPreset {
    return {
        id: BUILTIN_PREFIX + shortId,
        name: shortId,
        kind: 'eq',
        nodes: [graphicEqNode(EQ_CURVES[shortId], 'graphic')],
        knobs: [],
    };
}

const BUILTIN_EQ_PRESETS: readonly EffectPreset[] = (
    Object.keys(EQ_CURVES) as BuiltinEqId[]
).map(eqPreset);

const BUILTIN_PRESETS = new Map<string, EffectPreset>(
    BUILTIN_EQ_PRESETS.map(p => [p.id, p]),
);

function isBuiltinPresetId(id: string): boolean {
    return id.startsWith(BUILTIN_PREFIX);
}

function builtinEqPreset(id: string): EffectPreset | undefined {
    return BUILTIN_PRESETS.get(id);
}

/** 内置均衡预设的 10 段曲线（迁移 / UI 显示曲线用） */
function builtinEqCurve(id: string): readonly number[] | undefined {
    if (!isBuiltinPresetId(id)) {
        return undefined;
    }
    const shortId = id.slice(BUILTIN_PREFIX.length);
    return Object.prototype.hasOwnProperty.call(EQ_CURVES, shortId)
        ? EQ_CURVES[shortId as BuiltinEqId]
        : undefined;
}

export {
    BUILTIN_EQ_PRESETS,
    BUILTIN_PREFIX,
    builtinEqCurve,
    builtinEqPreset,
    isBuiltinPresetId,
};
export type { BuiltinEqId };
