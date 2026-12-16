/**
 * 音效包导入流程（契约 §5）：两步导入、各类畸形包、IR 校验、总量上限、取消清理、覆盖与按引用删 IR
 * 文件系统与归档用内存替身（testFakes）
 */
import { PackImporter } from './pack/importer';
import { PackStore } from './pack/packStore';
import { fakeArchive, fakeFs, memFs, wavBytes, zipBytes } from './testFakes';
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

const SUPPORT: EngineSupport = builtinSupport({ concert: ['space'] });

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

const eqPreset = (id: string) => ({
    id,
    name: id,
    kind: 'eq',
    nodes: [{ id: 'g', type: 'gain', db: -3 }],
});
const convPreset = (id: string, ir: string) => ({
    id,
    name: id,
    kind: 'effect',
    nodes: [{ id: 'c', type: 'convolver', ir }],
});

function manifest(
    presets: unknown[],
    extra: Record<string, unknown> = {},
): string {
    return JSON.stringify({
        format: 1,
        id: 'demo',
        name: 'Demo',
        presets,
        ...extra,
    });
}

/** 把一个包写到「下载 / 选择器」的位置，返回 uri */
function source(
    entries: Record<string, string | Uint8Array>,
    name = 'demo.mfeffect',
): string {
    const path = `/picked/${name}`;
    memFs.writeFile(path, zipBytes(entries));
    return `file://${path}`;
}

function tempDirs(): string[] {
    return [...memFs.dirs].filter(d => d.startsWith('/cache/fx-import-'));
}

let store: PackStore;
let importer: PackImporter;

beforeEach(async () => {
    memFs.reset();
    store = new PackStore(makeConfig());
    await store.load();
    importer = new PackImporter(store);
});

async function prepare(uri: string, fileName?: string) {
    return importer.prepare(uri, fileName, SUPPORT);
}

describe('prepare / confirm', () => {
    it('带 IR 的包：预览 → 确认安装；原文件、IR 落到私有目录，临时目录清掉', async () => {
        const wav = wavBytes();
        const uri = source({
            'manifest.json': manifest(
                [eqPreset('soft'), convPreset('room', 'ir/room.wav')],
                {
                    author: 'me',
                },
            ),
            'ir/room.wav': wav,
        });
        const r = await prepare(uri);
        expect(r.ok).toBe(true);
        if (r.ok === false) return;
        expect(r.preview).toMatchObject({
            pack: { id: 'demo', source: 'pack', name: 'Demo', author: 'me' },
            presets: [
                { id: 'soft', kind: 'eq' },
                { id: 'room', kind: 'effect' },
            ],
            dropped: [],
            overwrites: false,
        });
        const done = await importer.confirm(r.preview.token);
        expect(done).toEqual({ ok: true, packId: 'demo' });
        expect(memFs.files.has('/data/fx/packs/demo.mfeffect')).toBe(true);
        const irs = [...memFs.files.keys()].filter(p =>
            p.startsWith('/data/fx/ir/'),
        );
        expect(irs).toHaveLength(1);
        expect(irs[0]).toMatch(/\/[0-9a-f]{40}\.wav$/);
        expect(store.packs[0]!.presets[1]!.nodes[0]).toMatchObject({
            ir: irs[0]!.split('/').pop(),
        });
        expect(tempDirs()).toEqual([]);
        expect(await importer.confirm(r.preview.token)).toEqual({
            ok: false,
            error: 'expired',
        });
    });

    it('取消：临时目录清掉，之后确认 → expired', async () => {
        const r = await prepare(
            source({ 'manifest.json': manifest([eqPreset('a')]) }),
        );
        expect(r.ok).toBe(true);
        if (r.ok === false) return;
        expect(tempDirs()).toHaveLength(1);
        await importer.cancel(r.preview.token);
        expect(tempDirs()).toEqual([]);
        expect(await importer.confirm(r.preview.token)).toEqual({
            ok: false,
            error: 'expired',
        });
    });

    it('manifest 带 UTF-8 BOM 照常导入', async () => {
        const r = await prepare(
            source({ 'manifest.json': `﻿${manifest([eqPreset('a')])}` }),
        );
        expect(r.ok).toBe(true);
    });
});

describe('畸形包', () => {
    it.each([
        [
            '不是 zip 也不是 APO 文本',
            () =>
                memFs.writeFile(
                    '/picked/x.bin',
                    new Uint8Array([1, 2, 3, 0, 255]),
                ),
            'invalid',
        ],
        [
            '坏 zip（有 PK 头，内容坏）',
            () =>
                memFs.writeFile(
                    '/picked/x.bin',
                    new Uint8Array([0x50, 0x4b, 3, 4, 9, 9]),
                ),
            'invalid',
        ],
        [
            '没有 manifest.json',
            () =>
                memFs.writeFile(
                    '/picked/x.bin',
                    zipBytes({ 'readme.txt': 'hi' }),
                ),
            'invalid',
        ],
        [
            'manifest 不是 JSON',
            () =>
                memFs.writeFile(
                    '/picked/x.bin',
                    zipBytes({ 'manifest.json': '{' }),
                ),
            'invalid',
        ],
        [
            '条目太多',
            () =>
                memFs.writeFile(
                    '/picked/x.bin',
                    zipBytes(
                        Object.fromEntries(
                            Array.from({ length: 33 }, (_, i) => [
                                `f${i}`,
                                'x',
                            ]),
                        ),
                    ),
                ),
            'tooLarge',
        ],
        [
            'format 更新',
            () =>
                memFs.writeFile(
                    '/picked/x.bin',
                    zipBytes({
                        'manifest.json': manifest([eqPreset('a')], {
                            format: 2,
                        }),
                    }),
                ),
            'maybeNeedsUpdate',
        ],
        [
            '超过 20 MB',
            () =>
                memFs.writeFile(
                    '/picked/x.bin',
                    new Uint8Array(20 * 1024 * 1024 + 1),
                ),
            'tooLarge',
        ],
    ])('%s → %s，且不留临时目录', async (_l, write, error) => {
        write();
        expect(await prepare('file:///picked/x.bin')).toEqual({
            ok: false,
            error,
        });
        expect(tempDirs()).toEqual([]);
        expect(store.packs).toEqual([]);
    });

    it('IR 坏了 / 缺了：只丢引用它的预设（missingIr），全丢了整包 missingIr', async () => {
        const r = await prepare(
            source({
                'manifest.json': manifest([
                    eqPreset('ok'),
                    convPreset('bad', 'ir/bad.wav'),
                    convPreset('gone', 'ir/gone.wav'),
                ]),
                'ir/bad.wav': 'not a wav',
            }),
        );
        expect(
            r.ok === true && r.preview.dropped.map(d => [d.id, d.reason]),
        ).toEqual([
            ['bad', 'missingIr'],
            ['gone', 'missingIr'],
        ]);
        const all = await prepare(
            source(
                {
                    'manifest.json': manifest([
                        convPreset('bad', 'ir/bad.wav'),
                    ]),
                },
                'b.mfeffect',
            ),
        );
        expect(all).toEqual({ ok: false, error: 'missingIr' });
    });

    it('引用引擎不认识的内置音效：该预设 invalid', async () => {
        const r = await prepare(
            source({
                'manifest.json': manifest([
                    {
                        id: 'a',
                        name: 'a',
                        kind: 'effect',
                        nodes: [{ id: 'concert', type: 'builtin' }],
                    },
                    {
                        id: 'b',
                        name: 'b',
                        kind: 'effect',
                        nodes: [{ id: 'future', type: 'builtin' }],
                    },
                ]),
            }),
        );
        expect(r.ok === true && r.preview.dropped).toEqual([
            { index: 1, id: 'b', name: 'b', reason: 'invalid' },
        ]);
    });

    it('解出的 IR 合计超过 50 MB → tooLarge', async () => {
        // 头里声明 0.1 s，文件尾部补零到 9 MB：单个 IR 合法（≤ 10 MB、≤ 4 s），6 个合计超限
        const big = new Uint8Array(9 * 1024 * 1024);
        big.set(wavBytes());
        const entries: Record<string, string | Uint8Array> = {};
        const presets = [];
        for (let i = 0; i < 6; i += 1) {
            entries[`ir/${i}.wav`] = big;
            presets.push(convPreset(`p${i}`, `ir/${i}.wav`));
        }
        entries['manifest.json'] = manifest(presets);
        memFs.writeFile('/picked/big.bin', zipBytes(entries));
        // 原文件本身也超过 20 MB 会先被拦：这里绕开大小检查，直接走分析
        const { analyzePack } =
            require('./pack/analyze') as typeof import('./pack/analyze');
        expect(
            await analyzePack('/picked/big.bin', '/cache/work', SUPPORT),
        ).toEqual({ ok: false, error: 'tooLarge' });
    });
});

describe('APO 文本', () => {
    it('ParametricEQ.txt（带 BOM）→ 一个均衡预设，包名取文件名', async () => {
        memFs.writeFile(
            '/picked/HD650 ParametricEQ.txt',
            '﻿Preamp: -6 dB\nFilter 1: ON PK Fc 100 Hz Gain 3 dB Q 1\n',
        );
        const r = await prepare('file:///picked/HD650%20ParametricEQ.txt');
        expect(r.ok).toBe(true);
        if (r.ok === false) return;
        expect(r.preview.pack.name).toBe('HD650 ParametricEQ');
        expect(r.preview.pack.id).toMatch(/^apo-[0-9a-f]{8}$/);
        expect(r.preview.pack.source).toBe('apo');
        expect(r.preview.presets).toEqual([
            { id: 'eq', name: 'HD650 ParametricEQ', kind: 'eq' },
        ]);
        await importer.confirm(r.preview.token);
        expect(store.packs.map(p => p.id)).toEqual([r.preview.pack.id]);
    });

    it('不认识的文本 → invalid', async () => {
        memFs.writeFile('/picked/notes.txt', 'hello');
        expect(await prepare('file:///picked/notes.txt')).toEqual({
            ok: false,
            error: 'invalid',
        });
    });
});

describe('覆盖与删除', () => {
    async function install(
        entries: Record<string, string | Uint8Array>,
        name: string,
    ) {
        const r = await prepare(source(entries, name));
        if (r.ok === false) throw new Error(r.error);
        await importer.confirm(r.preview.token);
        return r.preview;
    }
    const irFiles = () =>
        [...memFs.files.keys()]
            .filter(p => p.startsWith('/data/fx/ir/'))
            .sort();

    it('同 id 再导入：预览标出覆盖；确认后旧版本独占的 IR 删掉', async () => {
        await install(
            {
                'manifest.json': manifest([convPreset('r', 'ir/a.wav')]),
                'ir/a.wav': wavBytes(0.1),
            },
            'v1.mfeffect',
        );
        const first = irFiles();
        const preview = await install(
            {
                'manifest.json': manifest([convPreset('r', 'ir/a.wav')]),
                'ir/a.wav': wavBytes(0.2),
            },
            'v2.mfeffect',
        );
        expect(preview.overwrites).toBe(true);
        expect(store.packs).toHaveLength(1);
        const second = irFiles();
        expect(second).toHaveLength(1);
        expect(second).not.toEqual(first);
    });

    it('删包：删原文件；别的包还在用的 IR 保留', async () => {
        const shared = wavBytes(0.1);
        await install(
            {
                'manifest.json': manifest([convPreset('r', 'ir/s.wav')]),
                'ir/s.wav': shared,
            },
            'a.mfeffect',
        );
        await install(
            {
                'manifest.json': manifest(
                    [
                        convPreset('r', 'ir/s.wav'),
                        convPreset('q', 'ir/own.wav'),
                    ],
                    { id: 'other' },
                ),
                'ir/s.wav': shared,
                'ir/own.wav': wavBytes(0.3),
            },
            'b.mfeffect',
        );
        expect(irFiles()).toHaveLength(2);
        await store.remove('other');
        expect(memFs.files.has('/data/fx/packs/other.mfeffect')).toBe(false);
        expect(irFiles()).toHaveLength(1);
        await store.remove('demo');
        expect(irFiles()).toEqual([]);
        expect(store.packs).toEqual([]);
    });

    it('索引丢了：从 fx/packs 的原文件重建', async () => {
        await install(
            { 'manifest.json': manifest([eqPreset('a')]) },
            'a.mfeffect',
        );
        const fresh = new PackStore(makeConfig());
        expect((await fresh.load()).map(p => p.id)).toEqual(['demo']);
    });
});

describe('cleanupStale', () => {
    it('清掉上次进程留下的导入临时目录，进行中的不动', async () => {
        memFs.writeFile('/cache/fx-import-old/source', 'x');
        const r = await prepare(
            source({ 'manifest.json': manifest([eqPreset('a')]) }),
        );
        await importer.cleanupStale();
        expect(memFs.dirs.has('/cache/fx-import-old')).toBe(false);
        expect(tempDirs()).toHaveLength(1);
        expect(r.ok).toBe(true);
    });
});

// 防误用：替身本身也要与真实接口同名
it('替身导出与被顶替模块同名', () => {
    expect(Object.keys(fakeArchive)).toEqual(
        expect.arrayContaining([
            'listEntries',
            'readEntryText',
            'extractEntry',
            'createArchive',
            'ArchiveErrorCode',
        ]),
    );
    expect(typeof fakeFs.writeFile).toBe('function');
});
