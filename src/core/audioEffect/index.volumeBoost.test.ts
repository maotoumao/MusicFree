/**
 * AudioEffect 的音量提升：启动首推就带上、拖动不落库、松手落库、外部改键重新读回、坏值不生效也不写回
 */
import type { AudioEffect as AudioEffectClass } from '.';
import type { EffectChain } from './spec/types';
import type { ConfigKey, ConfigSchema, IConfig } from '@/core/config';

jest.mock('@dr.pogodin/react-native-fs', () => require('./testFakes').fakeFs);
jest.mock('@/infra/archive', () => require('./testFakes').fakeArchive);
jest.mock('expo/fetch', () => ({ fetch: require('./testFakes').fakeFetch }));
jest.mock('@/infra/paths', () => ({ basePath: '/data' }));
jest.mock('@/infra/fileSystem', () => ({ readUtf8File: jest.fn() }));
jest.mock('@/infra/documentPicker', () => ({ pickFile: jest.fn() }));
jest.mock('@/infra/device', () => ({ os: 'android' }));
jest.mock('@/native/audioEngine', () => ({ audioEngine: mockEngine }));

const mockEngine = {
    fxSetChain: jest.fn(async (_json: string) => undefined),
    fxSetParam: jest.fn(),
    fxGetStats: jest.fn(async () => ({ active: true })),
    fxGetBuiltins: jest.fn(async () => ''),
};

const KEY = 'audioEffect.boost';
const CUT = [0, 0, 0, -12, 0, 0, 0, 0, 0, 0];

let fx: AudioEffectClass;
let stored: Map<string, unknown>;
let notify: () => void;

function makeConfig(): IConfig {
    const read = <K extends ConfigKey>(key: K) =>
        stored.get(key) as ConfigSchema[K] | undefined;
    return {
        get: read,
        getStored: read,
        set: <K extends ConfigKey>(key: K, value?: ConfigSchema[K]) => {
            stored.set(key, value);
            notify();
        },
        isValid: <K extends ConfigKey>(
            _k: K,
            _v: unknown,
        ): _v is ConfigSchema[K] => true,
        subscribe: (_keys, cb) => {
            notify = cb;
            return () => undefined;
        },
    };
}

async function start(initial: Record<string, unknown> = {}) {
    jest.resetModules();
    jest.clearAllMocks();
    stored = new Map(Object.entries(initial));
    notify = () => undefined;
    const { AudioEffect } = require('./index') as typeof import('./index');
    fx = new AudioEffect({ config: makeConfig(), isPlaying: () => true });
    await fx.setup();
    await fx.whenSynced();
}

const chains = (): EffectChain[] =>
    mockEngine.fxSetChain.mock.calls.map(([json]) => JSON.parse(json));

/** 链首余量（dB） */
function headDb(chain: EffectChain | undefined): number | undefined {
    const node = chain?.nodes[0];
    return node?.type === 'gain' ? node.db : undefined;
}

it('启动：首推就带上提升量；原声 + 无时它就是最终的链，不重发', async () => {
    await start({ [KEY]: 5 });
    expect(chains()).toHaveLength(1);
    expect(headDb(chains()[0])).toBe(2);
});

it('启动：开着均衡时首推也带提升量，随后换成完整的链', async () => {
    await start({ [KEY]: 5, 'audioEffect.eq': { gains: CUT } });
    expect(headDb(chains()[0])).toBe(2);
    expect(
        chains()
            .at(-1)!
            .nodes.map(n => n.type),
    ).toEqual(['gain', 'eq', 'limiter']);
});

it('没存过时不写；拖动实时换链但不落库，松手才落库', async () => {
    await start();
    expect(stored.has(KEY)).toBe(false);
    fx.previewVolumeBoost(3);
    await fx.whenSynced();
    expect(headDb(chains().at(-1))).toBe(0);
    expect(stored.has(KEY)).toBe(false);
    fx.commitVolumeBoost(4);
    await fx.whenSynced();
    expect(headDb(chains().at(-1))).toBe(1);
    expect(stored.get(KEY)).toBe(4);
    // 归 0：回到关态链
    fx.commitVolumeBoost(0);
    await fx.whenSynced();
    expect(
        chains()
            .at(-1)!
            .nodes.map(n => n.id),
    ).toEqual(['_sharedHeadroom']);
    expect(stored.get(KEY)).toBe(0);
});

it('切均衡预设、把音效选成无不改提升量', async () => {
    await start({ [KEY]: 6 });
    fx.selectEqPreset('builtin/rock');
    fx.selectEffect(null);
    await fx.whenSynced();
    expect(stored.get(KEY)).toBe(6);
    expect(chains().at(-1)!.nodes.at(-1)!.id).toBe('_limiter');
});

it('坏值按 0，不写回', async () => {
    await start({ [KEY]: 'loud' });
    expect(chains()[0]!.nodes.map(n => n.id)).toEqual(['_sharedHeadroom']);
    expect(stored.get(KEY)).toBe('loud');
});

it('外部改了键：重新读回并同步', async () => {
    await start();
    stored.set(KEY, 6);
    notify();
    await fx.whenSynced();
    expect(headDb(chains().at(-1))).toBe(3);
});
