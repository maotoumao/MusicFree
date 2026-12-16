import { PackImporter } from './pack/importer';
import { PackStore } from './pack/packStore';
import { memFs, wavBytes, zipBytes } from './testFakes';
import { builtinSupport } from './testFixtures';

jest.mock('@dr.pogodin/react-native-fs', () => require('./testFakes').fakeFs);
jest.mock('@/infra/archive', () => require('./testFakes').fakeArchive);
jest.mock('@/infra/paths', () => ({ basePath: '/data' }));
jest.mock('@/infra/fileSystem', () => ({ readUtf8File: jest.fn() }));

const support = builtinSupport({});
const longPreset = {
    id: 'long',
    name: 'Long',
    kind: 'effect',
    nodes: [{ id: 'c', type: 'convolver', ir: 'ir/long.wav' }],
};
const validPreset = {
    id: 'valid',
    name: 'Valid',
    kind: 'eq',
    nodes: [{ id: 'g', type: 'gain', db: -3 }],
};
const missingPreset = {
    ...longPreset,
    id: 'missing',
    nodes: [{ id: 'c', type: 'convolver', ir: 'ir/missing.wav' }],
};

beforeEach(() => memFs.reset());

function prepare(name: string, bytes: Uint8Array) {
    const path = `/picked/${name}`;
    memFs.writeFile(path, bytes);
    const importer = new PackImporter(
        new PackStore({
            get: jest.fn(),
            getStored: jest.fn(),
            set: jest.fn(),
            isValid: (_key, _value): _value is never => false,
            subscribe: () => () => undefined,
        }),
    );
    return importer.prepare(`file://${path}`, name, support);
}

function preparePack(presets: unknown[]) {
    return prepare(
        'pack.mfeffect',
        zipBytes({
            'manifest.json': JSON.stringify({
                format: 1,
                id: 'duration',
                name: 'Duration',
                presets,
            }),
            'ir/long.wav': wavBytes(4.01),
        }),
    );
}

it('裸 WAV 刚好 4 秒可以导入，超过 4 秒返回 irTooLong', async () => {
    expect((await prepare('limit.wav', wavBytes(4))).ok).toBe(true);
    expect(await prepare('long.wav', wavBytes(4.01))).toEqual({
        ok: false,
        error: 'irTooLong',
    });
});

it('音效包保留有效预设，分别标出超时长和缺文件的预设', async () => {
    const result = await preparePack([longPreset, validPreset, missingPreset]);
    expect(result).toMatchObject({
        ok: true,
        preview: {
            presets: [{ id: 'valid' }],
            dropped: [
                { id: 'long', reason: 'irTooLong' },
                { id: 'missing', reason: 'missingIr' },
            ],
        },
    });
});

it('只因超时长整包失败时返回 irTooLong，混合失败时保持原有错误', async () => {
    expect(await preparePack([longPreset])).toEqual({
        ok: false,
        error: 'irTooLong',
    });
    expect(await preparePack([longPreset, missingPreset])).toEqual({
        ok: false,
        error: 'missingIr',
    });
});
