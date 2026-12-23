/**
 * AudioEffect 编排：持久化选择 → 整链；拖动走参数差；内置音效；引擎不可用；外部改键；深链导入
 * 原生引擎、文件系统、归档都是替身；每个用例重新加载模块，atom 状态互不影响
 */
import { isEffectActive } from './spec/compose';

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
jest.mock('@/infra/device', () => ({ os: mockOs.value }));
jest.mock('@/native/audioEngine', () => ({ audioEngine: mockEngine }));

const mockOs = { value: 'android' };
const mockEngine = {
    fxSetChain: jest.fn(async (_json: string) => undefined),
    fxSetParam: jest.fn(),
    fxGetStats: jest.fn(async () => ({ active: true })),
    fxGetBuiltins: jest.fn(async () => ''),
};

type Fixtures = typeof import('./testFixtures');
type Fakes = typeof import('./testFakes');
type Store = typeof import('./store');
type AtomStore = typeof import('@/utils/atomStore');

interface FakeConfig extends IConfig {
    store: Map<string, unknown>;
    /** 模拟外部写（备份恢复）：写入并通知订阅者 */
    external(key: ConfigKey, value: unknown): void;
}

function makeConfig(initial: Record<string, unknown> = {}): FakeConfig {
    const store = new Map<string, unknown>(Object.entries(initial));
    const subs: { keys: readonly ConfigKey[]; cb: () => void }[] = [];
    const notify = (key: ConfigKey) =>
        subs.filter(s => s.keys.includes(key)).forEach(s => s.cb());
    return {
        store,
        get: <K extends ConfigKey>(key: K) =>
            store.get(key) as ConfigSchema[K] | undefined,
        getStored: <K extends ConfigKey>(key: K) =>
            store.get(key) as ConfigSchema[K] | undefined,
        set: <K extends ConfigKey>(key: K, value?: ConfigSchema[K]) => {
            if (value === undefined) store.delete(key);
            else store.set(key, value);
            notify(key);
        },
        isValid: <K extends ConfigKey>(
            _k: K,
            _v: unknown,
        ): _v is ConfigSchema[K] => true,
        subscribe: (keys, cb) => {
            const sub = { keys, cb };
            subs.push(sub);
            return () => subs.splice(subs.indexOf(sub), 1);
        },
        external(key, value) {
            store.set(key, value);
            notify(key);
        },
    };
}

let fx: AudioEffectClass;
let config: FakeConfig;
let fixtures: Fixtures;
let fakes: Fakes;
let atoms: Store;
let atomStore: AtomStore['atomStore'];
let playing: boolean;

async function start(initial: Record<string, unknown> = {}) {
    jest.resetModules();
    playing = true;
    fixtures = require('./testFixtures');
    fakes = require('./testFakes');
    atoms = require('./store');
    atomStore = (require('@/utils/atomStore') as AtomStore).atomStore;
    const { AudioEffect } = require('./index') as typeof import('./index');
    config = makeConfig(initial);
    fx = new AudioEffect({ config, isPlaying: () => playing });
    await fx.setup();
    await fx.whenSynced();
}

/** 最后一次发给原生的整链 */
function lastChain(): { nodes: { id: string; type: string }[] } {
    const calls = mockEngine.fxSetChain.mock.calls;
    return JSON.parse(calls[calls.length - 1]![0]);
}

beforeEach(() => {
    mockOs.value = 'android';
    jest.clearAllMocks();
    mockEngine.fxSetChain.mockImplementation(async () => undefined);
    mockEngine.fxGetBuiltins.mockImplementation(
        async () => require('./testFixtures').BUILTIN_LIST_JSON,
    );
});

describe('setup', () => {
    it('迁移旧均衡器、读回选择、发首条链；内置音效进目录', async () => {
        await start({
            'audioEffect.eqEnabled': true,
            'audioEffect.eqPreset': 'Rock',
        });
        expect(atomStore.get(atoms.availableAtom)).toBe(true);
        expect(config.store.get('audioEffect.eq')).toMatchObject({
            presetId: 'builtin/rock',
        });
        expect(lastChain().nodes.map(n => n.id)).toEqual([
            expect.stringMatching(/^_headroom\./),
            '_eq0',
            '_limiter',
        ]);
        const effects = atomStore.get(atoms.catalogAtom).effectPresets;
        expect(effects.map(p => p.id)).toEqual([
            'builtin/fx.bassBoost',
            'builtin/fx.concert',
            'builtin/fx.surround',
        ]);
        expect(effects[1]).toMatchObject({ builtin: true, name: 'concert' });
    });

    it('平直 + 无：发关态链（只有共用余量 −3 dB），不算生效', async () => {
        await start();
        expect(lastChain().nodes).toEqual([
            { id: '_sharedHeadroom', type: 'gain', bypass: false, db: -3 },
        ]);
        expect(isEffectActive(atomStore.get(atoms.chainAtom))).toBe(false);
    });

    it('非 Android：不可用、不碰原生', async () => {
        mockOs.value = 'ios';
        await start();
        expect(atomStore.get(atoms.availableAtom)).toBe(false);
        expect(mockEngine.fxSetChain).not.toHaveBeenCalled();
        expect(await fx.prepareImport('file:///x')).toEqual({
            ok: false,
            error: 'unsupported',
        });
    });
});

describe('选择与拖动', () => {
    it('选内置音效：链里是 builtin 节点、落库', async () => {
        await start();
        fx.selectEffect('builtin/fx.concert');
        await fx.whenSynced();
        expect(lastChain().nodes[2]).toEqual({
            id: 'concert',
            type: 'builtin',
            bypass: false,
            knobs: { space: 0.5 },
        });
        expect(config.store.get('audioEffect.effect')).toEqual({
            presetId: 'builtin/fx.concert',
            knobs: {},
        });
    });

    it('拖旋钮：只发 fxSetParam（引擎寻址 = 内置 id + 旋钮名）；松手落库、不重发整链', async () => {
        await start();
        fx.selectEffect('builtin/fx.concert');
        await fx.whenSynced();
        const chains = mockEngine.fxSetChain.mock.calls.length;
        fx.previewKnob('space', 0.8);
        expect(mockEngine.fxSetParam).toHaveBeenCalledWith(
            'concert',
            'space',
            0.8,
        );
        expect(config.store.get('audioEffect.effect')).toEqual({
            presetId: 'builtin/fx.concert',
            knobs: {},
        });
        fx.commitKnob('space', 0.8);
        await fx.whenSynced();
        expect(mockEngine.fxSetChain.mock.calls.length).toBe(chains);
        expect(config.store.get('audioEffect.effect')).toEqual({
            presetId: 'builtin/fx.concert',
            knobs: { 'builtin/fx.concert': { space: 0.8 } },
        });
        const view = require('./catalog').currentEffectOf(
            atomStore.get(atoms.catalogAtom),
            atomStore.get(atoms.effectStateAtom),
        );
        expect(view.knobs[0]).toMatchObject({
            id: 'space',
            label: 'space',
            builtinLabel: true,
            value: 0.8,
            range: { min: 0, max: 1, step: 0.01 },
        });
    });

    it('没在播放时拖旋钮：发整链、不发参数；松手不重发', async () => {
        await start();
        fx.selectEffect('builtin/fx.concert');
        await fx.whenSynced();
        playing = false;
        fx.previewKnob('space', 0.8);
        await fx.whenSynced();
        expect(mockEngine.fxSetParam).not.toHaveBeenCalled();
        expect(lastChain().nodes[2]).toMatchObject({ knobs: { space: 0.8 } });
        const chains = mockEngine.fxSetChain.mock.calls.length;
        fx.commitKnob('space', 0.8);
        await fx.whenSynced();
        expect(mockEngine.fxSetChain.mock.calls.length).toBe(chains);
    });

    it('整链在途时拖动：不直发参数，建好后补发带最新值的整链', async () => {
        await start();
        let release: () => void = () => undefined;
        mockEngine.fxSetChain.mockImplementationOnce(
            () => new Promise<undefined>(r => (release = () => r(undefined))),
        );
        fx.selectEffect('builtin/fx.concert');
        fx.previewKnob('space', 0.9);
        expect(mockEngine.fxSetParam).not.toHaveBeenCalled();
        release();
        await fx.whenSynced();
        expect(lastChain().nodes[2]).toMatchObject({ knobs: { space: 0.9 } });
    });

    it('拖均衡段：发段增益与增益余量；越界夹到 ±12', async () => {
        // 起点不能是平直：平直 + 无是关态链，第一下拖动结构会变、走整链
        await start({
            'audioEffect.eq': { gains: [-1, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
        });
        fx.previewEqBand(2, 30);
        const sent = mockEngine.fxSetParam.mock.calls.map(c => [c[0], c[1]]);
        expect(sent).toContainEqual(['_eq0', 'bands.2.gain']);
        expect(sent).toContainEqual([
            expect.stringMatching(/^_headroom\./),
            'db',
        ]);
        expect(atomStore.get(atoms.eqStateAtom).gains[2]).toBe(12);
        fx.commitEqBand(2, 30);
        expect(
            (config.store.get('audioEffect.eq') as { gains: number[] })
                .gains[2],
        ).toBe(12);
    });

    it('预设 → 自定义：快照恢复', async () => {
        await start();
        fx.commitEqBand(0, 3);
        fx.selectEqPreset('builtin/rock');
        expect(atomStore.get(atoms.eqStateAtom).presetId).toBe('builtin/rock');
        fx.selectEqCustom();
        expect(atomStore.get(atoms.eqStateAtom).gains[0]).toBe(3);
        expect(atomStore.get(atoms.eqStateAtom).presetId).toBeUndefined();
    });

    it('选不存在 / kind 不对的预设：忽略', async () => {
        await start();
        fx.selectEffect('builtin/pop');
        fx.selectEffect('nope/x');
        fx.selectEqPreset('builtin/fx.concert');
        expect(atomStore.get(atoms.effectStateAtom).presetId).toBeUndefined();
        expect(atomStore.get(atoms.eqStateAtom).presetId).toBeUndefined();
    });
});

describe('读回与外部改键', () => {
    it('选中的包内预设已不存在 → 回落「无」并落库', async () => {
        await start({
            'audioEffect.effect': { presetId: 'gone/x', knobs: {} },
        });
        expect(config.store.get('audioEffect.effect')).toEqual({ knobs: {} });
    });

    it('内置音效清单没取到：内置音效的选择保留（不是用户的选择失效了）', async () => {
        mockEngine.fxGetBuiltins.mockRejectedValue(
            Object.assign(new Error('x'), { code: 'E_FX_BUILTINS' }),
        );
        await start({
            'audioEffect.effect': { presetId: 'builtin/fx.concert', knobs: {} },
        });
        expect(atomStore.get(atoms.effectStateAtom).presetId).toBe(
            'builtin/fx.concert',
        );
        expect(atomStore.get(atoms.engineStatusAtom)).toBe('ready');
    });

    it('外部写选择键（备份恢复）：重新读回并同步原生；读回不可信', async () => {
        await start();
        config.external('audioEffect.effect', {
            presetId: 'builtin/fx.concert',
            knobs: {},
        });
        config.external('audioEffect.eq', { gains: [99, 'x'] });
        await fx.whenSynced();
        expect(atomStore.get(atoms.effectStateAtom).presetId).toBe(
            'builtin/fx.concert',
        );
        expect(atomStore.get(atoms.eqStateAtom).gains).toEqual(
            Array(10).fill(0),
        );
        expect(lastChain().nodes.length).toBe(4);
    });
});

describe('引擎不可用', () => {
    const unlicensed = () =>
        mockEngine.fxSetChain.mockRejectedValue(
            Object.assign(new Error('x'), { code: 'E_FX_UNLICENSED' }),
        );

    it('E_FX_UNLICENSED：进入 unlicensed，之后不再发链；选择照常落库', async () => {
        unlicensed();
        await start();
        expect(atomStore.get(atoms.engineStatusAtom)).toBe('unlicensed');
        const calls = mockEngine.fxSetChain.mock.calls.length;
        fx.selectEffect('builtin/fx.concert');
        fx.previewKnob('space', 0.3);
        await fx.whenSynced();
        expect(mockEngine.fxSetChain.mock.calls.length).toBe(calls);
        expect(mockEngine.fxSetParam).not.toHaveBeenCalled();
        expect(config.store.get('audioEffect.effect')).toMatchObject({
            presetId: 'builtin/fx.concert',
        });
        expect(await fx.getStats()).toBeUndefined();
    });

    it('导入直接拒绝；深链只提示、不下载', async () => {
        unlicensed();
        await start();
        const url = 'https://example.com/a.mfeffect';
        fakes.memFs.remote.set(url, { status: 200, body: new Uint8Array(8) });
        expect(await fx.prepareImport('file:///x')).toEqual({
            ok: false,
            error: 'engineUnavailable',
        });
        // 先判引擎、再弹选择器：不支持就不让用户白选一趟
        const picker = require('@/infra/documentPicker').pickFile as jest.Mock;
        expect(await fx.pickAndPrepareImport()).toEqual({
            ok: false,
            error: 'engineUnavailable',
        });
        expect(picker).not.toHaveBeenCalled();
        await fx.importFromLink(url);
        expect(atomStore.get(atoms.pendingImportAtom)).toEqual({
            status: 'failed',
            error: 'engineUnavailable',
        });
        expect(fakes.memFs.fetchLog.bytesRead).toBe(0);
    });

    it('缺原生库（E_FX_UNAVAILABLE）→ missing', async () => {
        mockEngine.fxSetChain.mockRejectedValue(
            Object.assign(new Error('x'), { code: 'E_FX_UNAVAILABLE' }),
        );
        await start();
        expect(atomStore.get(atoms.engineStatusAtom)).toBe('missing');
    });

    it('普通的建链失败（E_FX_CHAIN）不算不可用', async () => {
        mockEngine.fxSetChain.mockRejectedValue(
            Object.assign(new Error('x'), { code: 'E_FX_CHAIN' }),
        );
        await start();
        expect(atomStore.get(atoms.engineStatusAtom)).toBe('ready');
    });
});

describe('深链导入', () => {
    const URL_A = 'https://example.com/packs/demo.mfeffect';
    const pack = (id: string) =>
        fakes.zipBytes({
            'manifest.json': JSON.stringify({
                format: 1,
                id,
                name: id,
                presets: [fixtures.PACK_WITH_BUILTIN].map(p => ({
                    ...p,
                    id: 'p',
                })),
            }),
        });

    it('下载 → 预览 → 确认：包进目录，可选中', async () => {
        await start();
        fakes.memFs.remote.set(URL_A, { status: 200, body: pack('demo') });
        await fx.importFromLink(URL_A);
        const pending = atomStore.get(atoms.pendingImportAtom);
        expect(pending?.status).toBe('ready');
        if (pending?.status !== 'ready') return;
        expect(await fx.confirmImport(pending.preview.token)).toEqual({
            ok: true,
            packId: 'demo',
        });
        expect(atomStore.get(atoms.pendingImportAtom)).toBeNull();
        fx.selectEffect('demo/p');
        await fx.whenSynced();
        expect(lastChain().nodes.map(n => n.id)).toEqual([
            expect.stringMatching(/^_headroom\./),
            '_eq0',
            '_fx0',
            'concert',
            '_limiter',
        ]);
        await fx.deletePack('demo');
        expect(atomStore.get(atoms.effectStateAtom).presetId).toBeUndefined();
    });

    it('下载失败 / 非 2xx → network；地址不是 http(s) → invalid', async () => {
        await start();
        await fx.importFromLink(URL_A);
        expect(atomStore.get(atoms.pendingImportAtom)).toEqual({
            status: 'failed',
            error: 'network',
        });
        fakes.memFs.remote.set(URL_A, { status: 404, body: pack('demo') });
        await fx.importFromLink(URL_A);
        expect(atomStore.get(atoms.pendingImportAtom)).toMatchObject({
            error: 'network',
        });
        await fx.importFromLink('ftp://x/y');
        expect(atomStore.get(atoms.pendingImportAtom)).toMatchObject({
            error: 'invalid',
        });
    });

    it('后来的链接顶替先来的；dismiss 清掉并删临时目录', async () => {
        await start();
        fakes.memFs.remote.set(URL_A, { status: 200, body: pack('a') });
        fakes.memFs.remote.set(`${URL_A}?2`, { status: 200, body: pack('b') });
        await Promise.all([
            fx.importFromLink(URL_A),
            fx.importFromLink(`${URL_A}?2`),
        ]);
        const pending = atomStore.get(atoms.pendingImportAtom);
        expect(pending?.status === 'ready' && pending.preview.pack.id).toBe(
            'b',
        );
        await fx.dismissPendingImport();
        expect(atomStore.get(atoms.pendingImportAtom)).toBeNull();
        expect(
            [...fakes.memFs.dirs].filter(d => d.startsWith('/cache/fx-import')),
        ).toEqual([]);
    });
});

describe('导出', () => {
    it('导出内置音效：包里是 builtin 节点，旋钮默认值 = 当前值；能再导回来', async () => {
        await start();
        fx.selectEffect('builtin/fx.concert');
        fx.commitKnob('space', 0.7);
        const path = await fx.exportPreset('builtin/fx.concert', 'My hall');
        expect(path).toBe('/cache/fx-export/My hall.mfeffect');
        const r = await fx.prepareImport(`file://${encodeURI(path)}`);
        expect(r.ok).toBe(true);
        if (r.ok === false) return;
        await fx.confirmImport(r.preview.token);
        const id = `${r.preview.pack.id}/preset`;
        fx.selectEffect(id);
        await fx.whenSynced();
        expect(lastChain().nodes[2]).toMatchObject({
            id: 'concert',
            knobs: { space: 0.7 },
        });
    });
});
