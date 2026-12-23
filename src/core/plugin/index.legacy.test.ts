/** 安装相关用例（与 index.test.ts 同一套依赖桩）：content:// 文件安装、忽略 appVersion */

import { PluginRuntimeError } from '@/pluginRuntime/host/runtimeErrors';

import { setPlugins } from './store';

import { PluginManager } from '.';

import type { IConfig } from '@/core/config';

interface FakeStore {
    getString(key: string): string | undefined;
    getNumber(key: string): number | undefined;
    set(key: string, value: string | number): void;
    remove(key: string): void;
    getAllKeys(): string[];
    clearAll(): void;
}

// —— 依赖 mock：绕开原生（MMKV / fs / TagLib / 插件运行时）——

jest.mock('@/infra/storage', () => {
    const stores = new Map<string, FakeStore>();
    const create = (): FakeStore => {
        const strings = new Map<string, string>();
        const numbers = new Map<string, number>();
        return {
            getString: key => strings.get(key),
            getNumber: key => numbers.get(key),
            set: (key, value) => {
                if (typeof value === 'number') {
                    numbers.set(key, value);
                } else {
                    strings.set(key, value);
                }
            },
            remove: key => {
                strings.delete(key);
                numbers.delete(key);
            },
            getAllKeys: () => [...strings.keys(), ...numbers.keys()],
            clearAll: () => {
                strings.clear();
                numbers.clear();
            },
        };
    };
    return {
        __stores: stores,
        getOrCreateMMKV: (id: string) => {
            let store = stores.get(id);
            if (!store) {
                store = create();
                stores.set(id, store);
            }
            return store;
        },
        getObject: (store: FakeStore, key: string) => {
            const raw = store.getString(key);
            if (raw === undefined) {
                return undefined;
            }
            try {
                return JSON.parse(raw);
            } catch {
                return undefined;
            }
        },
        setObject: (store: FakeStore, key: string, value: unknown) => {
            if (value === undefined) {
                store.remove(key);
                return true;
            }
            store.set(key, JSON.stringify(value));
            return true;
        },
    };
});

const mockList = jest.fn<Promise<string[]>, []>(() => Promise.resolve([]));
const mockRead = jest.fn<Promise<string>, [string]>(() => Promise.resolve(''));
jest.mock('./sourceStore', () => ({
    PluginSourceStore: class {
        list = mockList;
        read = (file: string) => mockRead(file);
        save = jest.fn(() => Promise.resolve());
        remove = jest.fn(() => Promise.resolve());
    },
}));

// 判定改由 utils 的 isLocalPlatform 提供，故替身须用真实 wire 值，不能自造一个 'local'
jest.mock('./localPlugin', () => ({
    localPlugin: { platform: '本地', hash: 'local-plugin-hash' },
}));

// 运行时池假体：把 axios 返回的 JSON 源码当元数据（驱动真实安装路径的探测步骤）
const mockRuntime = {
    register: jest.fn(),
    refusalOf: () => undefined,
    failureStreakOf: () => 0,
    remove: jest.fn(),
    setEnabled: jest.fn(),
    pushUserVariables: jest.fn(),
    drain: async () => undefined,
    probe: jest.fn(async (source: string) => {
        try {
            return { meta: JSON.parse(source), supportedMethods: [] };
        } catch (e) {
            throw new PluginRuntimeError('SOURCE_ERROR', String(e));
        }
    }),
};
jest.mock('./runtime', () => ({ createRuntimePool: () => mockRuntime }));

// axios 假体：#fetchText 唯一的网络出口；按注册路由返回源码
jest.mock('axios', () => ({
    __esModule: true,
    default: { get: jest.fn() },
}));

jest.mock('@dr.pogodin/react-native-fs', () => ({ readFile: jest.fn() }));
// 原生计时器永不触发：setup 的 fire-and-forget 清理段不真正执行；前台超时照常走 JS 计时器
jest.mock('@/native/specs/NativeTimer', () => ({
    __esModule: true,
    default: {
        onTimerFire: () => undefined,
        setTimeout: () => undefined,
        clearTimeout: () => undefined,
    },
}));
jest.mock('@/infra/device', () => ({ appVersion: '1.0.0' }));
// hooks.ts 直接 import react-native-mmkv（ESM，Jest 不转译）；快照不用 hooks，stub 即可
jest.mock('react-native-mmkv', () => ({
    useMMKVObject: () => [undefined, jest.fn()],
    createMMKV: jest.fn(),
}));

const registry = (
    jest.requireMock('@/infra/storage') as {
        __stores: Map<string, FakeStore>;
    }
).__stores;

const axiosGet = (jest.requireMock('axios') as { default: { get: jest.Mock } })
    .default.get;

/** 注册 URL→源码路由；未注册的 URL 触发网络失败（模拟死链） */
function routeHttp(sources: Record<string, string>): void {
    axiosGet.mockImplementation((fullUrl: string) => {
        const base = fullUrl.split('?')[0] ?? '';
        if (!(base in sources)) {
            return Promise.reject(new Error('unrouted'));
        }
        return Promise.resolve({ data: sources[base] });
    });
}

/** 安装源码假体：编码 platform / version，供运行时池假体解析 */
function pluginSource(
    platform: string,
    version = '1.0.0',
    appVersion?: string,
): string {
    return JSON.stringify({ platform, version, appVersion });
}

/** 除订阅源外的配置值；用例按需塞入，未塞的读到 undefined（走各调用点的 ?? 默认） */
const configValues = new Map<string, unknown>();
const configWatchers = new Set<{ keys: readonly string[]; cb: () => void }>();
const config = {
    get: jest.fn((key: string) =>
        key === 'plugin.subscribeUrl' ? [] : configValues.get(key),
    ),
    getStored: jest.fn((key: string) =>
        key === 'plugin.subscribeUrl' ? [] : configValues.get(key),
    ),
    set: jest.fn(),
    subscribe: jest.fn((keys: readonly string[], cb: () => void) => {
        const entry = { keys, cb };
        configWatchers.add(entry);
        return () => configWatchers.delete(entry);
    }),
} as unknown as IConfig;

async function setupFresh(): Promise<PluginManager> {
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
    // 清空各 store 内容而非移除实例：meta.ts 的 pluginMetaStore 在模块加载期已捕获，
    // 直接 registry.clear() 只会孤立该实例、其内容仍跨用例残留
    registry.forEach(store => store.clearAll());
    configValues.clear();
    configWatchers.clear();
    mockList.mockReset();
    mockList.mockResolvedValue([]);
    mockRead.mockReset();
    mockRead.mockResolvedValue('');
    axiosGet.mockReset();
    (config.get as jest.Mock).mockClear();
    setPlugins(new Map());
});

describe('文件安装', () => {
    it('调用方给了真实文件名：content:// 末段像 .json、文件名是 .js → 按脚本装', async () => {
        const manager = await setupFresh();
        const { readFile } = jest.requireMock(
            '@dr.pogodin/react-native-fs',
        ) as { readFile: jest.Mock };
        readFile.mockResolvedValueOnce(pluginSource('pf'));

        const results = await manager.installFromFile(
            'content://provider/42.json',
            { fileName: 'plugin.js' },
        );

        expect(results).toEqual([{ ok: true, platform: 'pf' }]);
    });

    it('读文件超时（provider 卡住）：按读失败收场，迟到的内容不再装上', async () => {
        const manager = await setupFresh();
        const { readFile } = jest.requireMock(
            '@dr.pogodin/react-native-fs',
        ) as { readFile: jest.Mock };
        let finishRead: (text: string) => void = () => {};
        readFile.mockReturnValueOnce(
            new Promise<string>(resolve => {
                finishRead = resolve;
            }),
        );
        jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
        let results: Awaited<ReturnType<typeof manager.installFromFile>>;
        try {
            let settled = false;
            const pending = manager
                .installFromFile('content://stuck/doc/1', {
                    fileName: 'late.js',
                })
                .finally(() => {
                    settled = true;
                });
            await jest.advanceTimersByTimeAsync(14_999);
            expect(settled).toBe(false);
            await jest.advanceTimersByTimeAsync(1);
            results = await pending;
        } finally {
            jest.useRealTimers();
        }
        // 超时之后读取才回来：内容不得再被装上
        finishRead(pluginSource('late'));
        await new Promise(resolve => setImmediate(resolve));

        expect(results).toEqual([{ ok: false, reason: 'invalid' }]);
        expect(manager.getByPlatform('late')).toBeUndefined();
    });
});

describe('appVersion 只读不判', () => {
    it('范围不含当前 App 的插件照常安装，重启后也照常可用', async () => {
        const manager = await setupFresh();
        routeHttp({
            'https://ex/a.js': pluginSource('a', '1.0.0', '^0.6.0'),
            'https://ex/b.js': pluginSource('b', '1.0.0', '>=99.0.0'),
        });
        for (const name of ['a', 'b']) {
            expect(
                (await manager.installFromUrl(`https://ex/${name}.js`))[0],
            ).toMatchObject({ ok: true, platform: name });
        }
        mockList.mockResolvedValue(
            ['a', 'b'].map(
                name =>
                    JSON.parse(
                        registry.get('plugin-meta')!.getString(`${name}.meta`)!,
                    ).file as string,
            ),
        );

        const restarted = new PluginManager({
            config,
            getCurrentMusic: () => null,
            getLocale: () => 'zh-CN',
            subscribeLocale: () => undefined,
        });
        await restarted.setup();

        for (const name of ['a', 'b']) {
            expect(restarted.getByPlatform(name)?.state).toBe('pending');
        }
    });
});
