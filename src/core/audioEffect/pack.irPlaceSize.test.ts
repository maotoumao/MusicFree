/**
 * IR 落盘：fx/ir/<sha1>.wav 已存在时按大小判断是否完整
 * - 截断的残留（moveFile 退成复制时进程被杀）→ 重新安装时覆盖成完整文件
 * - 被别的已安装包引用的截断文件 → 覆盖修好，过程中不先删目标
 * - 完整的 → 不重写
 */
import { createHash } from 'crypto';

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
const WAV = wavBytes(0.1);
const IR_PATH = `/data/fx/ir/${createHash('sha1')
    .update(WAV)
    .digest('hex')}.wav`;

function makeConfig(): IConfig & { store: Map<string, unknown> } {
    const store = new Map<string, unknown>();
    return {
        store,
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

/** 一个预设引用 ir/a.wav（内容固定为 WAV）的包 */
function packEntries(id: string): Record<string, string | Uint8Array> {
    return {
        'manifest.json': JSON.stringify({
            format: 1,
            id,
            name: id,
            presets: [
                {
                    id: 'r',
                    name: 'r',
                    kind: 'effect',
                    nodes: [{ id: 'c', type: 'convolver', ir: 'ir/a.wav' }],
                },
            ],
        }),
        'ir/a.wav': WAV,
    };
}

let config: ReturnType<typeof makeConfig>;
let store: PackStore;
let importer: PackImporter;

async function install(id: string): Promise<void> {
    memFs.writeFile('/picked/p.mfeffect', zipBytes(packEntries(id)));
    const prepared = await importer.prepare(
        'file:///picked/p.mfeffect',
        undefined,
        SUPPORT,
    );
    if (prepared.ok === false) throw new Error(prepared.error);
    const confirmed = await importer.confirm(prepared.preview.token);
    if (confirmed.ok === false) throw new Error(confirmed.error);
}

/** 把 IR 截成一半（模拟复制中途被杀） */
function truncateIr(): void {
    memFs.writeFile(IR_PATH, WAV.subarray(0, Math.floor(WAV.length / 2)));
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

describe('IR 目标已存在', () => {
    it('截断的残留：重新安装后覆盖成完整文件', async () => {
        truncateIr();
        await install('demo');
        expect(memFs.readFile(IR_PATH)).toEqual(WAV);
        expect([...memFs.files.keys()].some(p => p.endsWith('.partial'))).toBe(
            false,
        );
    });

    it('别的已安装包引用着的截断文件：安装新包时覆盖修好，不先删目标', async () => {
        await install('a');
        truncateIr();
        const unlink = jest.spyOn(fakeFs, 'unlink');
        await install('b');
        expect(memFs.readFile(IR_PATH)).toEqual(WAV);
        expect(unlink.mock.calls.map(([path]) => path)).not.toContain(IR_PATH);
        expect(store.packs.map(p => p.id).sort()).toEqual(['a', 'b']);
    });

    it('完整的：不重写', async () => {
        await install('a');
        const moveFile = jest.spyOn(fakeFs, 'moveFile');
        await install('b');
        const irMoves = moveFile.mock.calls.filter(([, to]) =>
            to.startsWith('/data/fx/ir/'),
        );
        expect(irMoves).toEqual([]);
        expect(memFs.readFile(IR_PATH)).toEqual(WAV);
    });
});
