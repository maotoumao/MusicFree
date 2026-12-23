import {
    PluginRuntimeError,
    type PluginRuntimeErrorCode,
} from '@/pluginRuntime/host/runtimeErrors';

import { PluginImpl } from './plugin';

const runtime = {
    register: jest.fn(),
    load: jest.fn(),
    call: jest.fn(),
    refusalOf: jest.fn(),
};

const makePlugin = (initial?: ConstructorParameters<typeof PluginImpl>[3]) =>
    new PluginImpl(
        'p',
        { file: 'a.js', hash: 'h', supportedMethods: ['search'] },
        {
            runtime,
            readSource: file => Promise.resolve(`source of ${file}`),
            getUserVariables: () => ({}),
        },
        initial,
    );

beforeEach(() => {
    jest.resetAllMocks();
    runtime.load.mockResolvedValue({
        meta: { platform: 'p', cacheControl: 'no-store' },
        supportedMethods: ['search'],
    });
});

test('构造时登记到运行时池，不加载', async () => {
    makePlugin();
    const [source] = runtime.register.mock.calls[0]!;
    expect(source).toMatchObject({ platform: 'p', hash: 'h' });
    await expect(source.readSource()).resolves.toBe('source of a.js');
    expect(runtime.load).not.toHaveBeenCalled();
});

test('加载后 definition 带静态字段，方法转给运行时', async () => {
    const plugin = makePlugin();
    await plugin.load();
    expect(plugin.state).toBe('ready');
    expect(plugin.definition?.cacheControl).toBe('no-store');
    runtime.call.mockResolvedValue({ isEnd: true, data: [] });
    await plugin.methods.search('x', 1, 'music');
    expect(runtime.call).toHaveBeenCalledWith('p', 'h', 'search', [
        'x',
        1,
        'music',
    ]);
    expect(runtime.load).toHaveBeenCalledTimes(1);
});

test.each<[PluginRuntimeErrorCode, string]>([
    ['SOURCE_ERROR', 'parseError'],
    ['SOURCE_UNAVAILABLE', 'sourceUnavailable'],
    ['LOAD_TIMEOUT', 'loadFailed'],
    ['PLUGIN_SUSPENDED', 'suspended'],
])('加载失败 %s 标为 %s，之后成功即恢复', async (code, reason) => {
    const plugin = makePlugin();
    runtime.load.mockRejectedValueOnce(new PluginRuntimeError(code, 'x'));
    await expect(plugin.load()).rejects.toThrow('x');
    expect([plugin.state, plugin.errorReason]).toEqual(['error', reason]);
    await plugin.load();
    expect([plugin.state, plugin.errorReason]).toEqual(['ready', undefined]);
});

test('App 版本不符的插件不加载，方法走兜底', async () => {
    const plugin = makePlugin({
        state: 'error',
        errorReason: 'versionMismatch',
    });
    await expect(plugin.methods.search('x', 1, 'music')).resolves.toEqual({
        isEnd: true,
        data: [],
    });
    expect(runtime.load).not.toHaveBeenCalled();
});

test('加载成功过、后来被停用的，状态也显示停用', async () => {
    const plugin = makePlugin();
    await plugin.load();
    runtime.refusalOf.mockReturnValue('PLUGIN_SUSPENDED');
    expect([plugin.state, plugin.errorReason]).toEqual(['error', 'suspended']);
});
