import { PluginRuntimeError } from '@/pluginRuntime/host/runtimeErrors';

import { retryPluginQuery } from './queryKeys';

test('普通失败重试一次；插件卡死、加载超时、已停用的不重试', () => {
    expect(retryPluginQuery(0, new Error('network'))).toBe(true);
    expect(retryPluginQuery(1, new Error('network'))).toBe(false);
    const code = (it: ConstructorParameters<typeof PluginRuntimeError>[0]) =>
        retryPluginQuery(0, new PluginRuntimeError(it, ''));
    expect(code('RUNTIME_RESTARTED')).toBe(true);
    expect(code('WATCHDOG')).toBe(false);
    expect(code('LOAD_TIMEOUT')).toBe(false);
    expect(code('PLUGIN_SUSPENDED')).toBe(false);
});
