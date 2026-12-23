/**
 * 用户选择（均衡器 / 音效 / 音量提升）在 config 与 atoms 之间的读写
 * config 是持久化真相源，atoms 是反应式镜像
 * 只写相对读回时真正变了的键：读回时按缺省值补上的（如旧均衡器迁移失败、eq 还没写）不会顺带写回去，
 * 免得占住迁移的完成标记；并记下自己写过的原值，好在订阅回调里区分自己写的与外部写的（备份恢复）
 */
import { atomStore } from '@/utils/atomStore';

import { readEffectState, readEqState } from './persisted';
import { isBuiltinEffectId } from './spec/builtins';
import { normalizeVolumeBoost } from './spec/compose';
import { effectStateAtom, eqStateAtom, volumeBoostAtom } from './store';

import type { EffectPreset } from './spec/types';
import type { EqState } from './types';
import type { ConfigKey, ConfigSchema, IConfig } from '@/core/config';

type SelectionKey = (typeof SELECTION_KEYS)[number];

/** 本模块持久化的用户选择（packs 索引由 PackStore 自己写） */
const SELECTION_KEYS = [
    'audioEffect.eq',
    'audioEffect.effect',
    'audioEffect.boost',
] as const satisfies readonly ConfigKey[];

/** 不带 presetId 的均衡选择（转自定义 / 回落时用），快照槽保留 */
function customEq(gains: readonly number[], customGains?: number[]): EqState {
    const next: EqState = { gains: [...gains] };
    if (customGains) next.customGains = customGains;
    return next;
}

class SelectionStore {
    readonly #config: IConfig;
    /** config 里的原值（JSON）：读回时记下、自己写时更新；与它不同即外部写的 */
    readonly #stored = new Map<string, string | undefined>();
    /** atoms 上次与 config 对齐时的值（JSON）：读回后的校验值 / 自己写进去的值；atom 与它相同就不写 */
    readonly #synced = new Map<string, string>();

    constructor(config: IConfig) {
        this.#config = config;
    }

    /** 从 config 读回各项选择到 atoms（不可信，逐项校验） */
    read(): void {
        const stored = (key: SelectionKey) => this.#config.getStored(key);
        atomStore.set(eqStateAtom, readEqState(stored('audioEffect.eq')));
        atomStore.set(
            effectStateAtom,
            readEffectState(stored('audioEffect.effect')),
        );
        atomStore.set(
            volumeBoostAtom,
            normalizeVolumeBoost(stored('audioEffect.boost')),
        );
        for (const key of SELECTION_KEYS) {
            this.#stored.set(key, JSON.stringify(stored(key)));
        }
        this.#synced.set(
            'audioEffect.eq',
            JSON.stringify(atomStore.get(eqStateAtom)),
        );
        this.#synced.set(
            'audioEffect.effect',
            JSON.stringify(atomStore.get(effectStateAtom)),
        );
        this.#synced.set(
            'audioEffect.boost',
            JSON.stringify(atomStore.get(volumeBoostAtom)),
        );
    }

    /**
     * atoms → config；只写变了的键；先记下再写，订阅回调同步触发时也能认出是自己写的
     * @param eqExplicit 用户显式提交了均衡器：eq 一定写（哪怕与读回时相同，迁移待重试时也就此定下）
     */
    persist(eqExplicit = false): void {
        this.#write('audioEffect.eq', atomStore.get(eqStateAtom), eqExplicit);
        this.#write('audioEffect.effect', atomStore.get(effectStateAtom));
        this.#write('audioEffect.boost', atomStore.get(volumeBoostAtom));
    }

    /** 外部（备份恢复等）改了选择键时回调；自己写的不回调 */
    subscribe(onExternalChange: () => void): void {
        this.#config.subscribe(SELECTION_KEYS, () => {
            const external = SELECTION_KEYS.some(
                key =>
                    JSON.stringify(this.#config.getStored(key)) !==
                    this.#stored.get(key),
            );
            if (external) {
                onExternalChange();
            }
        });
    }

    #write<K extends SelectionKey>(
        key: K,
        value: ConfigSchema[K],
        force = false,
    ): void {
        const json = JSON.stringify(value);
        if (force || this.#synced.get(key) !== json) {
            this.#synced.set(key, json);
            this.#stored.set(key, json);
            this.#config.set(key, value);
        }
    }
}

/**
 * 选中的预设已不存在（包被删 / 恢复备份时没有这个包）→ 均衡回落自定义、音效回落「无」
 * - 内置音效的选择从不回落：清单取不到 / 缺项只说明引擎这次没给，不是用户的选择失效了（缺的节点组链时自然没有）
 * - 包索引没读回来（packsKnown=false）时，包里的预设也不回落
 */
function reconcileSelection(
    lookup: (id: string) => EffectPreset | undefined,
    packsKnown: boolean,
): void {
    const stale = (id: string, kind: EffectPreset['kind']) => {
        const preset = lookup(id);
        if (preset) {
            return preset.kind !== kind;
        }
        return packsKnown && !isBuiltinEffectId(id);
    };
    const eq = atomStore.get(eqStateAtom);
    if (eq.presetId && stale(eq.presetId, 'eq')) {
        atomStore.set(eqStateAtom, customEq(eq.gains, eq.customGains));
    }
    const effect = atomStore.get(effectStateAtom);
    if (effect.presetId && stale(effect.presetId, 'effect')) {
        atomStore.set(effectStateAtom, { knobs: effect.knobs });
    }
}

export { customEq, reconcileSelection, SelectionStore };
