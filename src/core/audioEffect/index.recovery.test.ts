/**
 * AudioEffect 第二轮：迁移待重试时只写变了的键、包列表读不全不回落选择、清单从未知恢复后重发链、
 * 清单整体损坏按未知、均衡手势取消、单 wav 包 id 按整文件摘要、细粒度派生 atom
 */
import type { AudioEffect as AudioEffectClass } from '.';
import type { ConfigKey, ConfigSchema, IConfig } from '@/core/config';

jest.mock('@dr.pogodin/react-native-fs', () => require('./testFakes').fakeFs);
jest.mock('@/infra/archive', () => require('./testFakes').fakeArchive);
jest.mock('expo/fetch', () => ({ fetch: require('./testFakes').fakeFetch }));
jest.mock('@/infra/paths', () => ({ basePath: '/data' }));
jest.mock('@/infra/fileSystem', () => ({ readUtf8File: jest.fn() }));
jest.mock('@/infra/documentPicker', () => ({ pickFile: mockPickFile }));
jest.mock('@/infra/device', () => ({ os: 'android' }));
jest.mock('@/native/audioEngine', () => ({ audioEngine: mockEngine }));

const mockPickFile = jest.fn();
const mockEngine = {
    fxSetChain: jest.fn(async (_json: string) => undefined),
    fxSetParam: jest.fn(),
    fxGetStats: jest.fn(async () => ({ active: true })),
    fxGetBuiltins: jest.fn(async () => ''),
};

type Fakes = typeof import('./testFakes');
type Store = typeof import('./store');

interface TestConfig extends IConfig {
    store: Map<string, unknown>;
    /** 读这些键时抛错 */
    failing: Set<string>;
}

function makeConfig(initial: Record<string, unknown> = {}): TestConfig {
    const store = new Map<string, unknown>(Object.entries(initial));
    const failing = new Set<string>();
    const read = <K extends ConfigKey>(key: K) => {
        if (failing.has(key)) {
            throw new Error(`read ${key}`);
        }
        return store.get(key) as ConfigSchema[K] | undefined;
    };
    return {
        store,
        failing,
        get: read,
        getStored: read,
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

let fx: AudioEffectClass;
let config: TestConfig;
let fakes: Fakes;
let atoms: Store;
let atomStore: typeof import('@/utils/atomStore')['atomStore'];

function load(initial: Record<string, unknown> = {}, cfg?: TestConfig) {
    jest.resetModules();
    fakes = require('./testFakes');
    atoms = require('./store');
    atomStore = require('@/utils/atomStore').atomStore;
    const { AudioEffect } = require('./index') as typeof import('./index');
    config = cfg ?? makeConfig(initial);
    fx = new AudioEffect({ config });
}

async function start(initial: Record<string, unknown> = {}) {
    load(initial);
    await fx.setup();
    await fx.whenSynced();
}

function lastChain(): { nodes: { id: string; type: string; db?: number }[] } {
    const calls = mockEngine.fxSetChain.mock.calls;
    return JSON.parse(calls[calls.length - 1]![0]);
}

beforeEach(() => {
    jest.clearAllMocks();
    mockEngine.fxSetChain.mockImplementation(async () => undefined);
    mockEngine.fxGetBuiltins.mockImplementation(
        async () => require('./testFixtures').BUILTIN_LIST_JSON,
    );
});

describe('迁移待重试', () => {
    it('只切总开关：只写 enabled，不写 audioEffect.eq；下次启动照常迁移', async () => {
        const cfg = makeConfig({ 'audioEffect.eqPreset': 'Rock' });
        cfg.failing.add('audioEffect.eqGains');
        load({}, cfg);
        await fx.setup();
        fx.setEnabled(true);
        await fx.whenSynced();
        expect(cfg.store.has('audioEffect.eq')).toBe(false);
        expect(cfg.store.get('audioEffect.enabled')).toBe(true);
        cfg.failing.clear();
        load({}, cfg);
        await fx.setup();
        expect(cfg.store.get('audioEffect.eq')).toMatchObject({
            presetId: 'builtin/rock',
        });
    });

    it('用户明确改了均衡器：照常写 eq（那就是用户的新选择）', async () => {
        const cfg = makeConfig({ 'audioEffect.eqPreset': 'Rock' });
        cfg.failing.add('audioEffect.eqGains');
        load({}, cfg);
        await fx.setup();
        fx.selectEqPreset('builtin/pop');
        expect(cfg.store.get('audioEffect.eq')).toMatchObject({
            presetId: 'builtin/pop',
        });
    });
});

describe('包列表读不全', () => {
    it('索引缺失且目录读不了：包内预设的选择不回落、不写回', async () => {
        load({
            'audioEffect.enabled': true,
            'audioEffect.effect': { presetId: 'demo/p', knobs: {} },
        });
        fakes.memFs.writeFile(
            '/data/fx/packs/demo.mfeffect',
            new Uint8Array(4),
        );
        jest.spyOn(fakes.fakeFs, 'readDir').mockRejectedValue(new Error('EIO'));
        await fx.setup();
        expect(atomStore.get(atoms.effectStateAtom).presetId).toBe('demo/p');
        expect(config.store.get('audioEffect.effect')).toEqual({
            presetId: 'demo/p',
            knobs: {},
        });
        expect(config.store.has('audioEffect.packs')).toBe(false);
    });
});

describe('内置清单从未知恢复', () => {
    it('导入前补取成功：目录更新，当前选择重新同步给原生', async () => {
        mockEngine.fxGetBuiltins.mockRejectedValueOnce(new Error('binder'));
        await start({
            'audioEffect.enabled': true,
            'audioEffect.effect': { presetId: 'builtin/fx.concert', knobs: {} },
        });
        expect(lastChain().nodes.map(n => n.id)).not.toContain('concert');
        await fx.prepareImport('file:///nothing');
        await fx.whenSynced();
        expect(lastChain().nodes.map(n => n.id)).toContain('concert');
    });

    it('清单整体损坏：按未知处理（引擎照常 ready，导入 → failed）', async () => {
        jest.spyOn(console, 'warn').mockImplementation(() => {});
        mockEngine.fxGetBuiltins.mockResolvedValue('{');
        await start();
        expect(atomStore.get(atoms.engineStatusAtom)).toBe('ready');
        expect(await fx.prepareImport('file:///nothing')).toEqual({
            ok: false,
            error: 'failed',
        });
        jest.mocked(console.warn).mockRestore();
    });
});

describe('均衡手势取消', () => {
    it('恢复手势前的预设选择与总开关，整链同步，不落库', async () => {
        await start({
            'audioEffect.enabled': false,
            'audioEffect.eq': {
                gains: Array(10).fill(0),
                presetId: 'builtin/flat',
            },
        });
        const before = atomStore.get(atoms.eqStateAtom);
        const stored = JSON.stringify(config.store.get('audioEffect.eq'));
        fx.beginEqGesture();
        fx.previewEqBand(3, 6);
        expect(atomStore.get(atoms.enabledAtom)).toBe(true);
        expect(atomStore.get(atoms.eqStateAtom).presetId).toBeUndefined();
        fx.cancelEqGesture();
        await fx.whenSynced();
        expect(atomStore.get(atoms.eqStateAtom)).toEqual(before);
        expect(atomStore.get(atoms.enabledAtom)).toBe(false);
        expect(JSON.stringify(config.store.get('audioEffect.eq'))).toBe(stored);
        expect(config.store.get('audioEffect.enabled')).toBe(false);
        expect(lastChain().nodes).toEqual([]);
    });

    it('正常结束（commit）照常落库；之后的 cancel 不再生效', async () => {
        await start();
        fx.beginEqGesture();
        fx.previewEqBand(2, 4);
        fx.commitEqBand(2, 4);
        fx.cancelEqGesture();
        expect(atomStore.get(atoms.eqStateAtom).gains[2]).toBe(4);
        expect(config.store.get('audioEffect.eq')).toMatchObject({
            gains: expect.arrayContaining([4]),
        });
    });
});

describe('第三轮', () => {
    it('迁移待重试：显式提交均衡器时一定写 eq，哪怕与读回的缺省值相同', async () => {
        const cfg = makeConfig({ 'audioEffect.eqPreset': 'Rock' });
        cfg.failing.add('audioEffect.eqGains');
        load({}, cfg);
        await fx.setup();
        fx.commitEqBand(0, 0);
        expect(cfg.store.get('audioEffect.eq')).toEqual({
            gains: Array(10).fill(0),
        });
    });

    it('新深链到来：旧确认面板在清理之前同步撤下', async () => {
        await start();
        const URL_A = 'https://example.com/a.mfeffect';
        fakes.memFs.remote.set(URL_A, {
            status: 200,
            body: fakes.zipBytes({
                'manifest.json': JSON.stringify({
                    format: 1,
                    id: 'demo',
                    name: 'Demo',
                    presets: [
                        {
                            id: 'g',
                            name: 'g',
                            kind: 'eq',
                            nodes: [{ id: 'g', type: 'gain', db: -1 }],
                        },
                    ],
                }),
            }),
        });
        await fx.importFromLink(URL_A);
        expect(atomStore.get(atoms.pendingImportAtom)?.status).toBe('ready');
        const next = fx.importFromLink(`${URL_A}?2`);
        expect(atomStore.get(atoms.pendingImportAtom)).toBeNull();
        await next;
    });
});

describe('单个 wav 的包 id', () => {
    it('64 KB 之后才不同的两个文件 → 不同的包', async () => {
        await start();
        const a = fakes.wavBytes(1);
        const b = new Uint8Array(a);
        b[70000] = 7;
        fakes.memFs.writeFile('/picked/a.wav', a);
        fakes.memFs.writeFile('/picked/b.wav', b);
        const ra = await fx.prepareImport('file:///picked/a.wav');
        const rb = await fx.prepareImport('file:///picked/b.wav');
        expect(ra.ok && rb.ok).toBe(true);
        if (ra.ok === false || rb.ok === false) return;
        expect(ra.preview.pack.id).toMatch(/^wav-[0-9a-f]{16}$/);
        expect(ra.preview.pack.source).toBe('impulse');
        expect(ra.preview.pack.id).not.toBe(rb.preview.pack.id);
    });
});

describe('细粒度派生', () => {
    it('拖一个频段：预设 id 与其他频段的订阅不触发', async () => {
        await start();
        const presetCb = jest.fn();
        const band0 = jest.fn();
        const band3 = jest.fn();
        atomStore.sub(atoms.eqPresetIdAtom, presetCb);
        atomStore.sub(atoms.eqBandGainAtoms[0]!, band0);
        atomStore.sub(atoms.eqBandGainAtoms[3]!, band3);
        fx.previewEqBand(3, 5);
        fx.previewEqBand(3, 6);
        expect(presetCb).not.toHaveBeenCalled();
        expect(band0).not.toHaveBeenCalled();
        expect(band3).toHaveBeenCalledTimes(2);
        expect(atomStore.get(atoms.eqBandGainAtoms[3]!)).toBe(6);
    });
});
