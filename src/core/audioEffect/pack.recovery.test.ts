/**
 * PackStore 第二轮：最终改名失败的恢复、读取失败 ≠ 空（写操作拒绝从缺包的列表提交）、
 * 索引项里有预设被丢弃即重建、能力恢复后复核、解压时 zip 校验失败整包无效
 */
import { PackImporter } from './pack/importer';
import { PackStore } from './pack/packStore';
import { fakeArchive, fakeFs, memFs, wavBytes, zipBytes } from './testFakes';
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

const demo = () => ({
    'manifest.json': manifest([convPreset('r', 'ir/a.wav')]),
    'ir/a.wav': wavBytes(0.1),
});

describe('覆盖安装最后一步改名失败', () => {
    it('安装照常成功；下次 load 把 .staged 改回正式名', async () => {
        await importer.confirm(await prepare(demo()));
        const token = await prepare({
            ...demo(),
            'ir/a.wav': wavBytes(0.2),
        });
        const realMove = fakeFs.moveFile;
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
        jest.spyOn(fakeFs, 'moveFile').mockImplementation(async (from, to) => {
            if (from.endsWith('.staged')) {
                throw new Error('EIO');
            }
            return realMove(from, to);
        });
        expect((await importer.confirm(token)).ok).toBe(true);
        expect(warn).toHaveBeenCalled();
        expect(memFs.files.has('/data/fx/packs/demo.mfeffect')).toBe(false);
        jest.mocked(fakeFs.moveFile).mockRestore();
        await new PackStore(config).load();
        expect(memFs.files.has('/data/fx/packs/demo.mfeffect')).toBe(true);
        expect(memFs.files.has('/data/fx/packs/demo.mfeffect.staged')).toBe(
            false,
        );
    });
});

describe('读取失败 ≠ 空', () => {
    it('目录读不了：列表不完整；安装 / 删除拒绝，绝不从空列表提交索引', async () => {
        await importer.confirm(await prepare(demo()));
        const token = await prepare({
            'manifest.json': manifest([convPreset('q', 'ir/b.wav')], 'other'),
            'ir/b.wav': wavBytes(0.3),
        });
        config.store.delete('audioEffect.packs');
        const readDir = jest
            .spyOn(fakeFs, 'readDir')
            .mockRejectedValue(new Error('EIO'));
        expect(await store.load()).toEqual([]);
        expect(store.complete).toBe(false);
        expect(await importer.confirm(token)).toEqual({
            ok: false,
            error: 'failed',
        });
        await expect(store.remove('demo')).rejects.toThrow();
        expect(config.store.has('audioEffect.packs')).toBe(false);
        // 恢复后：写操作前补读一次，基线完整了再提交
        readDir.mockRestore();
        await store.remove('nothing');
        expect(store.complete).toBe(true);
        expect(store.packs.map(p => p.id)).toEqual(['demo']);
    });

    it('读索引本身出错：从原文件重建，但不当完整', async () => {
        await importer.confirm(await prepare(demo()));
        const failing = {
            ...config,
            getStored: () => {
                throw new Error('mmkv');
            },
        } as IConfig;
        const reloaded = new PackStore(failing);
        expect((await reloaded.load()).map(p => p.id)).toEqual(['demo']);
        expect(reloaded.complete).toBe(false);
    });

    it('索引项里有预设被丢弃（[合法, null]）→ 整体从原文件重建', async () => {
        await importer.confirm(await prepare(demo()));
        const [pack] = config.store.get('audioEffect.packs') as {
            presets: unknown[];
        }[];
        config.store.set('audioEffect.packs', [
            { ...pack, presets: [...pack!.presets, null] },
        ]);
        const reloaded = new PackStore(config);
        const packs = await reloaded.load();
        expect(packs[0]!.presets).toHaveLength(1);
        expect(reloaded.complete).toBe(true);
        expect(
            (
                config.store.get('audioEffect.packs') as {
                    presets: unknown[];
                }[]
            )[0]!.presets,
        ).toHaveLength(1);
    });
});

describe('能力未知时重建的列表', () => {
    it('不写缓存；能力取到后 revalidate 丢掉引擎不认识的内置音效', async () => {
        await importer.confirm(
            await prepare({
                'manifest.json': manifest([
                    {
                        id: 'future',
                        name: 'future',
                        kind: 'effect',
                        nodes: [{ id: 'hall', type: 'builtin' }],
                    },
                    convPreset('r', 'ir/a.wav'),
                ]),
                'ir/a.wav': wavBytes(0.1),
            }),
        );
        config.store.delete('audioEffect.packs');
        const reloaded = new PackStore(config);
        const packs = await reloaded.load(async () => undefined);
        expect(packs[0]!.presets.map(p => p.id)).toEqual(['future', 'r']);
        expect(config.store.has('audioEffect.packs')).toBe(false);
        expect(await reloaded.revalidate(SUPPORT)).toBe(true);
        expect(reloaded.packs[0]!.presets.map(p => p.id)).toEqual(['r']);
        expect(config.store.get('audioEffect.packs')).toHaveLength(1);
        // 已经核对过的列表不再重建
        expect(await reloaded.revalidate(SUPPORT)).toBe(false);
    });
});

describe('第三轮', () => {
    it('IR 存在性查询出错：不当缺失（预设保留），本次不完整', async () => {
        await importer.confirm(await prepare(demo()));
        const realExists = fakeFs.exists;
        jest.spyOn(fakeFs, 'exists').mockImplementation(async path => {
            if (path.startsWith('/data/fx/ir/')) {
                throw new Error('EIO');
            }
            return realExists(path);
        });
        const reloaded = new PackStore(config);
        const packs = await reloaded.load();
        expect(packs[0]!.presets).toHaveLength(1);
        expect(reloaded.complete).toBe(false);
    });

    it('.staged 改不回正式名：本次不完整、不写缓存', async () => {
        await importer.confirm(await prepare(demo()));
        const bytes = memFs.readFile('/data/fx/packs/demo.mfeffect');
        memFs.files.delete('/data/fx/packs/demo.mfeffect');
        memFs.writeFile('/data/fx/packs/demo.mfeffect.staged', bytes);
        config.store.delete('audioEffect.packs');
        jest.spyOn(fakeFs, 'moveFile').mockRejectedValue(new Error('EIO'));
        const reloaded = new PackStore(config);
        await reloaded.load();
        expect(reloaded.complete).toBe(false);
        expect(config.store.has('audioEffect.packs')).toBe(false);
    });

    it('删包时连同 <id>.mfeffect.staged 一起删', async () => {
        await importer.confirm(await prepare(demo()));
        memFs.writeFile(
            '/data/fx/packs/demo.mfeffect.staged',
            new Uint8Array([1]),
        );
        await store.remove('demo');
        expect(memFs.files.has('/data/fx/packs/demo.mfeffect.staged')).toBe(
            false,
        );
        expect(await new PackStore(config).load()).toEqual([]);
    });
});

describe('解压时 zip 校验失败', () => {
    it('E_ARCHIVE_INVALID（CRC / 大小不符）→ 整包 invalid', async () => {
        memFs.writeFile(
            '/picked/p.mfeffect',
            zipBytes({
                'manifest.json': manifest([
                    convPreset('r', 'ir/a.wav'),
                    {
                        id: 'g',
                        name: 'g',
                        kind: 'eq',
                        nodes: [{ id: 'g', type: 'gain' }],
                    },
                ]),
                'ir/a.wav': wavBytes(0.1),
            }),
        );
        jest.spyOn(fakeArchive, 'extractEntry').mockRejectedValue(
            Object.assign(new Error('crc'), { code: 'E_ARCHIVE_INVALID' }),
        );
        expect(
            await importer.prepare(
                'file:///picked/p.mfeffect',
                undefined,
                SUPPORT,
            ),
        ).toEqual({ ok: false, error: 'invalid' });
    });
});
