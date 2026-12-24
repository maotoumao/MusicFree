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

const FINAL_CODES = new Set(['WATCHDOG', 'LOAD_TIMEOUT']);

/** 查询失败后自动重试一次；插件卡死、加载超时的不重试，再来一次多半还是占满 CPU 十秒 */
function retryPluginQuery(failureCount: number, error: unknown): boolean {
    const isFinal =
        error instanceof PluginRuntimeError && FINAL_CODES.has(error.code);
    return failureCount < 1 && !isFinal;
}

export { pluginQueryKey, retryPluginQuery };
