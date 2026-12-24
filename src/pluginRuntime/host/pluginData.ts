/**
 * 插件存储的宿主侧（两端共用）：只按运行时发来的操作逐条应用，从不整体写回
 * 上限按与运行时侧同一套算法复核，那边的镜像被插件改坏也写不进更多
 */
import { LIMITS } from '../protocol';
import { createScope } from '../storage';

import type { RuntimeMessage, StorageScope, StringMap } from '../protocol';
import type { PluginStorage } from '../storage';

/** 各端怎么落盘；写入出错自己处理，不能往外抛 */
interface PluginDataStore {
    /** 读不出来要抛错，这次加载就算失败；当成空的，插件会用默认值盖掉已有数据 */
    read(platform: string): StringMap;
    set(platform: string, key: string, value: string): void;
    remove(platform: string, key: string): void;
    clear(platform: string): void;
}

/** 会话存储只在内存里，不用落盘 */
const ignore = (): void => undefined;

class PluginData {
    readonly #store: PluginDataStore;
    readonly #onOverflow: (platform: string, scope: StorageScope) => void;
    /** 只在插件加载着的时候有 */
    readonly #local = new Map<string, PluginStorage>();
    /** 只在 App 运行期间保留：运行时重建、插件停用都还在 */
    readonly #session = new Map<
        string,
        { items: Map<string, string>; scope: PluginStorage }
    >();

    constructor(
        store: PluginDataStore,
        onOverflow: (platform: string, scope: StorageScope) => void,
    ) {
        this.#store = store;
        this.#onOverflow = onOverflow;
    }

    /** 加载插件时给它的初值 */
    snapshot(platform: string): { storage: StringMap; session: StringMap } {
        const storage = this.#store.read(platform);
        this.#local.set(
            platform,
            createScope(
                'local',
                new Map(Object.entries(storage)),
                LIMITS.storageBytes,
                {
                    set: (_, key, value) =>
                        this.#store.set(platform, key, value),
                    remove: (_, key) => this.#store.remove(platform, key),
                    overflow: scope => this.#onOverflow(platform, scope),
                },
            ),
        );
        return {
            storage,
            session: Object.fromEntries(
                this.#session.get(platform)?.items ?? [],
            ),
        };
    }

    /** 字段都由插件控制 */
    apply(
        platform: string,
        message: Extract<RuntimeMessage, { t: 'storage' }>,
    ): void {
        const { scope, key } = message;
        if (typeof key !== 'string') return;
        const target =
            scope === 'session'
                ? this.#sessionOf(platform)
                : this.#local.get(platform);
        if (message.op === 'remove') target?.removeItem(key);
        else if (typeof message.value === 'string')
            target?.setItem(key, message.value);
    }

    /** 插件的实例作废：下次加载重新从盘上读 */
    release(platform: string): void {
        this.#local.delete(platform);
    }

    /** 插件更新 */
    clearSession(platform: string): void {
        this.#session.delete(platform);
    }

    /** 插件卸载 */
    clear(platform: string): void {
        this.clearSession(platform);
        this.#local.delete(platform);
        this.#store.clear(platform);
    }

    #sessionOf(platform: string): PluginStorage {
        let session = this.#session.get(platform);
        if (!session) {
            const items = new Map<string, string>();
            session = {
                items,
                scope: createScope('session', items, LIMITS.sessionBytes, {
                    set: ignore,
                    remove: ignore,
                    overflow: scope => this.#onOverflow(platform, scope),
                }),
            };
            this.#session.set(platform, session);
        }
        return session.scope;
    }
}

export { PluginData };
export type { PluginDataStore };
