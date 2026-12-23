/**
 * 音效反应式读取层（React hooks）：只读 store atoms，写全走命令式 audioEffect.xxx
 */
import { atom, useAtomValue } from 'jotai';
import { useMemo } from 'react';

import { currentEffectOf } from './catalog';
import { curveDb } from './curve';
import { eqSlotNodes, isEffectActive, knobValueOf } from './spec/compose';
import {
    availableAtom,
    catalogAtom,
    chainAtom,
    currentEffectIdAtom,
    effectStateAtom,
    engineStatusAtom,
    eqBandGainAtoms,
    eqPresetIdAtom,
    eqStateAtom,
    pendingImportAtom,
    volumeBoostAtom,
} from './store';

import type {
    CurrentEffect,
    CurrentEffectPreset,
    EngineStatus,
    InstalledPackSummary,
    PendingImport,
    PresetSummary,
} from './types';

/**
 * 当前平台是否提供音效（Android 且 setup 读回了选择；false 时入口应隐藏）
 * 只管入口显隐，与引擎能不能出声无关（那个看 useEngineStatus）
 */
function useAudioEffectAvailable(): boolean {
    return useAtomValue(availableAtom);
}

/**
 * 原生引擎状态：unlicensed / missing（非官方安装包 / 缺原生库）时音效页显示「当前安装包不支持音效」一类提示，
 * 入口照常显示（available 仍为 true），选择照常可改，只是听不到效果
 * pending = 启动探测还没结束：别当成不支持（一般打开音效页前就落定了）
 */
function useEngineStatus(): EngineStatus {
    return useAtomValue(engineStatusAtom);
}

/** 组出来的链是开态链（有尾部限幅器；拖动中只在翻转时通知） */
const activeAtom = atom(get => isEffectActive(get(chainAtom)));

/**
 * 当前音效是否生效：均衡与音效都不做实际处理（如「原声」+「无」）、音量提升为 0 时为 false，即「已关闭」
 * 只看用户的选择，与引擎能不能出声无关（那个看 useEngineStatus）
 */
function useAudioEffectActive(): boolean {
    return useAtomValue(activeAtom);
}

/** 10 段图形均衡增益（dB）；选中音效包里的均衡预设时它是切过去之前的曲线，画曲线请用 useEqCurve */
function useEqGains(): readonly number[] {
    return useAtomValue(eqStateAtom).gains;
}

/** 选中的均衡预设完整 id；null = 自定义（只在 id 变了时重渲染，拖频段不影响） */
function useEqPresetId(): string | null {
    return useAtomValue(eqPresetIdAtom);
}

const ZERO_ATOM = atom(0);

/** 第 index 段（0..9）的增益（dB）：只在这一段变了时重渲染；越界按 0 */
function useEqBandGain(index: number): number {
    return useAtomValue(eqBandGainAtoms[index] ?? ZERO_ATOM);
}

/** 可选的均衡预设（内置在前，音效包在后） */
function useEqPresets(): readonly PresetSummary[] {
    return useAtomValue(catalogAtom).eqPresets;
}

/** 可选的音效（内置在前，音效包在后） */
function useEffectPresets(): readonly PresetSummary[] {
    return useAtomValue(catalogAtom).effectPresets;
}

/** 选中的音效完整 id；null = 无（拖旋钮不重渲染） */
function useCurrentEffectId(): string | null {
    return useAtomValue(currentEffectIdAtom);
}

/**
 * 当前音效某个旋钮的当前值（0..1）：只在这个值变了时重渲染；没选音效 / 没有这个旋钮 → null
 * 拖旋钮时让旋钮区自己订阅它，别让整个音效列表跟着 useCurrentEffect 重渲染
 */
function useKnobValue(knobId: string): number | null {
    const valueAtom = useMemo(
        () =>
            atom(get => {
                const { presetId, knobs } = get(effectStateAtom);
                const preset = presetId
                    ? get(catalogAtom).presets.get(presetId)
                    : undefined;
                const knob = preset?.knobs.find(k => k.id === knobId);
                if (!preset || !knob) {
                    return null;
                }
                return knobValueOf(preset, knobId, knobs) ?? knob.default;
            }),
        [knobId],
    );
    return useAtomValue(valueAtom);
}

/** 当前音效与旋钮定义：只随选中的音效 / 目录变（拖旋钮不变） */
const currentEffectPresetAtom = atom(get => {
    const presetId = get(currentEffectIdAtom);
    const current = presetId
        ? currentEffectOf(get(catalogAtom), { presetId, knobs: {} })
        : null;
    if (!current) {
        return null;
    }
    const preset: CurrentEffectPreset = {
        preset: current.preset,
        knobs: current.knobs.map(({ id, label, builtinLabel, range }) =>
            range
                ? { id, label, builtinLabel, range }
                : { id, label, builtinLabel },
        ),
    };
    return preset;
});

/**
 * 当前音效与旋钮定义，不含旋钮当前值；没选 → null
 * 只要名称 / 图标 / 旋钮列表的地方用它：拖旋钮不重渲染（当前值用 useKnobValue）
 */
function useCurrentEffectPreset(): CurrentEffectPreset | null {
    return useAtomValue(currentEffectPresetAtom);
}

/** 当前音效及旋钮当前值；没选 → null（拖旋钮时跟着重渲染，只给要显示实时读数的地方用） */
function useCurrentEffect(): CurrentEffect | null {
    const catalog = useAtomValue(catalogAtom);
    const effect = useAtomValue(effectStateAtom);
    return useMemo(() => currentEffectOf(catalog, effect), [catalog, effect]);
}

/** 音量提升（dB，0 = 关闭） */
function useVolumeBoost(): number {
    return useAtomValue(volumeBoostAtom);
}

/** 已安装的音效包 */
function useInstalledPacks(): readonly InstalledPackSummary[] {
    return useAtomValue(catalogAtom).packs;
}

/** 深链导入的进行态；null = 没有 */
function usePendingImport(): PendingImport | null {
    return useAtomValue(pendingImportAtom);
}

/**
 * 「自定义」的曲线：正在用自定义就是当前曲线，否则是切回自定义时会恢复的快照（没有快照就是当前曲线）
 * 选着预设拖别的东西时引用不变，迷你曲线不跟着重算
 */
const customGainsAtom = atom(get => {
    const eq = get(eqStateAtom);
    return eq.presetId === undefined ? eq.gains : eq.customGains ?? eq.gains;
});
const NO_GAINS_ATOM = atom<readonly number[] | null>(null);

/**
 * 任一均衡预设在各频率上的增益（dB），给预设网格 / 菜单摘要的迷你曲线用
 * presetId = null 表示「自定义」；查不到的预设按平直
 * freqs 请传稳定引用（模块常量或 useMemo）；选的是具体预设时拖频段不重渲染
 */
function useEqPresetCurve(
    presetId: string | null,
    freqs: readonly number[],
): number[] {
    const catalog = useAtomValue(catalogAtom);
    const customGains = useAtomValue(
        presetId === null ? customGainsAtom : NO_GAINS_ATOM,
    );
    return useMemo(() => {
        const nodes = eqSlotNodes(
            presetId === null
                ? { eq: { gains: customGains ?? [] }, effect: {} }
                : { eq: { gains: [], presetId }, effect: {} },
            id => catalog.presets.get(id),
        );
        return curveDb(nodes, freqs);
    }, [catalog, customGains, presetId, freqs]);
}

/**
 * 均衡器槽在各频率上的增益（dB），给界面画曲线；自定义 / 内置预设 / 音效包预设都适用
 * freqs 请传稳定引用（模块常量或 useMemo），否则每次渲染都重算；未变化频段的响应会复用
 */
function useEqCurve(freqs: readonly number[]): number[] {
    const catalog = useAtomValue(catalogAtom);
    const eq = useAtomValue(eqStateAtom);
    return useMemo(() => {
        const nodes = eqSlotNodes({ eq, effect: {} }, id =>
            catalog.presets.get(id),
        );
        return curveDb(nodes, freqs);
    }, [catalog, eq, freqs]);
}

export {
    useAudioEffectActive,
    useAudioEffectAvailable,
    useCurrentEffect,
    useCurrentEffectId,
    useCurrentEffectPreset,
    useEffectPresets,
    useEngineStatus,
    useEqBandGain,
    useEqCurve,
    useEqGains,
    useEqPresetCurve,
    useEqPresetId,
    useEqPresets,
    useInstalledPacks,
    useKnobValue,
    usePendingImport,
    useVolumeBoost,
};
