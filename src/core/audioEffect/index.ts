/**
 * 音效模块：用户选择（总开关 / 均衡器 / 音效 + 旋钮 / 已安装包）的业务属主
 * 选择 → composeChain → 原生 fxSetChain；拖动走 fxSetParam，松手才落库并整链同步（见 EngineSync）
 * config 是持久化真相源，atoms 是反应式镜像（读写见 SelectionStore）；外部改了这些键（备份恢复）时重新读回
 * 只在 Android 提供（iOS 无原生实现，available 为 false）；引擎不可用（未授权 / 缺库）时选择照常落库，只是不发链
 * 导入 / 删包见 ImportFlow
 */
import { os } from '@/infra/device';
import { atomStore } from '@/utils/atomStore';

import { EngineLink } from './engine';
import { ImportFlow } from './importFlow';
import { migrateLegacyEq } from './legacyEq';
import {
    eqExportSource,
    exportPreset as writeExport,
    withCurrentKnobs,
} from './pack/exporter';
import { PackImporter } from './pack/importer';
import { PackStore } from './pack/packStore';
import { flatGains, readEqState } from './persisted';
import { customEq, reconcileSelection, SelectionStore } from './selection';
import { builtinPeakGainDb } from './spec/builtins';
import { composeChain } from './spec/compose';
import { GRAPHIC_EQ } from './spec/limits';
import { builtinEqCurve } from './spec/presets';
import {
    availableAtom,
    builtinEffectsAtom,
    catalogAtom,
    effectStateAtom,
    enabledAtom,
    engineStatusAtom,
    eqBypassedAtom,
    eqStateAtom,
    installedPacksAtom,
} from './store';

import type { EffectChain, EffectPreset } from './spec/types';
import type {
    AudioEffectDeps,
    AudioEffectStats,
    ConfirmImportResult,
    EqState,
    IAudioEffect,
    PrepareImportResult,
} from './types';
import type { IConfig } from '@/core/config';

function clamp(value: number, min: number, max: number): number {
    return value < min ? min : value > max ? max : value;
}

class AudioEffect implements IAudioEffect {
    readonly #config: IConfig;
    readonly #packs: PackStore;
    readonly #importer: PackImporter;
    readonly #selection: SelectionStore;
    readonly #imports: ImportFlow;
    readonly #engine = new EngineLink(status =>
        atomStore.set(engineStatusAtom, status),
    );
    #setupPromise: Promise<void> | null = null;
    /** 包列表是完整读回的：之前包里的预设查不到才算失效 */
    #packsKnown = false;
    /** setup 的异步部分做完了（之后清单补取成功要自己复核目录、重发链） */
    #settled = false;
    /** 均衡器手势开始前的选择（beginEqGesture 记下，cancel 时恢复） */
    #eqGesture: { eq: EqState; enabled: boolean } | undefined;

    constructor(deps: AudioEffectDeps) {
        this.#config = deps.config;
        this.#packs = new PackStore(deps.config);
        this.#importer = new PackImporter(this.#packs);
        this.#selection = new SelectionStore(deps.config);
        this.#imports = new ImportFlow({
            importer: this.#importer,
            packs: this.#packs,
            engine: this.#engine,
            ready: async () => {
                await this.setup();
                return this.#available();
            },
            reloadBuiltins: () => this.#loadBuiltins(),
            onPacksChanged: () => this.#afterPacksChanged(),
        });
    }

    setup(): Promise<void> {
        this.#setupPromise ??= this.#runSetup();
        return this.#setupPromise;
    }

    async #runSetup(): Promise<void> {
        if (os !== 'android') {
            atomStore.set(availableAtom, false);
            return;
        }
        // 同步部分：调用 setup() 时即完成，之后界面读到的就是用户的选择
        try {
            // 迁移失败时 eq 读回为缺省值；SelectionStore 只写真正变了的键，不会把它写回去占住完成标记
            migrateLegacyEq(this.#config);
            this.#selection.read();
        } catch (e) {
            atomStore.set(availableAtom, false);
            throw e;
        }
        atomStore.set(availableAtom, true);
        this.#selection.subscribe(() => this.#onExternalChange());
        // 异步部分：包索引与引擎探测并行；重建索引（少见）时才等引擎能力
        const builtins = this.#loadBuiltins();
        const packs = this.#packs
            .load(() => builtins.then(() => this.#engine.support))
            .then(
                loaded => {
                    atomStore.set(installedPacksAtom, loaded);
                    this.#packsKnown = this.#packs.complete;
                },
                () => {
                    // 索引读不回也不挡音效：没有包可用而已，选择不回落
                },
            );
        await Promise.all([builtins, packs]);
        reconcileSelection(id => this.#preset(id), this.#packsKnown);
        this.#selection.persist();
        this.#push();
        this.#settled = true;
        this.#importer.cleanupStale().catch(() => undefined);
    }

    // —— 总开关 ——

    setEnabled(enabled: boolean): void {
        if (!this.#available()) {
            return;
        }
        atomStore.set(enabledAtom, enabled);
        this.#commit();
    }

    // —— 均衡器 ——

    previewEqBand(index: number, db: number): void {
        this.#editEqBand(index, db, false);
    }

    commitEqBand(index: number, db: number): void {
        this.#eqGesture = undefined;
        this.#editEqBand(index, db, true);
    }

    beginEqGesture(): void {
        this.#eqGesture = {
            eq: atomStore.get(eqStateAtom),
            enabled: atomStore.get(enabledAtom),
        };
    }

    cancelEqGesture(): void {
        const before = this.#eqGesture;
        this.#eqGesture = undefined;
        if (!before || !this.#available()) {
            return;
        }
        // 恢复手势前的选择并落库：正常路径 config 里本就是手势前的值，SelectionStore 只写变了的键、零写入；
        // 拖动中若有别的落库（如包变更）把预览值写进了 config，这里一并写回
        atomStore.set(eqStateAtom, before.eq);
        atomStore.set(enabledAtom, before.enabled);
        this.#commit();
    }

    selectEqPreset(presetId: string): void {
        const preset = this.#preset(presetId);
        if (!this.#available() || !preset || preset.kind !== 'eq') {
            return;
        }
        const eq = atomStore.get(eqStateAtom);
        // 内置预设就是一条 10 段曲线；音效包的预设不是，曲线保持原样（画曲线用 useEqCurve）
        const next: EqState = {
            gains: [...(builtinEqCurve(presetId) ?? eq.gains)],
            presetId,
        };
        // 自定义 → 预设：快照当前曲线，切回自定义时恢复
        const snapshot = eq.presetId === undefined ? eq.gains : eq.customGains;
        if (snapshot) next.customGains = [...snapshot];
        atomStore.set(eqStateAtom, next);
        this.#turnOn();
        this.#commit(true);
    }

    selectEqCustom(): void {
        const eq = atomStore.get(eqStateAtom);
        if (!this.#available() || eq.presetId === undefined) {
            return;
        }
        atomStore.set(
            eqStateAtom,
            customEq(eq.customGains ?? eq.gains, eq.customGains),
        );
        this.#turnOn();
        this.#commit(true);
    }

    resetEq(): void {
        if (!this.#available()) {
            return;
        }
        atomStore.set(
            eqStateAtom,
            customEq(flatGains(), atomStore.get(eqStateAtom).customGains),
        );
        this.#commit(true);
    }

    previewEqBypass(on: boolean): void {
        // 开只在可用且总开关开着时生效；关总是生效，免得旁路标记卡住
        const next = on && this.#available() && atomStore.get(enabledAtom);
        if (next === atomStore.get(eqBypassedAtom)) {
            return;
        }
        atomStore.set(eqBypassedAtom, next);
        if (this.#available()) {
            this.#push();
        }
    }

    getEqSnapshot(): EqState {
        const eq = atomStore.get(eqStateAtom);
        const snapshot: EqState = { gains: [...eq.gains] };
        if (eq.presetId !== undefined) snapshot.presetId = eq.presetId;
        if (eq.customGains) snapshot.customGains = [...eq.customGains];
        return snapshot;
    }

    restoreEq(snapshot: EqState): void {
        if (!this.#available()) {
            return;
        }
        // 与读回持久化同一套校验；快照里的预设已被删（包删了）时按它的曲线转自定义
        // 包索引没读回来时查不到不算删了（同 reconcileSelection），保留预设
        const eq = readEqState(snapshot);
        const preset = eq.presetId ? this.#preset(eq.presetId) : undefined;
        const stale =
            eq.presetId !== undefined &&
            (preset ? preset.kind !== 'eq' : this.#packsKnown);
        atomStore.set(
            eqStateAtom,
            stale ? customEq(eq.gains, eq.customGains) : eq,
        );
        this.#commit(true);
    }

    #editEqBand(index: number, db: number, commit: boolean): void {
        if (
            !this.#available() ||
            !Number.isInteger(index) ||
            index < 0 ||
            index >= GRAPHIC_EQ.freqs.length ||
            !Number.isFinite(db)
        ) {
            return;
        }
        atomStore.set(eqBypassedAtom, false);
        const eq = atomStore.get(eqStateAtom);
        const gains = [...eq.gains];
        gains[index] = clamp(db, GRAPHIC_EQ.minGain, GRAPHIC_EQ.maxGain);
        // 在预设上拖动 = 以眼前的曲线为起点转成自定义（快照槽不动）
        atomStore.set(eqStateAtom, customEq(gains, eq.customGains));
        this.#turnOn();
        this.#afterEdit(commit, true);
    }

    // —— 音效 ——

    selectEffect(presetId: string | null): void {
        if (!this.#available()) {
            return;
        }
        const { knobs } = atomStore.get(effectStateAtom);
        if (presetId === null) {
            atomStore.set(effectStateAtom, { knobs });
            this.#commit();
            return;
        }
        const preset = this.#preset(presetId);
        if (!preset || preset.kind !== 'effect') {
            return;
        }
        atomStore.set(effectStateAtom, { presetId, knobs });
        this.#turnOn();
        this.#commit();
    }

    previewKnob(knobId: string, value: number): void {
        this.#editKnob(knobId, value, false);
    }

    commitKnob(knobId: string, value: number): void {
        this.#editKnob(knobId, value, true);
    }

    resetKnobs(): void {
        const effect = atomStore.get(effectStateAtom);
        const presetId = effect.presetId;
        if (!this.#available() || !presetId || !effect.knobs[presetId]) {
            return;
        }
        const knobs = { ...effect.knobs };
        delete knobs[presetId];
        atomStore.set(effectStateAtom, { presetId, knobs });
        this.#commit();
    }

    #editKnob(knobId: string, value: number, commit: boolean): void {
        const effect = atomStore.get(effectStateAtom);
        const presetId = effect.presetId;
        const preset = presetId ? this.#preset(presetId) : undefined;
        if (
            !this.#available() ||
            !presetId ||
            !preset ||
            !Number.isFinite(value)
        ) {
            return;
        }
        if (!preset.knobs.some(k => k.id === knobId)) {
            return;
        }
        const knobs = {
            ...effect.knobs,
            [presetId]: {
                ...effect.knobs[presetId],
                [knobId]: clamp(value, 0, 1),
            },
        };
        atomStore.set(effectStateAtom, { presetId, knobs });
        this.#afterEdit(commit);
    }

    // —— 导入 / 导出 / 删除 ——

    prepareImport(
        uri: string,
        fileName?: string,
    ): Promise<PrepareImportResult> {
        return this.#imports.prepareImport(uri, fileName);
    }

    pickAndPrepareImport(): Promise<PrepareImportResult | undefined> {
        return this.#imports.pickAndPrepareImport();
    }

    confirmImport(token: string): Promise<ConfirmImportResult> {
        return this.#imports.confirmImport(token);
    }

    cancelImport(token: string): Promise<void> {
        return this.#imports.cancelImport(token);
    }

    importFromLink(url: string): Promise<void> {
        return this.#imports.importFromLink(url);
    }

    dismissPendingImport(id?: number): Promise<void> {
        return this.#imports.dismissPendingImport(id);
    }

    deletePack(packId: string): Promise<void> {
        return this.#imports.deletePack(packId);
    }

    exportEq(name: string): Promise<string> {
        const eq = atomStore.get(eqStateAtom);
        const preset = eq.presetId ? this.#preset(eq.presetId) : undefined;
        return writeExport(eqExportSource(eq.gains, preset, name), name);
    }

    exportPreset(presetId: string, name: string): Promise<string> {
        const preset = this.#preset(presetId);
        if (!preset) {
            return Promise.reject(new Error(`未知预设：${presetId}`));
        }
        const values = atomStore.get(effectStateAtom).knobs;
        return writeExport(withCurrentKnobs(preset, values), name);
    }

    getStats(): Promise<AudioEffectStats | undefined> {
        return this.#available()
            ? this.#engine.stats()
            : Promise.resolve(undefined);
    }

    /** 等链同步落定（测试用） */
    whenSynced(): Promise<void> {
        return this.#engine.idle();
    }

    // —— 内部 ——

    #available(): boolean {
        return atomStore.get(availableAtom);
    }

    #preset(id: string): EffectPreset | undefined {
        return atomStore.get(catalogAtom).presets.get(id);
    }

    /**
     * 取内置音效清单（兼作引擎探测）；取不到时目录保持原样
     * 启动后从「未知」恢复为有效：按能力复核当初没核对内置音效的包列表，并把当前选择重新同步给原生
     */
    async #loadBuiltins(): Promise<void> {
        const wasUnknown = !this.#engine.support;
        const effects = await this.#engine.loadBuiltins();
        const support = this.#engine.support;
        if (!effects || !support) {
            return;
        }
        atomStore.set(builtinEffectsAtom, effects);
        if (wasUnknown && this.#settled) {
            await this.#packs.revalidate(support).catch(() => false);
            this.#afterPacksChanged();
        }
    }

    #chain(): EffectChain {
        const catalog = atomStore.get(catalogAtom);
        const gains = new Map(
            atomStore
                .get(builtinEffectsAtom)
                .map(e => [e.id, builtinPeakGainDb(e)]),
        );
        return composeChain(
            {
                enabled: atomStore.get(enabledAtom),
                eq: atomStore.get(eqBypassedAtom)
                    ? { gains: flatGains() }
                    : atomStore.get(eqStateAtom),
                effect: atomStore.get(effectStateAtom),
            },
            id => catalog.presets.get(id),
            builtinId => gains.get(builtinId) ?? 0,
        );
    }

    #push(): void {
        this.#engine.push(this.#chain());
    }

    /** 落库 + 整链同步；eqExplicit = 用户显式提交了均衡器（eq 一定写） */
    #commit(eqExplicit = false): void {
        atomStore.set(eqBypassedAtom, false);
        this.#selection.persist(eqExplicit);
        this.#push();
    }

    /** 拖动中只发参数差；松手落库并整链同步（增益余量等随之落定） */
    #afterEdit(commit: boolean, eqExplicit = false): void {
        if (commit) {
            this.#commit(eqExplicit);
        } else {
            this.#engine.preview(this.#chain());
        }
    }

    /** 改动曲线 / 选预设时，关着的总开关自动打开（沿用旧均衡器的交互） */
    #turnOn(): void {
        if (!atomStore.get(enabledAtom)) {
            atomStore.set(enabledAtom, true);
        }
    }

    /** 外部写了选择键（如备份恢复）：重新读回并同步原生 */
    #onExternalChange(): void {
        this.#selection.read();
        reconcileSelection(id => this.#preset(id), this.#packsKnown);
        this.#commit();
    }

    #afterPacksChanged(): void {
        atomStore.set(installedPacksAtom, this.#packs.packs);
        this.#packsKnown = this.#packs.complete;
        reconcileSelection(id => this.#preset(id), this.#packsKnown);
        // 被覆盖的包里预设内容可能变了：整链重算，与原生一致时 push 会跳过
        this.#commit();
    }
}

/** 裸对象 live-binding，UX 直接 audioEffect.xxx；由 app/container 装配 */
let audioEffect: IAudioEffect;

/** 仅 app/container 调：装配 audioEffect 单例 */
function provideAudioEffect(instance: IAudioEffect): void {
    audioEffect = instance;
}

export { AudioEffect, audioEffect, provideAudioEffect };
export {
    useAudioEffectAvailable,
    useAudioEffectEnabled,
    useCurrentEffect,
    useCurrentEffectId,
    useCurrentEffectPreset,
    useEffectPresets,
    useEqBandGain,
    useEqBypassed,
    useEqCurve,
    useEqGains,
    useEqPresetCurve,
    useEqPresetId,
    useEngineStatus,
    useEqPresets,
    useInstalledPacks,
    useKnobValue,
    usePendingImport,
} from './hooks';
export { FLAT_EQ_PRESET_ID } from './catalog';
export { GRAPHIC_EQ } from './spec/limits';
export { frequencyGrid } from './spec/response';
export type {
    AudioEffectStats,
    ConfirmImportResult,
    CurrentEffect,
    CurrentEffectPreset,
    EngineStatus,
    EqState,
    IAudioEffect,
    ImportErrorCode,
    ImportPreview,
    InstalledPackSummary,
    KnobView,
    PackSource,
    PendingImport,
    PrepareImportResult,
    PresetSummary,
} from './types';
export type { PresetDropReason } from './spec/types';
