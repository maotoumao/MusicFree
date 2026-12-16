/**
 * 音效预设 / 旋钮的展示名：内置的 name 是 i18n 短 key（均衡预设取自共用核心，音效与旋钮取自引擎清单），
 * 这里映射成本地化文案；音效包里的是原文，原样显示
 * 表里没有的内置短 key（引擎以后新增的）也原样显示，不猜也不隐藏
 *
 * 独立于音效页：设置页 / 正在播放页的入口摘要也要它，几处必须同名
 */
import { useT } from '@/i18n';

import type { KnobView, PresetSummary } from '@/core/audioEffect';
import type { PlainKey } from '@/i18n';

type PresetLabelSource = Pick<PresetSummary, 'builtin' | 'kind' | 'name'>;
type KnobLabelSource = Pick<KnobView, 'builtinLabel' | 'label'>;

/** 内置均衡预设短 id → 文案 */
const EQ_PRESET_KEYS: Record<string, PlainKey> = {
    flat: 'media.audioEffect.eqPreset.flat',
    pop: 'media.audioEffect.eqPreset.pop',
    rock: 'media.audioEffect.eqPreset.rock',
    classical: 'media.audioEffect.eqPreset.classical',
    jazz: 'media.audioEffect.eqPreset.jazz',
    dance: 'media.audioEffect.eqPreset.dance',
    folk: 'media.audioEffect.eqPreset.folk',
    heavyMetal: 'media.audioEffect.eqPreset.heavyMetal',
    hipHop: 'media.audioEffect.eqPreset.hipHop',
    vocal: 'media.audioEffect.eqPreset.vocal',
    bass: 'media.audioEffect.eqPreset.bass',
    treble: 'media.audioEffect.eqPreset.treble',
};

/** 引擎内置音效 nameKey → 文案 */
const EFFECT_KEYS: Record<string, PlainKey> = {
    bassBoost: 'media.audioEffect.effect.bassBoost',
    vocalBoost: 'media.audioEffect.effect.vocalBoost',
    clarity: 'media.audioEffect.effect.clarity',
    wideStereo: 'media.audioEffect.effect.wideStereo',
    crossfeed: 'media.audioEffect.effect.crossfeed',
    nightMode: 'media.audioEffect.effect.nightMode',
    concert: 'media.audioEffect.effect.concert',
    studio: 'media.audioEffect.effect.studio',
    ktv: 'media.audioEffect.effect.ktv',
    hall: 'media.audioEffect.effect.hall',
    surround: 'media.audioEffect.effect.surround',
};

/** 引擎内置旋钮 labelKey → 文案 */
const KNOB_KEYS: Record<string, PlainKey> = {
    intensity: 'media.audioEffect.knob.intensity',
    width: 'media.audioEffect.knob.width',
    space: 'media.audioEffect.knob.space',
    echo: 'media.audioEffect.knob.echo',
};

/** hasOwn：短 key 来自引擎 / 持久化，`constructor` 之类不能落到原型上 */
function lookup(table: Record<string, PlainKey>, key: string) {
    return Object.prototype.hasOwnProperty.call(table, key)
        ? table[key]
        : undefined;
}

/** 预设展示名；随语言变化 */
function usePresetLabel(): (preset: PresetLabelSource) => string {
    const t = useT();
    return preset => {
        if (!preset.builtin) {
            return preset.name;
        }
        const key = lookup(
            preset.kind === 'eq' ? EQ_PRESET_KEYS : EFFECT_KEYS,
            preset.name,
        );
        return key ? t(key) : preset.name;
    };
}

/** 旋钮展示名；随语言变化 */
function useKnobLabel(): (knob: KnobLabelSource) => string {
    const t = useT();
    return knob => {
        if (!knob.builtinLabel) {
            return knob.label;
        }
        const key = lookup(KNOB_KEYS, knob.label);
        return key ? t(key) : knob.label;
    };
}

export { useKnobLabel, usePresetLabel };
