/**
 * 音效模块运行时反应式态（jotai atoms，AudioEffect 类是唯一 writer）
 * eq / effect / volumeBoost / packs 是持久化选择的反应式镜像；拖动中（preview）只改 atom、松手才落库
 * catalog 由已安装包派生（内置预设 + 包内预设）；chain 由选择与目录派生（发给原生的整链）
 */
import { atom } from 'jotai';

import { buildCatalog } from './catalog';
import { irUri } from './paths';
import { flatGains } from './persisted';
import { builtinPeakGainDb } from './spec/builtins';
import { composeChain } from './spec/compose';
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

/** 均衡器槽选择 */
const eqStateAtom = atom<EqState>({ gains: flatGains() });

/** 细粒度派生：只在各自的值变了时通知（拖一个频段不重渲染预设 chips 与其他频段） */
const eqPresetIdAtom = atom(get => get(eqStateAtom).presetId ?? null);
const eqBandGainAtoms = GRAPHIC_EQ.freqs.map((_, i) =>
    atom(get => get(eqStateAtom).gains[i] ?? 0),
);

/** 音效槽选择 */
const effectStateAtom = atom<EffectState>({ knobs: {} });

/** 音量提升（dB）；与均衡、音效无关，切预设不变 */
const volumeBoostAtom = atom(0);

const currentEffectIdAtom = atom(get => get(effectStateAtom).presetId ?? null);

/** 已安装音效包 */
const installedPacksAtom = atom<readonly InstalledPack[]>([]);

/** 引擎给的内置音效清单 */
const builtinEffectsAtom = atom<readonly BuiltinEffect[]>([]);

/** 预设目录（派生） */
const catalogAtom = atom(get =>
    buildCatalog(get(installedPacksAtom), get(builtinEffectsAtom), irUri),
);

/**
 * 当前选择组出来的整链（派生）：均衡与音效都不做实际处理（如「原声」+「无」）、音量提升为 0 时是关态链
 * （只有共用余量 _sharedHeadroom）= 音效关闭；拖动中跟着 atom 变；原生同步与界面的「是否生效」（isEffectActive）共用这一份
 */
const chainAtom = atom(get => {
    const catalog = get(catalogAtom);
    const peaks = new Map(
        get(builtinEffectsAtom).map(e => [e.id, builtinPeakGainDb(e)]),
    );
    return composeChain(
        {
            eq: get(eqStateAtom),
            effect: get(effectStateAtom),
            volumeBoostDb: get(volumeBoostAtom),
        },
        id => catalog.presets.get(id),
        builtinId => peaks.get(builtinId) ?? 0,
    );
});

/** 原生引擎状态；启动探测完成前是 pending；unlicensed / missing 时界面提示「当前安装包不支持音效」一类 */
const engineStatusAtom = atom<EngineStatus>('pending');

/** 深链导入的进行态；null = 没有 */
const pendingImportAtom = atom<PendingImport | null>(null);

export {
    availableAtom,
    currentEffectIdAtom,
    eqBandGainAtoms,
    eqPresetIdAtom,
    builtinEffectsAtom,
    engineStatusAtom,
    catalogAtom,
    chainAtom,
    effectStateAtom,
    eqStateAtom,
    installedPacksAtom,
    pendingImportAtom,
    volumeBoostAtom,
};
