/**
 * 音效预设 / 旋钮的展示名：内置的 name 是 i18n 短 key（均衡预设取自共用核心，音效与旋钮取自引擎清单），
 * 这里映射成本地化文案；音效包里的是原文，原样显示
 * 表里没有的内置短 key（引擎以后新增的）也原样显示，不猜也不隐藏
 * 音效的一句话描述也在这里：内置的按 nameKey 查文案，音效包里的写来自哪个包
 *
 * 独立于音效页：设置页 / 正在播放页的入口摘要也要它，几处必须同名
 */
import { useT } from '@/i18n';

import type { KnobView, PresetSummary } from '@/core/audioEffect';
import type { PlainKey } from '@/i18n';

type PresetLabelSource = Pick<PresetSummary, 'builtin' | 'kind' | 'name'>;
type PresetDescriptionSource = Pick<
    PresetSummary,
    'builtin' | 'kind' | 'name' | 'packName'
>;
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

/** 引擎内置音效 nameKey → 一句话描述 */
const EFFECT_DESCRIPTION_KEYS: Record<string, PlainKey> = {
    bassBoost: 'media.audioEffect.effectDescription.bassBoost',
    vocalBoost: 'media.audioEffect.effectDescription.vocalBoost',
    clarity: 'media.audioEffect.effectDescription.clarity',
    wideStereo: 'media.audioEffect.effectDescription.wideStereo',
    crossfeed: 'media.audioEffect.effectDescription.crossfeed',
    nightMode: 'media.audioEffect.effectDescription.nightMode',
    concert: 'media.audioEffect.effectDescription.concert',
    studio: 'media.audioEffect.effectDescription.studio',
    ktv: 'media.audioEffect.effectDescription.ktv',
    hall: 'media.audioEffect.effectDescription.hall',
    surround: 'media.audioEffect.effectDescription.surround',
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

/**
 * 音效的一句话描述；随语言变化
 * 内置的按 nameKey 查（引擎新增、表里没有的返回 undefined）；音效包里的写「来自「包名」」；均衡预设没有描述
 */
function usePresetDescription(): (
    preset: PresetDescriptionSource,
) => string | undefined {
    const t = useT();
    return preset => {
        if (preset.kind !== 'effect') {
            return undefined;
        }
        if (!preset.builtin) {
            return preset.packName
                ? t('media.audioEffect.effectFromPack', {
                      pack: preset.packName,
                  })
                : undefined;
        }
        const key = lookup(EFFECT_DESCRIPTION_KEYS, preset.name);
        return key ? t(key) : undefined;
    };
}

export { useKnobLabel, usePresetDescription, usePresetLabel };
