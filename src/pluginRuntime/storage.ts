/**
 * 插件存储的运行时侧镜像：同步读写内存，变更逐条发给宿主（宿主复核上限也用这里的 createScope）
 * 只发 set / remove，从不整体写回，删掉的键不会被旧快照复活
 */
import { jsonStringBytes } from './jsonBytes';
import { LIMITS } from './protocol';

import type { StorageScope, StringMap } from './protocol';

interface PluginStorage {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
}

interface StorageSink {
    set(scope: StorageScope, key: string, value: string): void;
    remove(scope: StorageScope, key: string): void;
    /** 超过上限：这次写入不生效 */
    overflow(scope: StorageScope, key: string): void;
}

const entryBytes = (key: string, value: string) =>
    jsonStringBytes(key) + 1 + jsonStringBytes(value);

/** items 就地修改 */
function createScope(
    scope: StorageScope,
    items: Map<string, string>,
    maxBytes: number,
    sink: StorageSink,
): PluginStorage {
    // 命名空间 JSON 的字节数 = 花括号 + 各项 + 逗号，与宿主复核口径一致
    // 首次写入才数：快照可能有几 MB，多数加载只读不写
    let entries: number | undefined;
    const countEntries = () => {
        let bytes = 0;
        for (const [k, v] of items) bytes += entryBytes(k, v);
        return bytes;
    };
    const total = (bytes: number, count: number) =>
        2 + bytes + Math.max(0, count - 1);

    return {
        getItem: key => items.get(String(key)) ?? null,
        setItem(rawKey, rawValue) {
            const key = String(rawKey);
            const value = String(rawValue);
            const old = items.get(key);
            if (old === value) return;
            const next =
                (entries ??= countEntries()) +
                entryBytes(key, value) -
                (old === undefined ? 0 : entryBytes(key, old));
            const count = items.size + (old === undefined ? 1 : 0);
            if (total(next, count) > maxBytes) {
                sink.overflow(scope, key);
                return;
            }
            items.set(key, value);
            entries = next;
            sink.set(scope, key, value);
        },
        removeItem(rawKey) {
            const key = String(rawKey);
            const old = items.get(key);
            if (old === undefined) return;
            items.delete(key);
            if (entries !== undefined) entries -= entryBytes(key, old);
            sink.remove(scope, key);
        },
    };
}

/** `require('musicfree/storage')`：持久的一份，外加只在 App 运行期间保留的 `session` */
function createStorage(
    local: StringMap,
    session: StringMap,
    sink: StorageSink,
): PluginStorage & { readonly session: PluginStorage } {
    const load = (snapshot: StringMap) => new Map(Object.entries(snapshot));
    return {
        ...createScope('local', load(local), LIMITS.storageBytes, sink),
        session: createScope(
            'session',
            load(session),
            LIMITS.sessionBytes,
            sink,
        ),
    };
}

export { createScope, createStorage };
export type { PluginStorage, StorageSink };
