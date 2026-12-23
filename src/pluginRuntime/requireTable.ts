/** 插件可见的 require：白名单库 + 按插件新建的模块，未知模块抛错 */
import type { PluginStorage } from './storage';

/** 库在首次 require 时才求值；同一运行时只求值一次，各插件共享导出 */
type SharedLibs = Record<string, () => unknown>;

interface PluginModules {
    axios: () => unknown;
    webdav: () => unknown;
    storage: () => PluginStorage;
}

/** cookie 由宿主按插件保存，这个模块只为 require 不抛错 */
const createCookieShim = () => ({
    get: () => undefined,
    set: () => undefined,
    flush: () => undefined,
});

/**
 * 插件常写 `require('x').default`：没有 default 的补成指向自身
 * 只写可扩展的目标，避免冻结的导出抛错
 */
function backfillDefault(pkg: unknown): unknown {
    if (
        pkg &&
        (typeof pkg === 'object' || typeof pkg === 'function') &&
        Object.isExtensible(pkg)
    )
        (pkg as { default?: unknown }).default ??= pkg;
    return pkg;
}

/** 首次成功后缓存；求值抛错不缓存 */
function once(create: () => unknown): () => unknown {
    let cached: { value: unknown } | undefined;
    return () => (cached ??= { value: backfillDefault(create()) }).value;
}

/** 整个运行时调用一次，返回的表交给每个插件的 createRequire */
const createSharedLibs = (libs: SharedLibs): Map<string, () => unknown> =>
    new Map(Object.entries(libs).map(([name, load]) => [name, once(load)]));

function createRequire(
    shared: ReadonlyMap<string, () => unknown>,
    own: PluginModules,
): (name: string) => unknown {
    const storage = once(own.storage);
    const table = new Map([
        ...shared,
        ['axios', once(own.axios)],
        ['webdav', once(own.webdav)],
        ['musicfree/storage', storage],
        ['@musicfree/storage', storage],
        ['@react-native-cookies/cookies', once(createCookieShim)],
    ] as [string, () => unknown][]);
    return name => {
        const load = table.get(name);
        if (!load) throw new Error(`[plugin] 不支持的模块: ${name}`);
        return load();
    };
}

export { createRequire, createSharedLibs };
export type { SharedLibs };
