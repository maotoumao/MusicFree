import { PluginRuntimeError } from '@/pluginRuntime/host/runtimeErrors';

/**
 * 插件数据查询 key 约定：一律 ['plugin', platform, ...rest]
 * platform 位置确定（第二段）——变量变更按 ['plugin', platform] 前缀整体重置，不误伤把 platform 名当搜索词/tag 的其它源查询
 */
function pluginQueryKey(
    platform: string | undefined,
    ...rest: unknown[]
): unknown[] {
    return ['plugin', platform, ...rest];
}

const FINAL_CODES = new Set(['WATCHDOG', 'LOAD_TIMEOUT', 'PLUGIN_SUSPENDED']);

/** 查询失败后自动重试一次；插件卡死、已停用的不重试，否则用户点一次就算卡住两次，直接被停用 */
function retryPluginQuery(failureCount: number, error: unknown): boolean {
    const isFinal =
        error instanceof PluginRuntimeError && FINAL_CODES.has(error.code);
    return failureCount < 1 && !isFinal;
}

export { pluginQueryKey, retryPluginQuery };
