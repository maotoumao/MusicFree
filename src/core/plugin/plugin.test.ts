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
    failureStreakOf: jest.fn(),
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

test('运行时池不再加载的，原因以池里的为准，池里清掉后跟着消失', async () => {
    const plugin = makePlugin();
    // 之前读源码失败留下的原因不能盖住它
    const unread = new PluginRuntimeError('SOURCE_UNAVAILABLE', 'x');
    runtime.load.mockRejectedValueOnce(unread);
    await expect(plugin.load()).rejects.toBe(unread);
    const error = new PluginRuntimeError('LOAD_TIMEOUT', 'x');
    runtime.load.mockRejectedValueOnce(error);
    runtime.refusalOf.mockReturnValue('LOAD_TIMEOUT');
    await expect(plugin.load()).rejects.toBe(error);
    expect([plugin.state, plugin.errorReason]).toEqual(['error', 'loadFailed']);
    runtime.refusalOf.mockReturnValue(undefined);
    expect([plugin.state, plugin.errorReason]).toEqual(['pending', undefined]);
});
