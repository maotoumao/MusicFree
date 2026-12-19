/**
 * Cast 单测：原生状态镜像（先订阅后快照）、搜索生命周期（面板 × 前后台 × 局域网）、
 * 失败原因（取消静默 / 面板开关决定谁来提示）、「上次使用」只在稳定投放 30 秒后记、
 * 延迟提示秒数一次会话只定一次
 * 原生桥、定时器、AppState 用可控假实现；hooks 直接当函数调（useAtomValue 读默认 store）
 */
import { AppState } from 'react-native';

interface FakeTimer {
    ms: number;
    resolve: () => void;
    aborted: boolean;
}
const timers: FakeTimer[] = [];

jest.mock('@/infra/timer', () => ({
    delay: (ms: number, opts?: { signal?: AbortSignal }) =>
        new Promise<void>((resolve, reject) => {
            const entry: FakeTimer = { ms, resolve, aborted: false };
            timers.push(entry);
            opts?.signal?.addEventListener('abort', () => {
                entry.aborted = true;
                reject(new Error('AbortError'));
            });
        }),
}));

jest.mock('@/infra/uiMirror', () => {
    const { getDefaultStore } = jest.requireActual('jotai');
    return {
        publishToUi: (a: unknown, v: unknown) => getDefaultStore().set(a, v),
    };
});

jest.mock('jotai', () => {
    const actual = jest.requireActual('jotai');
    return {
        ...actual,
        useAtomValue: (a: unknown) => actual.getDefaultStore().get(a),
    };
});

type Listener<T> = (value: T) => void;
const mockEmit = {
    state: null as Listener<unknown> | null,
    devices: null as ((d: unknown[], s: boolean) => void) | null,
    lan: null as Listener<boolean> | null,
    ended: null as Listener<unknown> | null,
};
const mockNative = {
    available: true,
    lan: true,
    startDiscovery: jest.fn(),
    stopDiscovery: jest.fn(),
    connect: jest.fn<Promise<void>, [string, string | null]>(),
    disconnect: jest.fn(() => Promise.resolve()),
    switchToLocal: jest.fn(() => Promise.resolve()),
    setRemoteVolume: jest.fn(() => Promise.resolve()),
    getState: jest.fn(),
    getDiagnostics: jest.fn(() => Promise.resolve('diag')),
};

jest.mock('@/native/cast', () => ({
    nativeCast: {
        get available() {
            return mockNative.available;
        },
        startDiscovery: () => mockNative.startDiscovery(),
        stopDiscovery: () => mockNative.stopDiscovery(),
        connect: (udn: string, f: string | null) => mockNative.connect(udn, f),
        disconnect: () => mockNative.disconnect(),
        switchToLocal: () => mockNative.switchToLocal(),
        setRemoteVolume: () => mockNative.setRemoteVolume(),
        getState: () => mockNative.getState(),
        isLanAvailable: () => mockNative.lan,
        getDiagnostics: () => mockNative.getDiagnostics(),
        onState: (cb: Listener<unknown>) => {
            mockEmit.state = cb;
            return () => (mockEmit.state = null);
        },
        onDevices: (cb: (d: unknown[], s: boolean) => void) => {
            mockEmit.devices = cb;
            return () => (mockEmit.devices = null);
        },
        onLanChange: (cb: Listener<boolean>) => {
            mockEmit.lan = cb;
            return () => (mockEmit.lan = null);
        },
        onEnded: (cb: Listener<unknown>) => {
            mockEmit.ended = cb;
            return () => (mockEmit.ended = null);
        },
        errorCodeOf: (e: { code?: string }) => e?.code ?? 'UNREACHABLE',
    },
}));

import {
    Cast,
    noticeSecondsOf,
    useCastDevices,
    useCastNoticeSeconds,
    useCastProblem,
    useCastState,
} from '.';

import type { CastState } from '.';
import type { ConfigKey, ConfigSchema, IConfig } from '@/core/config';

const TV = {
    udn: 'uuid:tv',
    name: '客厅电视',
    manufacturer: '100TV',
    model: 'R1',
    hasVolume: true,
};
const IDLE: CastState = {
    phase: 'idle',
    target: null,
    format: null,
    remoteVolume: null,
    latencyMs: null,
};
const casting = (over: Partial<CastState> = {}): CastState => ({
    phase: 'casting',
    target: TV,
    format: 'flac',
    remoteVolume: 30,
    latencyMs: null,
    ...over,
});

let appStateHandler: ((s: string) => void) | null = null;
const values: Partial<ConfigSchema> = {};
const config = {
    get: <K extends ConfigKey>(key: K) => values[key] as ConfigSchema[K],
    set: jest.fn(<K extends ConfigKey>(key: K, value: ConfigSchema[K]) => {
        values[key] = value;
    }),
} as unknown as IConfig;

const flush = () => new Promise(resolve => setImmediate(resolve));

let cast: Cast;
beforeEach(() => {
    jest.clearAllMocks();
    timers.length = 0;
    mockNative.available = true;
    mockNative.lan = true;
    mockNative.getState.mockResolvedValue(IDLE);
    mockNative.connect.mockResolvedValue(undefined);
    delete values['cast.lastDevice'];
    jest.spyOn(AppState, 'addEventListener').mockImplementation(((
        _: string,
        handler: (s: string) => void,
    ) => {
        appStateHandler = handler;
        return { remove: () => (appStateHandler = null) };
    }) as never);
    Object.defineProperty(AppState, 'currentState', {
        value: 'active',
        configurable: true,
    });
    cast = new Cast({ config });
    cast.setup();
});
afterEach(() => cast.dispose());

describe('状态镜像', () => {
    it('快照只在还没收到事件时采用', async () => {
        mockNative.getState.mockResolvedValue(casting());
        cast.dispose();
        cast = new Cast({ config });
        cast.setup();
        mockEmit.state?.(IDLE); // 事件先到
        await flush();
        expect(useCastState().phase).toBe('idle');
    });

    it('没有事件时用快照', async () => {
        mockNative.getState.mockResolvedValue(casting());
        cast.dispose();
        cast = new Cast({ config });
        cast.setup();
        await flush();
        expect(useCastState().target?.udn).toBe(TV.udn);
    });
});

describe('搜索生命周期', () => {
    it('面板开着 + 前台 + 有局域网才搜，关面板即停', () => {
        cast.openPanel();
        expect(mockNative.startDiscovery).toHaveBeenCalledTimes(1);
        cast.closePanel();
        expect(mockNative.stopDiscovery).toHaveBeenCalledTimes(1);
    });

    it('进后台停、回前台续', () => {
        cast.openPanel();
        appStateHandler?.('background');
        expect(mockNative.stopDiscovery).toHaveBeenCalledTimes(1);
        appStateHandler?.('active');
        expect(mockNative.startDiscovery).toHaveBeenCalledTimes(2);
    });

    it('没有局域网不搜，连上后开始', () => {
        mockNative.lan = false;
        cast.openPanel();
        expect(mockNative.startDiscovery).not.toHaveBeenCalled();
        mockNative.lan = true;
        mockEmit.lan?.(true);
        expect(mockNative.startDiscovery).toHaveBeenCalledTimes(1);
    });

    it('重新搜索：搜索中再调 startDiscovery', () => {
        cast.openPanel();
        cast.rescan();
        expect(mockNative.startDiscovery).toHaveBeenCalledTimes(2);
    });

    it('构造时在后台、setup 前已回前台：setup 读当前值，面板能搜', () => {
        cast.dispose();
        Object.defineProperty(AppState, 'currentState', {
            value: 'background',
            configurable: true,
        });
        cast = new Cast({ config });
        Object.defineProperty(AppState, 'currentState', {
            value: 'active',
            configurable: true,
        });
        cast.setup();
        cast.openPanel();
        expect(mockNative.startDiscovery).toHaveBeenCalledTimes(1);
    });

    it('开始搜索时先乐观置 searching，并保留上一轮的设备', () => {
        const tv = {
            udn: 'uuid:tv',
            name: '客厅电视',
            manufacturer: '',
            model: '',
            hasVolume: true,
        };
        mockEmit.devices?.([tv], false);
        cast.openPanel();
        expect(useCastDevices()).toEqual({ devices: [tv], searching: true });
    });
});

describe('失败原因', () => {
    it('连接失败记原因并通知（带面板开关）', async () => {
        const listener = jest.fn();
        cast.subscribeProblem(listener);
        mockNative.connect.mockRejectedValue({ code: 'NO_FETCH' });
        cast.openPanel();
        await cast.connect(TV);
        expect(useCastProblem()).toEqual({
            kind: 'failed',
            udn: TV.udn,
            name: TV.name,
            code: 'NO_FETCH',
        });
        expect(listener).toHaveBeenCalledWith(
            expect.objectContaining({ code: 'NO_FETCH' }),
            true,
        );
    });

    it('取消不记原因', async () => {
        mockNative.connect.mockRejectedValue({ code: 'CANCELLED' });
        await cast.connect(TV);
        expect(useCastProblem()).toBeNull();
    });

    it('意外断开记原因；面板关着时通知方据此弹 toast', () => {
        const listener = jest.fn();
        cast.subscribeProblem(listener);
        mockEmit.ended?.({
            udn: TV.udn,
            name: TV.name,
            code: 'STOPPED_BY_DEVICE',
        });
        expect(useCastProblem()?.kind).toBe('ended');
        expect(listener).toHaveBeenCalledWith(expect.anything(), false);
    });

    it('关面板、发起新连接都清掉原因', async () => {
        mockEmit.ended?.({ udn: TV.udn, name: TV.name, code: 'LAN_LOST' });
        cast.closePanel();
        expect(useCastProblem()).toBeNull();
        mockEmit.ended?.({ udn: TV.udn, name: TV.name, code: 'LAN_LOST' });
        await cast.connect(TV);
        expect(useCastProblem()).toBeNull();
    });
});

describe('上次使用', () => {
    it('稳定投放 30 秒后才记设备与格式', async () => {
        mockEmit.state?.(casting());
        expect(timers.at(-1)?.ms).toBe(30_000);
        expect(config.set).not.toHaveBeenCalled();
        timers.at(-1)?.resolve();
        await flush();
        expect(values['cast.lastDevice']).toEqual({
            udn: TV.udn,
            name: TV.name,
            format: 'flac',
        });
    });

    it('不到 30 秒就断开：不记', async () => {
        mockEmit.state?.(casting());
        const timer = timers.at(-1);
        mockEmit.state?.(IDLE);
        expect(timer?.aborted).toBe(true);
        await flush();
        expect(config.set).not.toHaveBeenCalled();
    });

    it('同一会话的音量 / 延迟更新不重新计时', () => {
        mockEmit.state?.(casting());
        mockEmit.state?.(casting({ remoteVolume: 50, latencyMs: 4200 }));
        expect(timers.filter(t => !t.aborted)).toHaveLength(1);
    });

    it('连接时带上这台设备记住的格式，其他设备不带', async () => {
        values['cast.lastDevice'] = {
            udn: TV.udn,
            name: TV.name,
            format: 'wav',
        };
        await cast.connect(TV);
        expect(mockNative.connect).toHaveBeenLastCalledWith(TV.udn, 'wav');
        await cast.connect({ ...TV, udn: 'uuid:other' });
        expect(mockNative.connect).toHaveBeenLastCalledWith('uuid:other', null);
    });
});

describe('延迟提示', () => {
    it('秒数向上取整并限制在 2～5', () => {
        expect(noticeSecondsOf(1200)).toBe(2);
        expect(noticeSecondsOf(4200)).toBe(5);
        expect(noticeSecondsOf(3100)).toBe(4);
        expect(noticeSecondsOf(9000)).toBe(5);
    });

    it('一次会话只定一次，回本机后清空', () => {
        mockEmit.state?.(casting({ latencyMs: 2500 }));
        expect(useCastNoticeSeconds()).toBe(3);
        mockEmit.state?.(casting({ latencyMs: 4600 }));
        expect(useCastNoticeSeconds()).toBe(3);
        mockEmit.state?.(IDLE);
        expect(useCastNoticeSeconds()).toBeNull();
    });
});

it('不支持投放的平台：setup 不订阅', () => {
    cast.dispose();
    mockEmit.state = null;
    mockNative.available = false;
    jest.isolateModules(() => {
        // available 在构造时读一次
        const { Cast: Fresh } = require('.');
        const instance = new Fresh({ config });
        instance.setup();
        expect(mockEmit.state).toBeNull();
    });
});
