/**
 * 音效模块运行时反应式态（jotai atoms，AudioEffect 类是唯一 writer）
 * enabled / eq / effect / packs 是持久化选择的反应式镜像；拖动中（preview）只改 atom、松手才落库
 * catalog 由已安装包派生（内置预设 + 包内预设）
 */
import { atom } from 'jotai';

import { buildCatalog } from './catalog';
import { irUri } from './paths';
import { flatGains } from './persisted';
import { GRAPHIC_EQ } from './spec/limits';

import type { BuiltinEffect } from './spec/types';
import type {
    EffectState,
    EngineStatus,
    EqState,
    InstalledPack,
    PendingImport,
} from './types';

/** 当前平台能否用音效（Android = true）；setup 后确定，false = 隐藏入口 */
const availableAtom = atom(false);

/** 总开关 */
const enabledAtom = atom(false);

/** 均衡器槽选择 */
const eqStateAtom = atom<EqState>({ gains: flatGains() });

/** 细粒度派生：只在各自的值变了时通知（拖一个频段不重渲染预设 chips 与其他频段） */
const eqPresetIdAtom = atom(get => get(eqStateAtom).presetId ?? null);
const eqBandGainAtoms = GRAPHIC_EQ.freqs.map((_, i) =>
    atom(get => get(eqStateAtom).gains[i] ?? 0),
);

/** 音效槽选择 */
const effectStateAtom = atom<EffectState>({ knobs: {} });

const currentEffectIdAtom = atom(get => get(effectStateAtom).presetId ?? null);

/**
 * 「按住对比」旁路中：只在运行时把均衡器当平直发链，不落库；任何落库改动或拖动都会结束它
 * 界面据此显示对比态（别处落库清掉旁路时按钮跟着复原）
 */
const eqBypassedAtom = atom(false);

/** 已安装音效包 */
const installedPacksAtom = atom<readonly InstalledPack[]>([]);

/** 引擎给的内置音效清单 */
const builtinEffectsAtom = atom<readonly BuiltinEffect[]>([]);

/** 预设目录（派生） */
const catalogAtom = atom(get =>
    buildCatalog(get(installedPacksAtom), get(builtinEffectsAtom), irUri),
);

/** 原生引擎状态；启动探测完成前是 pending；unlicensed / missing 时界面提示「当前安装包不支持音效」一类 */
const engineStatusAtom = atom<EngineStatus>('pending');

/** 深链导入的进行态；null = 没有 */
const pendingImportAtom = atom<PendingImport | null>(null);

export {
    availableAtom,
    currentEffectIdAtom,
    eqBandGainAtoms,
    eqBypassedAtom,
    eqPresetIdAtom,
    builtinEffectsAtom,
    engineStatusAtom,
    catalogAtom,
    effectStateAtom,
    enabledAtom,
    eqStateAtom,
    installedPacksAtom,
    pendingImportAtom,
};
