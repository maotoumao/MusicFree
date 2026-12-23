/** 插件运行时池的手机装配：接上原生桥、环境信息、存储和日志 */
import { appVersion, os } from '@/infra/device';
import { pluginRuntime } from '@/native/pluginRuntime';
import { RuntimePool } from '@/pluginRuntime/host/runtimePool';

import { pluginDataStore } from './pluginDataStore';

import type { PluginManagerDeps } from './types';

/** 告诉插件「返回这些新字段宿主会读」；静态只读，缺失的插件按不支持处理 */
const HOST_CAPABILITIES = {
    /** getLyric 返回的结构化歌词（`lines`）会被读取 */
    structuredLyric: true,
};

function createRuntimePool(
    deps: Pick<PluginManagerDeps, 'getLocale' | 'subscribeLocale'>,
    getPlayingPlatform: () => string | undefined,
): RuntimePool {
    if (!pluginRuntime) throw new Error('原生插件运行时不可用');
    const pool = new RuntimePool({
        bridge: pluginRuntime,
        store: pluginDataStore,
        getHostInfo: () => ({
            appVersion,
            os,
            lang: deps.getLocale(),
            capabilities: HOST_CAPABILITIES,
            verbose: __DEV__,
        }),
        getPlayingPlatform,
        onLog: (platform, level, args) =>
            console[level](`[plugin:${platform ?? '?'}]`, ...args),
    });
    deps.subscribeLocale(() => pool.pushLang());
    return pool;
}

export { createRuntimePool };
