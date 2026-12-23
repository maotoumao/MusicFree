/**
 * AudioEffect 启动与导入闸：同步读回 + 异步探测（pending → ready / 不可用 / 偶发错误）、迁移失败不占完成标记、
 * 包索引读不回不回落选择、导入前补取清单、单个 wav 导入、深链下载的上限与中止、内置音效的峰值增益计入增益余量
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
    fx = new AudioEffect({ config, isPlaying: () => true });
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

const downCode = (code: string) => Object.assign(new Error(code), { code });

/** 关态链的节点：只有共用余量 −3 dB */
const OFF_NODES = [
    { id: '_sharedHeadroom', type: 'gain', bypass: false, db: -3 },
];

beforeEach(() => {
    jest.clearAllMocks();
    mockEngine.fxSetChain.mockImplementation(async () => undefined);
    mockEngine.fxGetBuiltins.mockImplementation(
        async () => require('./testFixtures').BUILTIN_LIST_JSON,
    );
});

describe('启动', () => {
    it('读回选择在调用 setup 时同步完成；引擎状态先 pending、探测后 ready', async () => {
        load({
            'audioEffect.effect': { presetId: 'builtin/fx.concert', knobs: {} },
        });
        const done = fx.setup();
        expect(atomStore.get(atoms.availableAtom)).toBe(true);
        expect(atomStore.get(atoms.effectStateAtom).presetId).toBe(
            'builtin/fx.concert',
        );
        expect(atomStore.get(atoms.engineStatusAtom)).toBe('pending');
        // 冷启动：读回选择后、清单与包索引到位前，先推一次关态链
        expect(mockEngine.fxSetChain).toHaveBeenCalledTimes(1);
        expect(
            JSON.parse(mockEngine.fxSetChain.mock.calls[0]![0]).nodes,
        ).toEqual(OFF_NODES);
        await done;
        await fx.whenSynced();
        expect(atomStore.get(atoms.engineStatusAtom)).toBe('ready');
        // 开着音效：随后由完整链接替
        expect(mockEngine.fxSetChain).toHaveBeenCalledTimes(2);
        expect(lastChain().nodes.map(n => n.id)).toEqual([
            expect.stringMatching(/^_headroom\./),
            '_eq0',
            'concert',
            '_limiter',
        ]);
    });

    it('冷启动时原声 + 无：先推的关态链就是最终的链，不重发', async () => {
        await start();
        expect(mockEngine.fxSetChain).toHaveBeenCalledTimes(1);
        expect(lastChain().nodes).toEqual(OFF_NODES);
    });

    it('探测返回不可用码 → unlicensed，之后不再发链（只有探测前冷启动推的关态链）', async () => {
        mockEngine.fxGetBuiltins.mockRejectedValue(downCode('E_FX_UNLICENSED'));
        await start({
            'audioEffect.eq': { gains: [3, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
        });
        expect(atomStore.get(atoms.engineStatusAtom)).toBe('unlicensed');
        expect(mockEngine.fxSetChain).toHaveBeenCalledTimes(1);
        expect(lastChain().nodes).toEqual(OFF_NODES);
    });

    it('探测偶发失败 → ready（不当成不支持）；内置音效的选择保留', async () => {
        mockEngine.fxGetBuiltins.mockRejectedValue(new Error('binder'));
        await start({
            'audioEffect.effect': { presetId: 'builtin/fx.concert', knobs: {} },
        });
        expect(atomStore.get(atoms.engineStatusAtom)).toBe('ready');
        expect(config.store.get('audioEffect.effect')).toMatchObject({
            presetId: 'builtin/fx.concert',
        });
    });

    it('旧均衡器迁移失败：这次不写 audioEffect.eq，下次启动重试成功', async () => {
        const cfg = makeConfig({
            'audioEffect.eqEnabled': true,
            'audioEffect.eqPreset': 'Rock',
        });
        cfg.failing.add('audioEffect.eqGains');
        load({}, cfg);
        await fx.setup();
        await fx.whenSynced();
        expect(cfg.store.has('audioEffect.eq')).toBe(false);
        // 下次启动：读得出来了，照常迁移
        cfg.failing.clear();
        load({}, cfg);
        await fx.setup();
        expect(cfg.store.get('audioEffect.eq')).toMatchObject({
            presetId: 'builtin/rock',
        });
    });

    it('包索引读不回：包内预设的选择不回落', async () => {
        const cfg = makeConfig({
            'audioEffect.effect': { presetId: 'demo/p', knobs: {} },
        });
        cfg.failing.add('audioEffect.packs');
        load({}, cfg);
        await fx.setup();
        expect(cfg.store.get('audioEffect.effect')).toEqual({
            presetId: 'demo/p',
            knobs: {},
        });
    });

    it('增益余量按响度标定：bassBoost 默认 ΔL +1.03 → −3 − 1.03（峰值上限 −2.5 + 4.5 不起作用）', async () => {
        await start();
        fx.selectEffect('builtin/fx.bassBoost');
        await fx.whenSynced();
        expect(lastChain().nodes[0]).toMatchObject({
            id: expect.stringMatching(/^_headroom\./),
            db: -4.03,
        });
    });

    it('峰值上限接线：31 Hz +12 + bassBoost 用清单的 peakGainDb 2.5（漏传 −7.5、误用 maxGainDb −13.5）', async () => {
        await start();
        fx.selectEffect('builtin/fx.bassBoost');
        fx.commitEqBand(0, 12);
        await fx.whenSynced();
        expect(lastChain().nodes[0]).toMatchObject({
            id: expect.stringMatching(/^_headroom\./),
        });
        expect(lastChain().nodes[0]!.db).toBeCloseTo(-10, 1);
    });
});

describe('导入闸', () => {
    const packFile = () =>
        fakes.zipBytes({
            'manifest.json': JSON.stringify({
                format: 1,
                id: 'demo',
                name: 'Demo',
                presets: [
                    {
                        id: 'p',
                        name: 'P',
                        kind: 'effect',
                        nodes: [{ id: 'concert', type: 'builtin' }],
                    },
                ],
            }),
        });

    it('启动时清单没取到：导入前再取一次，取到就照常导入', async () => {
        mockEngine.fxGetBuiltins.mockRejectedValueOnce(new Error('binder'));
        await start();
        fakes.memFs.writeFile('/picked/a.mfeffect', packFile());
        const r = await fx.prepareImport('file:///picked/a.mfeffect');
        expect(mockEngine.fxGetBuiltins).toHaveBeenCalledTimes(2);
        expect(r.ok).toBe(true);
    });

    it('再取仍失败 → failed（不知道引擎认哪些内置音效）', async () => {
        mockEngine.fxGetBuiltins.mockRejectedValue(new Error('binder'));
        await start();
        fakes.memFs.writeFile('/picked/a.mfeffect', packFile());
        expect(await fx.prepareImport('file:///picked/a.mfeffect')).toEqual({
            ok: false,
            error: 'failed',
        });
    });

    it('选择器复制到缓存的文件用完即删', async () => {
        await start();
        fakes.memFs.writeFile('/cache/picked/a.mfeffect', packFile());
        mockPickFile.mockResolvedValue({
            uri: 'file:///cache/picked/a.mfeffect',
            name: 'a.mfeffect',
        });
        const r = await fx.pickAndPrepareImport();
        expect(r?.ok).toBe(true);
        expect(fakes.memFs.files.has('/cache/picked/a.mfeffect')).toBe(false);
    });

    it('单个 wav → 一个卷积预设（干湿旋钮），确认后可选中', async () => {
        await start();
        fakes.memFs.writeFile('/picked/Hall.wav', fakes.wavBytes(0.1));
        const r = await fx.prepareImport('file:///picked/Hall.wav', 'Hall.wav');
        expect(r.ok).toBe(true);
        if (r.ok === false) return;
        expect(r.preview.pack.name).toBe('Hall');
        expect(r.preview.presets).toEqual([
            expect.objectContaining({ kind: 'effect', name: 'Hall' }),
        ]);
        const done = await fx.confirmImport(r.preview.token);
        expect(done.ok).toBe(true);
        if (done.ok === false) return;
        fx.selectEffect(`${done.packId}/impulse`);
        await fx.whenSynced();
        expect(lastChain().nodes.map(n => n.type)).toContain('convolver');
        // 同一个文件再导入：同一个包 id，覆盖
        fakes.memFs.writeFile('/picked/Hall.wav', fakes.wavBytes(0.1));
        const again = await fx.prepareImport('file:///picked/Hall.wav');
        expect(again.ok === true && again.preview.overwrites).toBe(true);
    });

    it('wav 头不合格（3 声道）→ invalid', async () => {
        await start();
        const bad = fakes.wavBytes(0.1);
        bad[22] = 3; // fmt 块的声道数
        fakes.memFs.writeFile('/picked/x.wav', bad);
        expect(await fx.prepareImport('file:///picked/x.wav')).toEqual({
            ok: false,
            error: 'invalid',
        });
    });
});

describe('深链下载有界', () => {
    const URL_A = 'https://example.com/a.mfeffect';
    const MB = 1024 * 1024;

    it('不报长度的超大响应：读过 20 MB 立即中止，不读完', async () => {
        await start();
        fakes.memFs.fetchOptions.chunkBytes = MB;
        fakes.memFs.remote.set(URL_A, {
            status: 200,
            body: new Uint8Array(60 * MB),
            declared: null,
        });
        await fx.importFromLink(URL_A);
        expect(atomStore.get(atoms.pendingImportAtom)).toEqual({
            status: 'failed',
            error: 'tooLarge',
        });
        expect(fakes.memFs.fetchLog.bytesRead).toBeLessThanOrEqual(21 * MB);
    });

    it('声明的长度超限：不读正文', async () => {
        await start();
        fakes.memFs.remote.set(URL_A, {
            status: 200,
            body: new Uint8Array(8),
            declared: 21 * MB,
        });
        await fx.importFromLink(URL_A);
        expect(atomStore.get(atoms.pendingImportAtom)).toMatchObject({
            error: 'tooLarge',
        });
        expect(fakes.memFs.fetchLog.bytesRead).toBe(0);
    });

    it('非 2xx：不读错误正文', async () => {
        await start();
        fakes.memFs.remote.set(URL_A, {
            status: 500,
            body: new Uint8Array(30 * MB),
        });
        await fx.importFromLink(URL_A);
        expect(atomStore.get(atoms.pendingImportAtom)).toMatchObject({
            error: 'network',
        });
        expect(fakes.memFs.fetchLog.errorBodyRead).toBe(false);
    });

    it('下载中关掉提示：中止请求，结果不再出现', async () => {
        await start();
        let release: () => void = () => undefined;
        let started: () => void = () => undefined;
        const reading = new Promise<void>(resolve => (started = resolve));
        fakes.memFs.fetchOptions.beforeChunk = () =>
            new Promise<void>(resolve => {
                release = resolve;
                started();
            });
        fakes.memFs.remote.set(URL_A, {
            status: 200,
            body: new Uint8Array(1024),
        });
        const importing = fx.importFromLink(URL_A);
        await reading;
        await fx.dismissPendingImport();
        release();
        await importing;
        expect(fakes.memFs.fetchLog.aborted).toBeGreaterThan(0);
        expect(atomStore.get(atoms.pendingImportAtom)).toBeNull();
        expect(
            [...fakes.memFs.files.keys()].filter(p =>
                p.startsWith('/cache/fx-import-'),
            ),
        ).toEqual([]);
    });
});
