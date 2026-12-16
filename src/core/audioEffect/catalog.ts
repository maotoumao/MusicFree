/**
 * 预设目录：内置预设 + 已安装包里的预设 → 按完整 id 查找，以及给界面用的摘要
 * 包内预设对外的 id 是 `<pack.id>/<preset.id>`；convolver.ir 在这里从 `<sha1>.wav` 拼成 file:// 绝对路径
 */
import { builtinEffectPreset } from './spec/builtins';
import { knobValueOf } from './spec/compose';
import { rewriteIrPaths } from './spec/manifest';
import {
    BUILTIN_EQ_PRESETS,
    BUILTIN_PREFIX,
    isBuiltinPresetId,
} from './spec/presets';

import type { BuiltinEffect, EffectPreset, PresetKind } from './spec/types';
import type {
    EffectState,
    CurrentEffect,
    InstalledPack,
    InstalledPackSummary,
    KnobView,
    PackSource,
    PresetSummary,
} from './types';

interface PresetCatalog {
    /** 完整 id → 可直接编排的预设（id 已是完整 id，ir 已是绝对路径） */
    presets: ReadonlyMap<string, EffectPreset>;
    /** 完整 id → 摘要 */
    summaries: ReadonlyMap<string, PresetSummary>;
    eqPresets: readonly PresetSummary[];
    effectPresets: readonly PresetSummary[];
    packs: readonly InstalledPackSummary[];
    /** 内置音效的预设 id → 引擎清单项（旋钮的实际范围 / 步进） */
    builtinEffects: ReadonlyMap<string, BuiltinEffect>;
}

/** 内置「原声」（平直）均衡预设：预设排序与旧版均衡迁移都要认它 */
const FLAT_EQ_PRESET_ID = `${BUILTIN_PREFIX}flat`;

function packPresetId(packId: string, presetId: string): string {
    return `${packId}/${presetId}`;
}

/**
 * 包 id → 来源：APO 文本与单个 wav 导入时的 id 由 spec/packId 按内容生成（`apo-` / `wav-` 前缀），其余都是 .mfeffect
 * 只看前缀：.mfeffect 作者自己起了同前缀的 id 也按前缀算，只影响图标和副标题
 */
function packSourceOf(packId: string): PackSource {
    if (packId.startsWith('apo-')) {
        return 'apo';
    }
    if (packId.startsWith('wav-')) {
        return 'impulse';
    }
    return 'pack';
}

function builtinSummary(preset: EffectPreset): PresetSummary {
    return {
        id: preset.id,
        kind: preset.kind,
        builtin: true,
        name: preset.name,
    };
}

/**
 * @param builtins 引擎给的内置音效清单（取不到时为空）
 * 音效包里的预设与内置预设同 id（包 id 恰好叫 builtin）时内置的优先，包里那个不出现
 */
function buildCatalog(
    packs: readonly InstalledPack[],
    builtins: readonly BuiltinEffect[],
    irUri: (name: string) => string,
): PresetCatalog {
    const presets = new Map<string, EffectPreset>();
    const summaries = new Map<string, PresetSummary>();
    const byKind: Record<PresetKind, PresetSummary[]> = { eq: [], effect: [] };
    const builtinEffects = new Map<string, BuiltinEffect>();
    const builtinPresets = builtins.map(effect => {
        const preset = builtinEffectPreset(effect);
        builtinEffects.set(preset.id, effect);
        return preset;
    });
    for (const preset of [...BUILTIN_EQ_PRESETS, ...builtinPresets]) {
        const summary = builtinSummary(preset);
        presets.set(preset.id, preset);
        summaries.set(preset.id, summary);
        byKind[preset.kind].push(summary);
    }
    const packSummaries: InstalledPackSummary[] = [];
    for (const pack of packs) {
        const own: PresetSummary[] = [];
        for (const preset of pack.presets) {
            const id = packPresetId(pack.id, preset.id);
            if (presets.has(id)) {
                continue;
            }
            const summary: PresetSummary = {
                id,
                kind: preset.kind,
                builtin: false,
                name: preset.name,
                packId: pack.id,
                packName: pack.name,
            };
            presets.set(id, {
                ...preset,
                id,
                nodes: rewriteIrPaths(preset.nodes, irUri),
            });
            summaries.set(id, summary);
            byKind[preset.kind].push(summary);
            own.push(summary);
        }
        packSummaries.push({
            id: pack.id,
            source: packSourceOf(pack.id),
            name: pack.name,
            author: pack.author,
            description: pack.description,
            license: pack.license,
            homepage: pack.homepage,
            presets: own,
            installedAt: pack.installedAt,
        });
    }
    return {
        presets,
        summaries,
        eqPresets: byKind.eq,
        effectPresets: byKind.effect,
        packs: packSummaries,
        builtinEffects,
    };
}

/** 当前音效 + 各旋钮当前值；没选或查不到 → null */
function currentEffectOf(
    catalog: PresetCatalog,
    effect: EffectState,
): CurrentEffect | null {
    const id = effect.presetId;
    const preset = id ? catalog.presets.get(id) : undefined;
    const summary = id ? catalog.summaries.get(id) : undefined;
    if (!preset || !summary || preset.kind !== 'effect') {
        return null;
    }
    const builtin = catalog.builtinEffects.get(preset.id);
    return {
        preset: summary,
        knobs: preset.knobs.map(knob => {
            const view: KnobView = {
                id: knob.id,
                label: knob.label,
                builtinLabel: isBuiltinPresetId(preset.id),
                value:
                    knobValueOf(preset, knob.id, effect.knobs) ?? knob.default,
            };
            const spec = builtin?.knobs.find(k => k.id === knob.id);
            if (spec) {
                view.range = { min: spec.min, max: spec.max, step: spec.step };
            }
            return view;
        }),
    };
}

export {
    buildCatalog,
    currentEffectOf,
    FLAT_EQ_PRESET_ID,
    packPresetId,
    packSourceOf,
};
export type { PresetCatalog };
