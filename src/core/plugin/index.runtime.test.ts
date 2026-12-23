/** 插件管理器与运行时池的配合：探测、作废、用户变量推送，以及运行时故障不当成插件损坏 */
import { PluginRuntimeError } from '@/pluginRuntime/host/runtimeErrors';

import { setPlugins } from './store';

import { PluginManager } from '.';

import type { IConfig } from '@/core/config';

const mockStore = new Map<string, unknown>();
jest.mock('@/infra/storage', () => ({
    getOrCreateMMKV: () => ({
        getAllKeys: () => [...mockStore.keys()],
        remove: (key: string) => mockStore.delete(key),
    }),
    getObject: (_: unknown, key: string) => mockStore.get(key),
    setObject: (_: unknown, key: string, value: unknown) =>
        mockStore.set(key, value),
}));

const mockFiles = new Map<string, string>();
jest.mock('./sourceStore', () => ({
    PluginSourceStore: class {
        list = async () => [...mockFiles.keys()];
        read = async (file: string) => mockFiles.get(file);
        save = async (file: string, source: string) =>
            mockFiles.set(file, source);
        remove = async (file: string) => mockFiles.delete(file);
    },
}));

const mockRuntime = {
    register: jest.fn(),
    refusalOf: () => undefined,
    failureStreakOf: () => 0,
    remove: jest.fn(),
    setEnabled: jest.fn(),
    pushUserVariables: jest.fn(),
    drain: jest.fn(),
    probe: jest.fn(),
};
jest.mock('./runtime', () => ({ createRuntimePool: () => mockRuntime }));
jest.mock('./localPlugin', () => ({ localPlugin: { platform: '本地' } }));
jest.mock('./localSource', () => ({
    readLocalSource: async (path: string) => path,
}));
jest.mock('@/infra/timer', () => ({ delay: async () => undefined }));
const mockGet = jest.fn();
jest.mock('axios', () => ({
    __esModule: true,
    default: { get: (url: string) => mockGet(url) },
}));
jest.mock('@/infra/device', () => ({ appVersion: '1.0.0' }));
jest.mock('react-native-mmkv', () => ({ createMMKV: jest.fn() }));

const config = {
    get: () => undefined,
    subscribe: () => () => undefined,
} as unknown as IConfig;

/** 源码约定：`平台@版本`，或 `!错误码` */
const probe = async (source: string) => {
    if (source === '?') throw new Error('意料之外的错');
    if (source.startsWith('!'))
        throw new PluginRuntimeError(source.slice(1) as never, source);
    const [platform, version] = source.split('@');
    return { meta: { platform, version }, supportedMethods: [] };
};

const flush = () => new Promise(resolve => setImmediate(resolve));

async function start() {
    const manager = new PluginManager({
        config,
        getCurrentMusic: () => null,
        getLocale: () => 'zh-CN',
        subscribeLocale: () => undefined,
    });
    await manager.setup();
    return manager;
}

beforeEach(() => {
    jest.resetAllMocks();
    mockRuntime.probe.mockImplementation(probe);
    mockStore.clear();
    mockFiles.clear();
    setPlugins(new Map());
});

test('启动收养陌生文件：运行时故障的留着下次再试，只有源码错误才进待删清单', async () => {
    mockFiles.set('good.js', 'a@1.0.0');
    mockFiles.set('timeout.js', '!LOAD_TIMEOUT');
    mockFiles.set('fault.js', '!RUNTIME_FAULT');
    mockFiles.set('bad.js', '!SOURCE_ERROR');
    mockFiles.set('odd.js', '?');
    const manager = await start();
    await flush();
    expect(manager.getAll().map(it => it.platform)).toEqual(['a']);
    expect(Object.keys(mockStore.get('_quarantine') as object)).toEqual([
        'bad.js',
    ]);
    expect(mockFiles.size).toBe(5);
});

test('收养时注册表写不进：源码留着，之前记过的损坏计时撤销', async () => {
    mockFiles.set('good.js', 'a@1.0.0');
    mockStore.set('_quarantine', { 'good.js': 1 });
    mockRuntime.probe.mockImplementation(async source => {
        const probed = await probe(source);
        mockStore.set = function (key, value) {
            return key.startsWith('_')
                ? Map.prototype.set.call(this, key, value)
                : this;
        };
        return probed;
    });
    try {
        await start();
        await flush();
    } finally {
        delete (mockStore as Partial<typeof mockStore>).set;
    }
    expect(mockFiles.has('good.js')).toBe(true);
    expect(mockStore.get('_quarantine')).toEqual({});
});

test('补完上次中断的卸载：登记、文件、存储和 Cookie 都删', async () => {
    mockFiles.set('a.js', 'a@1.0.0');
    await start();
    const { file } = [...mockStore.values()].find(
        (it): it is { file: string } =>
            typeof it === 'object' && !!it && 'file' in it,
    )!;
    mockStore.set('_tombstone', [file]);
    const manager = await start();
    await flush();
    expect(manager.getAll()).toEqual([]);
    expect(mockRuntime.remove).toHaveBeenCalledWith('a');
    expect(mockFiles.size).toBe(0);
});

test('启动收养时同一插件有两份：留版本高的，与探测先后无关', async () => {
    mockFiles.set('new.js', 'a@2.0.0');
    mockFiles.set('old.js', 'a@1.0.0');
    mockRuntime.probe.mockImplementation(async source => {
        if (source === 'a@2.0.0') await flush();
        return probe(source);
    });
    const manager = await start();
    expect(manager.getByPlatform('a')?.version).toBe('2.0.0');
});

test('已登记的插件启动时不执行', async () => {
    mockFiles.set('x.js', 'a@1.0.0');
    await start();
    mockRuntime.probe.mockClear();
    await start();
    expect(mockRuntime.probe).not.toHaveBeenCalled();
});

test('更新后按新源码登记；卸载、停用、改用户变量都通知运行时池', async () => {
    const manager = await start();
    await manager.installFromFile('a@1.0.0');
    await manager.installFromFile('a@1.1.0');
    const hashes = mockRuntime.register.mock.calls.map(([it]) => it.hash);
    expect(new Set(hashes).size).toBe(2);

    manager.setUserVariables('a', { k: 'v' });
    expect(mockRuntime.pushUserVariables).toHaveBeenCalledWith('a');
    manager.setEnabled('a', false);
    expect(mockRuntime.setEnabled).toHaveBeenCalledWith('a', false);
    await manager.uninstall('a');
    expect(mockRuntime.remove).toHaveBeenCalledWith('a');
});

test('安装时加载失败：已装的不受影响', async () => {
    const manager = await start();
    await manager.installFromFile('a@1.0.0');
    await expect(manager.installFromFile('!LOAD_TIMEOUT')).resolves.toEqual([
        { ok: false, reason: 'loadFailed' },
    ]);
    await expect(manager.installFromFile('!SOURCE_ERROR')).resolves.toEqual([
        { ok: false, reason: 'parseError' },
    ]);
    expect(manager.getByPlatform('a')?.version).toBe('1.0.0');
});

test('更新时先等旧实例写过的存储收齐，再切换到新版本', async () => {
    const manager = await start();
    await manager.installFromFile('a@1.0.0');
    let finish = () => {};
    mockRuntime.drain.mockReturnValueOnce(
        new Promise<void>(resolve => (finish = resolve)),
    );
    const updating = manager.installFromFile('a@1.1.0');
    await flush();
    await flush();
    expect(manager.getByPlatform('a')?.version).toBe('1.0.0');
    expect(mockRuntime.register).toHaveBeenCalledTimes(1);
    finish();
    await updating;
    expect(manager.getByPlatform('a')?.version).toBe('1.1.0');
    expect(mockRuntime.register).toHaveBeenCalledTimes(2);
});

test('更新拿到同样的源码：不再执行一遍', async () => {
    const manager = await start();
    mockGet.mockResolvedValue({ data: 'a@1.0.0' });
    await manager.installFromUrl('https://a.test/a.js');
    expect(mockRuntime.probe).toHaveBeenCalledTimes(1);
    await expect(manager.update('a')).resolves.toMatchObject({
        ok: true,
        alreadyInstalled: true,
    });
    expect(mockRuntime.probe).toHaveBeenCalledTimes(1);

    mockGet.mockResolvedValue({ data: 'a@1.1.0' });
    await manager.update('a');
    expect(mockRuntime.probe).toHaveBeenCalledTimes(2);
    expect(manager.getByPlatform('a')?.version).toBe('1.1.0');
});
