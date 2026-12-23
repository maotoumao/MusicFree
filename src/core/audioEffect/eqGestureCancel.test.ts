/**
 * 均衡器拖动手势被取消：恢复手势前的选择并落库（拖动中被别的落库写进 config 的预览值一并写回）
 * 原生引擎、文件系统、归档都是替身；每个用例重新加载模块，atom 状态互不影响
 */
import type { AudioEffect as AudioEffectClass } from '.';
import type { ConfigKey, ConfigSchema, IConfig } from '@/core/config';

jest.mock('@dr.pogodin/react-native-fs', () => require('./testFakes').fakeFs);
jest.mock('@/infra/archive', () => require('./testFakes').fakeArchive);
jest.mock('expo/fetch', () => ({ fetch: require('./testFakes').fakeFetch }));
jest.mock('@/infra/paths', () => ({ basePath: '/data' }));
jest.mock('@/infra/fileSystem', () => ({
    readUtf8File: async (path: string) =>
        Buffer.from(require('./testFakes').memFs.readFile(path)).toString(
            'utf8',
        ),
}));
jest.mock('@/infra/documentPicker', () => ({ pickFile: jest.fn() }));
jest.mock('@/infra/device', () => ({ os: 'android' }));
jest.mock('@/native/audioEngine', () => ({ audioEngine: mockEngine }));

const mockEngine = {
    fxSetChain: jest.fn(async (_json: string) => undefined),
    fxSetParam: jest.fn(),
    fxGetStats: jest.fn(async () => ({ active: true })),
    fxGetBuiltins: jest.fn(async () => ''),
};

type Fakes = typeof import('./testFakes');
type EqNode = { id: string; type: string; bands?: { gain: number }[] };

let fx: AudioEffectClass;
let store: Map<string, unknown>;
let fakes: Fakes;

function makeConfig(initial: Record<string, unknown>): IConfig {
    store = new Map(Object.entries(initial));
    return {
        get: <K extends ConfigKey>(key: K) =>
            store.get(key) as ConfigSchema[K] | undefined,
        getStored: <K extends ConfigKey>(key: K) =>
            store.get(key) as ConfigSchema[K] | undefined,
        set: <K extends ConfigKey>(key: K, value?: ConfigSchema[K]) => {
            if (value === undefined) store.delete(key);
            else store.set(key, value);
        },
        isValid: <K extends ConfigKey>(
            _k: K,
            _v: unknown,
        ): _v is ConfigSchema[K] => true,
        subscribe: () => () => undefined,
    };
}

async function start(initial: Record<string, unknown> = {}) {
    jest.resetModules();
    fakes = require('./testFakes');
    const { AudioEffect } = require('./index') as typeof import('./index');
    fx = new AudioEffect({
        config: makeConfig(initial),
        isPlaying: () => true,
    });
    await fx.setup();
    await fx.whenSynced();
}

/** 最后一次发给原生的整链里图形均衡节点的各段增益；没有均衡节点 → undefined */
async function sentEqGains(): Promise<number[] | undefined> {
    await fx.whenSynced();
    const calls = mockEngine.fxSetChain.mock.calls;
    const chain = JSON.parse(calls[calls.length - 1]![0]) as {
        nodes: EqNode[];
    };
    return chain.nodes.find(n => n.id === '_eq0')?.bands?.map(b => b.gain);
}

/** 装一个带参数均衡预设的包，返回预设完整 id */
async function installEqPack(): Promise<string> {
    fakes.memFs.writeFile(
        '/picked/p.mfeffect',
        fakes.zipBytes({
            'manifest.json': JSON.stringify({
                format: 1,
                id: 'demo',
                name: 'Demo',
                presets: [
                    {
                        id: 'p',
                        name: 'P',
                        kind: 'eq',
                        nodes: [
                            {
                                id: 'e',
                                type: 'eq',
                                bands: [
                                    {
                                        filter: 'peaking',
                                        freq: 1000,
                                        q: 1,
                                        gain: 6,
                                    },
                                ],
                            },
                        ],
                    },
                ],
            }),
        }),
    );
    const prepared = await fx.prepareImport('file:///picked/p.mfeffect');
    if (!prepared.ok) throw new Error(prepared.error);
    const confirmed = await fx.confirmImport(prepared.preview.token);
    if (!confirmed.ok) throw new Error(confirmed.error);
    return 'demo/p';
}

beforeEach(() => {
    jest.clearAllMocks();
    mockEngine.fxGetBuiltins.mockImplementation(
        async () => require('./testFixtures').BUILTIN_LIST_JSON,
    );
});

describe('cancelEqGesture', () => {
    it('拖动中发生包变更（落库了预览值）再取消：config 回到手势前', async () => {
        await start();
        fx.commitEqBand(2, 1);
        const before = store.get('audioEffect.eq');
        fx.beginEqGesture();
        fx.previewEqBand(2, 6);
        await installEqPack();
        expect(
            (store.get('audioEffect.eq') as { gains: number[] }).gains[2],
        ).toBe(6);
        fx.cancelEqGesture();
        expect(store.get('audioEffect.eq')).toEqual(before);
        expect((await sentEqGains())?.[2]).toBe(1);
    });
});
