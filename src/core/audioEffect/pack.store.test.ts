/**
 * PackStore 的落盘事务与索引健壮性：覆盖安装中途失败保留旧版本、IR 落盘核对大小、
 * 坏索引整体重建、目录读不了不写缓存、重建时按引擎能力核对、坏 wav 计入解压总量
 */
import { PackImporter } from './pack/importer';
import { PackStore } from './pack/packStore';
import { fakeFs, memFs, wavBytes, zipBytes } from './testFakes';
import { builtinSupport } from './testFixtures';

import type { ConfigKey, ConfigSchema, IConfig } from '@/core/config';

jest.mock('@dr.pogodin/react-native-fs', () => require('./testFakes').fakeFs);
jest.mock('@/infra/archive', () => require('./testFakes').fakeArchive);
jest.mock('@/infra/paths', () => ({ basePath: '/data' }));
jest.mock('@/infra/fileSystem', () => ({ readUtf8File: jest.fn() }));

const SUPPORT = builtinSupport({ concert: ['space'] });

interface TestConfig extends IConfig {
    store: Map<string, unknown>;
    /** 下一次写 packs 索引时抛错 */
    failNextPacksWrite: boolean;
}

function makeConfig(initial: Record<string, unknown> = {}): TestConfig {
    const store = new Map<string, unknown>(Object.entries(initial));
    const config: TestConfig = {
        store,
        failNextPacksWrite: false,
        get: <K extends ConfigKey>(key: K) =>
            store.get(key) as ConfigSchema[K] | undefined,
        getStored: <K extends ConfigKey>(key: K) =>
            store.get(key) as ConfigSchema[K] | undefined,
        set: <K extends ConfigKey>(key: K, value?: ConfigSchema[K]) => {
            if (key === 'audioEffect.packs' && config.failNextPacksWrite) {
                config.failNextPacksWrite = false;
                throw new Error('disk full');
            }
            if (value === undefined) store.delete(key);
            else store.set(key, value);
        },
        isValid: <K extends ConfigKey>(
            _k: K,
            _v: unknown,
        ): _v is ConfigSchema[K] => true,
        subscribe: () => () => undefined,
    };
    return config;
}

const convPreset = (id: string, ir: string) => ({
    id,
    name: id,
    kind: 'effect',
    nodes: [{ id: 'c', type: 'convolver', ir }],
});

function manifest(presets: unknown[], id = 'demo'): string {
    return JSON.stringify({ format: 1, id, name: 'Demo', presets });
}

const irFiles = () =>
    [...memFs.files.keys()].filter(p => p.startsWith('/data/fx/ir/')).sort();

let config: TestConfig;
let store: PackStore;
let importer: PackImporter;

async function prepare(entries: Record<string, string | Uint8Array>) {
    memFs.writeFile('/picked/p.mfeffect', zipBytes(entries));
    const r = await importer.prepare(
        'file:///picked/p.mfeffect',
        undefined,
        SUPPORT,
    );
    if (r.ok === false) throw new Error(r.error);
    return r.preview.token;
}

beforeEach(async () => {
    memFs.reset();
    config = makeConfig();
    store = new PackStore(config);
    await store.load();
    importer = new PackImporter(store);
});

afterEach(() => {
    jest.restoreAllMocks();
});

describe('覆盖安装是事务', () => {
    const v1 = {
        'manifest.json': manifest([convPreset('r', 'ir/a.wav')]),
        'ir/a.wav': wavBytes(0.1),
    };
    const v2 = {
        'manifest.json': manifest([convPreset('r', 'ir/a.wav')]),
        'ir/a.wav': wavBytes(0.2),
    };

    async function installV1() {
        await importer.confirm(await prepare(v1));
        return {
            index: config.store.get('audioEffect.packs'),
            packFile: memFs.readFile('/data/fx/packs/demo.mfeffect'),
            irs: irFiles(),
        };
    }

    it('提交索引失败：旧版本的索引、原文件、IR 原样保留，新 IR 清掉', async () => {
        const before = await installV1();
        const token = await prepare(v2);
        config.failNextPacksWrite = true;
        expect(await importer.confirm(token)).toEqual({
            ok: false,
            error: 'failed',
        });
        expect(config.store.get('audioEffect.packs')).toEqual(before.index);
        expect(store.packs).toEqual(before.index);
        expect(memFs.readFile('/data/fx/packs/demo.mfeffect')).toEqual(
            before.packFile,
        );
        expect(irFiles()).toEqual(before.irs);
        expect([...memFs.files.keys()].some(p => p.endsWith('.staged'))).toBe(
            false,
        );
        // 旧版本的 IR 还在，下次启动读回照样可用
        const reloaded = new PackStore(config);
        expect(await reloaded.load()).toEqual(before.index);
    });

    it('原文件放不进暂存位（移动失败）：旧版本原样保留', async () => {
        const before = await installV1();
        const token = await prepare(v2);
        const realMove = fakeFs.moveFile;
        jest.spyOn(fakeFs, 'moveFile').mockImplementation(async (from, to) => {
            if (to.endsWith('.staged')) {
                throw new Error('EXDEV');
            }
            return realMove(from, to);
        });
        expect((await importer.confirm(token)).ok).toBe(false);
        expect(config.store.get('audioEffect.packs')).toEqual(before.index);
        expect(memFs.readFile('/data/fx/packs/demo.mfeffect')).toEqual(
            before.packFile,
        );
        expect(irFiles()).toEqual(before.irs);
    });

    it('成功覆盖：原文件换成新版本，旧版本独占的 IR 删掉', async () => {
        const before = await installV1();
        await importer.confirm(await prepare(v2));
        expect(memFs.readFile('/data/fx/packs/demo.mfeffect')).not.toEqual(
            before.packFile,
        );
        expect(irFiles()).toHaveLength(1);
        expect(irFiles()).not.toEqual(before.irs);
    });
});

describe('IR 落盘', () => {
    it('移动后大小不符（跨文件系统复制被截断）：不留目标文件、安装失败', async () => {
        const token = await prepare({
            'manifest.json': manifest([convPreset('r', 'ir/a.wav')]),
            'ir/a.wav': wavBytes(0.1),
        });
        const realMove = fakeFs.moveFile;
        jest.spyOn(fakeFs, 'moveFile').mockImplementation(async (from, to) => {
            await realMove(from, to);
            if (to.endsWith('.partial')) {
                const data = memFs.readFile(to);
                memFs.writeFile(to, data.subarray(0, data.length - 1));
            }
        });
        expect((await importer.confirm(token)).ok).toBe(false);
        expect(irFiles()).toEqual([]);
        expect(config.store.get('audioEffect.packs')).toEqual([]);
    });
});

describe('索引读回', () => {
    async function installDemo() {
        await importer.confirm(
            await prepare({
                'manifest.json': manifest([convPreset('r', 'ir/a.wav')]),
                'ir/a.wav': wavBytes(0.1),
            }),
        );
    }

    it('索引里有一项坏了（如 [null]）：整体从原文件重建，包不丢', async () => {
        await installDemo();
        const good = config.store.get('audioEffect.packs') as unknown[];
        config.store.set('audioEffect.packs', [null, ...good]);
        const reloaded = new PackStore(config);
        const packs = await reloaded.load();
        expect(packs.map(p => p.id)).toEqual(['demo']);
        expect(config.store.get('audioEffect.packs')).toHaveLength(1);
    });

    it('目录读不了：本次为空，但不把空索引写进缓存', async () => {
        await installDemo();
        config.store.delete('audioEffect.packs');
        jest.spyOn(fakeFs, 'readDir').mockRejectedValue(new Error('EIO'));
        const reloaded = new PackStore(config);
        expect(await reloaded.load()).toEqual([]);
        expect(config.store.has('audioEffect.packs')).toBe(false);
    });

    it('重建时按引擎能力核对：引用引擎不认识的内置音效的预设丢掉；能力未知时不核对', async () => {
        const withBuiltin = (id: string, builtin: string) => ({
            id,
            name: id,
            kind: 'effect',
            nodes: [{ id: builtin, type: 'builtin' }],
        });
        await importer.confirm(
            await prepare({
                'manifest.json': manifest([
                    withBuiltin('known', 'concert'),
                    convPreset('r', 'ir/a.wav'),
                ]),
                'ir/a.wav': wavBytes(0.1),
            }),
        );
        config.store.delete('audioEffect.packs');
        const strict = new PackStore(config);
        const packs = await strict.load(async () =>
            builtinSupport({ hall: ['space'] }),
        );
        expect(packs[0]!.presets.map(p => p.id)).toEqual(['r']);
        config.store.delete('audioEffect.packs');
        const lenient = new PackStore(config);
        const all = await lenient.load(async () => undefined);
        expect(all[0]!.presets.map(p => p.id)).toEqual(['known', 'r']);
    });
});

describe('解压总量', () => {
    it('不合格的 wav 也计入 50 MB 总量', async () => {
        // 6 个 9 MB 的坏 wav（不是 RIFF）：一个都不保留，但合计超限 → tooLarge
        const junk = new Uint8Array(9 * 1024 * 1024).fill(7);
        const entries: Record<string, string | Uint8Array> = {};
        const presets = [];
        for (let i = 0; i < 6; i += 1) {
            entries[`ir/${i}.wav`] = junk;
            presets.push(convPreset(`p${i}`, `ir/${i}.wav`));
        }
        entries['manifest.json'] = manifest(presets);
        memFs.writeFile('/picked/big.bin', zipBytes(entries));
        const { analyzePack } =
            require('./pack/analyze') as typeof import('./pack/analyze');
        expect(
            await analyzePack('/picked/big.bin', '/cache/work', SUPPORT),
        ).toEqual({ ok: false, error: 'tooLarge' });
    });

    it('不合格的 wav 解出来后当场删掉', async () => {
        memFs.writeFile(
            '/picked/mixed.bin',
            zipBytes({
                'manifest.json': manifest([
                    convPreset('good', 'ir/good.wav'),
                    convPreset('bad', 'ir/bad.wav'),
                ]),
                'ir/good.wav': wavBytes(0.1),
                'ir/bad.wav': new Uint8Array(64).fill(1),
            }),
        );
        const { analyzePack } =
            require('./pack/analyze') as typeof import('./pack/analyze');
        const r = await analyzePack(
            '/picked/mixed.bin',
            '/cache/work',
            SUPPORT,
        );
        expect(r.ok === true && r.pack.irs.size).toBe(1);
        const left = [...memFs.files.keys()].filter(p =>
            p.startsWith('/cache/work/'),
        );
        expect(left).toHaveLength(1);
    });
});
