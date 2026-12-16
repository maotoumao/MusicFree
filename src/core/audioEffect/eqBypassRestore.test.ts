/**
 * 均衡器的「按住对比」与撤销：previewEqBypass 只改发给原生的链、不落库；
 * getEqSnapshot / restoreEq 来回一趟选择不变，预设已删时按快照曲线转自定义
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

type Store = typeof import('./store');
type Fakes = typeof import('./testFakes');
type EqNode = { id: string; type: string; bands?: { gain: number }[] };

let fx: AudioEffectClass;
let store: Map<string, unknown>;
let atoms: Store;
let fakes: Fakes;
let atomStore: typeof import('@/utils/atomStore').atomStore;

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

/** @param beforeSetup 模块已加载、setup 之前（如让读包目录失败） */
async function start(
    initial: Record<string, unknown> = {},
    beforeSetup?: () => void,
) {
    jest.resetModules();
    fakes = require('./testFakes');
    atoms = require('./store');
    atomStore = require('@/utils/atomStore').atomStore;
    const { AudioEffect } = require('./index') as typeof import('./index');
    fx = new AudioEffect({ config: makeConfig(initial) });
    beforeSetup?.();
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

describe('previewEqBypass', () => {
    it('开：发平直均衡、不落库也不改选择；关：恢复原曲线', async () => {
        await start({ 'audioEffect.enabled': true });
        fx.selectEqPreset('builtin/rock');
        const rock = await sentEqGains();
        expect(rock?.some(g => g !== 0)).toBe(true);
        const saved = store.get('audioEffect.eq');

        fx.previewEqBypass(true);
        expect(atomStore.get(atoms.eqBypassedAtom)).toBe(true);
        expect(await sentEqGains()).toEqual(Array(10).fill(0));
        expect(store.get('audioEffect.eq')).toBe(saved);
        expect(atomStore.get(atoms.eqStateAtom).presetId).toBe('builtin/rock');

        fx.previewEqBypass(false);
        expect(await sentEqGains()).toEqual(rock);
    });

    it('总开关关着：开不了，什么也不发', async () => {
        await start({ 'audioEffect.enabled': false });
        const before = mockEngine.fxSetChain.mock.calls.length;
        fx.previewEqBypass(true);
        await fx.whenSynced();
        expect(mockEngine.fxSetChain.mock.calls.length).toBe(before);
        // 打开总开关后发的是真实曲线，不是平直
        fx.commitEqBand(0, 5);
        fx.setEnabled(true);
        expect((await sentEqGains())?.[0]).toBe(5);
    });

    it('旁路中拖频段（预览、未松手）：立即结束旁路，发出的是真实曲线', async () => {
        await start({ 'audioEffect.enabled': true });
        // 只用负增益：没有增益余量节点，预览与旁路链结构相同，走逐参数发送
        fx.commitEqBand(0, -3);
        fx.previewEqBypass(true);
        expect(await sentEqGains()).toEqual(Array(10).fill(0));
        const saved = store.get('audioEffect.eq');
        mockEngine.fxSetParam.mockClear();
        const chainsBefore = mockEngine.fxSetChain.mock.calls.length;

        fx.previewEqBand(2, -4);
        await fx.whenSynced();
        const sent = new Map(
            mockEngine.fxSetParam.mock.calls.map(
                (call: unknown[]) =>
                    [`${call[0]}:${call[1]}`, call[2]] as const,
            ),
        );
        expect(sent.get('_eq0:bands.2.gain')).toBe(-4);
        expect(sent.get('_eq0:bands.0.gain')).toBe(-3);
        expect(mockEngine.fxSetChain.mock.calls.length).toBe(chainsBefore);
        expect(atomStore.get(atoms.eqBypassedAtom)).toBe(false);
        // 还没松手：不落库
        expect(store.get('audioEffect.eq')).toBe(saved);
    });

    it('旁路中别处落库：结束旁路，界面跟着的旁路态也清掉', async () => {
        await start({ 'audioEffect.enabled': true });
        fx.previewEqBypass(true);
        fx.selectEqPreset('builtin/pop');
        expect(atomStore.get(atoms.eqBypassedAtom)).toBe(false);
        expect((await sentEqGains())?.some(g => g !== 0)).toBe(true);

        fx.previewEqBypass(true);
        fx.selectEffect(null);
        expect(atomStore.get(atoms.eqBypassedAtom)).toBe(false);
    });

    it('关总开关期间松手：重新打开后不会卡在旁路', async () => {
        await start({ 'audioEffect.enabled': true });
        fx.commitEqBand(1, 3);
        fx.previewEqBypass(true);
        fx.setEnabled(false);
        fx.previewEqBypass(false);
        fx.setEnabled(true);
        expect((await sentEqGains())?.[1]).toBe(3);
    });
});

describe('getEqSnapshot / restoreEq', () => {
    it('快照是副本；恢复后选择与落库都回到快照', async () => {
        await start({ 'audioEffect.enabled': true });
        fx.commitEqBand(0, 3);
        fx.selectEqPreset('builtin/rock');
        const snapshot = fx.getEqSnapshot();
        snapshot.gains[0] = 99;
        expect(atomStore.get(atoms.eqStateAtom).gains[0]).not.toBe(99);

        const before = fx.getEqSnapshot();
        fx.selectEqCustom();
        fx.commitEqBand(4, -6);
        fx.restoreEq(before);
        expect(atomStore.get(atoms.eqStateAtom)).toEqual(before);
        expect(store.get('audioEffect.eq')).toEqual(before);
        expect(await sentEqGains()).toEqual(before.gains);
    });

    it('快照里的包内预设已被删：按快照曲线转自定义，切回自定义的快照槽保留', async () => {
        await start({ 'audioEffect.enabled': true });
        const id = await installEqPack();
        fx.commitEqBand(0, 2);
        fx.selectEqPreset(id);
        const snapshot = fx.getEqSnapshot();
        expect(snapshot.presetId).toBe(id);

        await fx.deletePack('demo');
        fx.commitEqBand(5, 7);
        fx.restoreEq(snapshot);
        const eq = atomStore.get(atoms.eqStateAtom);
        expect(eq.presetId).toBeUndefined();
        expect(eq.gains).toEqual(snapshot.gains);
        expect(eq.customGains).toEqual(snapshot.customGains);
        expect(store.get('audioEffect.eq')).toEqual(eq);
    });

    it('包索引没读回来：快照里查不到的包内预设不当已删，原样恢复', async () => {
        const eq = { gains: Array(10).fill(1), presetId: 'demo/p' };
        await start(
            { 'audioEffect.enabled': true, 'audioEffect.eq': eq },
            () => {
                // 包目录在、但读不了：索引不完整
                const { packsDir } =
                    require('./paths') as typeof import('./paths');
                fakes.memFs.writeFile(`${packsDir}/keep`, '');
                jest.spyOn(fakes.fakeFs, 'readDir').mockRejectedValue(
                    new Error('EIO'),
                );
            },
        );
        const snapshot = fx.getEqSnapshot();
        expect(snapshot.presetId).toBe('demo/p');

        fx.commitEqBand(0, 3);
        fx.restoreEq(snapshot);
        expect(atomStore.get(atoms.eqStateAtom).presetId).toBe('demo/p');
        expect(
            (store.get('audioEffect.eq') as { presetId?: string }).presetId,
        ).toBe('demo/p');
    });

    it('不合法的快照按读回持久化的规则校验（越界夹住）', async () => {
        await start({ 'audioEffect.enabled': true });
        fx.restoreEq({ gains: [30, 0, 0, 0, 0, 0, 0, 0, 0, -30] });
        const gains = atomStore.get(atoms.eqStateAtom).gains;
        expect(gains[0]).toBe(12);
        expect(gains[9]).toBe(-12);
    });
});

describe('cancelEqGesture', () => {
    it('拖动中发生包变更（落库了预览值）再取消：config 回到手势前', async () => {
        await start({ 'audioEffect.enabled': true });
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
