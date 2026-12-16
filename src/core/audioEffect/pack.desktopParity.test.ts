/**
 * 与桌面端行为一致的两处：包 id 不分大小写（同名不同大小写 = 同一个包，覆盖）；
 * 超过 256 KB 的 .txt 提示「太大」，其他不认识的大文件仍提示「无法识别」
 */
import { PackImporter } from './pack/importer';
import { PackStore } from './pack/packStore';
import { readInstalledPacks } from './persisted';
import { memFs, zipBytes } from './testFakes';
import { builtinSupport } from './testFixtures';

import type { EngineSupport } from './spec/types';
import type { ConfigKey, ConfigSchema, IConfig } from '@/core/config';

jest.mock('@dr.pogodin/react-native-fs', () => require('./testFakes').fakeFs);
jest.mock('@/infra/archive', () => require('./testFakes').fakeArchive);
jest.mock('@/infra/paths', () => ({ basePath: '/data' }));
jest.mock('@/infra/fileSystem', () => ({
    readUtf8File: async (path: string) =>
        Buffer.from(require('./testFakes').memFs.readFile(path)).toString(
            'utf8',
        ),
}));

const SUPPORT: EngineSupport = builtinSupport({});

function makeConfig(): IConfig {
    const store = new Map<string, unknown>();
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

function packSource(id: string, name: string): string {
    const path = `/picked/${name}`;
    memFs.writeFile(
        path,
        zipBytes({
            'manifest.json': JSON.stringify({
                format: 1,
                id,
                name: id,
                presets: [
                    {
                        id: 'p',
                        name: 'p',
                        kind: 'eq',
                        nodes: [{ id: 'g', type: 'gain', db: -3 }],
                    },
                ],
            }),
        }),
    );
    return `file://${path}`;
}

/** 超过 256 KB 的纯文本 */
function bigText(name: string): string {
    const path = `/picked/${name}`;
    memFs.writeFile(path, 'x'.repeat(256 * 1024 + 1));
    return `file://${path}`;
}

let store: PackStore;
let importer: PackImporter;

beforeEach(async () => {
    memFs.reset();
    store = new PackStore(makeConfig());
    await store.load();
    importer = new PackImporter(store);
});

async function install(uri: string) {
    const r = await importer.prepare(uri, undefined, SUPPORT);
    if (r.ok === false) throw new Error(r.error);
    await importer.confirm(r.preview.token);
    return r.preview;
}

describe('包 id 不分大小写', () => {
    it('MyPack 之后导入 mypack：预览标出覆盖，装完只剩一个包、一个原文件', async () => {
        await install(packSource('MyPack', 'a.mfeffect'));
        expect(memFs.files.has('/data/fx/packs/mypack.mfeffect')).toBe(true);
        const preview = await install(packSource('mypack', 'b.mfeffect'));
        expect(preview.overwrites).toBe(true);
        expect(store.packs.map(p => p.id)).toEqual(['mypack']);
        const packFiles = [...memFs.files.keys()].filter(p =>
            p.startsWith('/data/fx/packs/'),
        );
        expect(packFiles).toEqual(['/data/fx/packs/mypack.mfeffect']);
    });

    it('删包不分大小写，原文件一起删', async () => {
        await install(packSource('MyPack', 'a.mfeffect'));
        await store.remove('MYPACK');
        expect(store.packs).toEqual([]);
        expect(memFs.files.has('/data/fx/packs/mypack.mfeffect')).toBe(false);
    });

    it('索引丢了从原文件重建：大小写不同的 id 认得回来', async () => {
        await install(packSource('MyPack', 'a.mfeffect'));
        const rebuilt = new PackStore(makeConfig());
        const packs = await rebuilt.load();
        expect(packs.map(p => p.id)).toEqual(['MyPack']);
    });
});

describe('索引里有大小写不同的重复项', () => {
    it('整份当不可用，交给原文件重建（与桌面一致）', async () => {
        await install(packSource('MyPack', 'a.mfeffect'));
        const [entry] = store.packs;
        expect(readInstalledPacks([entry])).toHaveLength(1);
        expect(
            readInstalledPacks([entry, { ...entry, id: 'mypack' }]),
        ).toBeUndefined();
    });
});

describe('超过 256 KB 的文本', () => {
    it('.txt → tooLarge（与桌面一致）', async () => {
        expect(
            await importer.prepare(
                bigText('ParametricEQ.TXT'),
                undefined,
                SUPPORT,
            ),
        ).toEqual({ ok: false, error: 'tooLarge' });
    });

    it('选择器给了文件名时按文件名判断', async () => {
        expect(
            await importer.prepare(
                bigText('content-id'),
                'HD650 ParametricEQ.txt',
                SUPPORT,
            ),
        ).toEqual({ ok: false, error: 'tooLarge' });
    });

    it('其他格式 → invalid', async () => {
        expect(
            await importer.prepare(bigText('song.mp3'), undefined, SUPPORT),
        ).toEqual({ ok: false, error: 'invalid' });
    });
});
