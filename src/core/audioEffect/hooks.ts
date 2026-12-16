/**
 * 音效反应式读取层（React hooks）：只读 store atoms，写全走命令式 audioEffect.xxx
 */
import { atom, useAtomValue } from 'jotai';
import { useMemo } from 'react';

import { currentEffectOf } from './catalog';
import { curveDb } from './curve';
import { eqSlotNodes, knobValueOf } from './spec/compose';
import {
    availableAtom,
    catalogAtom,
    currentEffectIdAtom,
    effectStateAtom,
    enabledAtom,
    engineStatusAtom,
    eqBandGainAtoms,
    eqPresetIdAtom,
    eqStateAtom,
    pendingImportAtom,
} from './store';

import type {
    CurrentEffect,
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

/** 总开关 */
function useAudioEffectEnabled(): boolean {
    return useAtomValue(enabledAtom);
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

/** 当前音效及旋钮当前值；没选 → null */
function useCurrentEffect(): CurrentEffect | null {
    const catalog = useAtomValue(catalogAtom);
    const effect = useAtomValue(effectStateAtom);
    return useMemo(() => currentEffectOf(catalog, effect), [catalog, effect]);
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
 * 均衡器槽在各频率上的增益（dB），给界面画曲线；自定义 / 内置预设 / 音效包预设都适用
 * freqs 请传稳定引用（模块常量或 useMemo），否则每次渲染都重算；未变化频段的响应会复用
 */
function useEqCurve(freqs: readonly number[]): number[] {
    const catalog = useAtomValue(catalogAtom);
    const eq = useAtomValue(eqStateAtom);
    return useMemo(() => {
        const nodes = eqSlotNodes({ enabled: true, eq, effect: {} }, id =>
            catalog.presets.get(id),
        );
        return curveDb(nodes, freqs);
    }, [catalog, eq, freqs]);
}

export {
    useAudioEffectAvailable,
    useAudioEffectEnabled,
    useCurrentEffect,
    useCurrentEffectId,
    useEffectPresets,
    useEngineStatus,
    useEqBandGain,
    useEqCurve,
    useEqGains,
    useEqPresetId,
    useEqPresets,
    useInstalledPacks,
    useKnobValue,
    usePendingImport,
};
