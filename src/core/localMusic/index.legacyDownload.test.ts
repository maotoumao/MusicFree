/**
 * 0.x 旧下载迁移经真实 LocalMusic 的公开入口写库：新条目按下载入库（指纹未经扫描确认）、旧路径条目移出
 * 迁移本身的用例在 legacyDownload.test.ts；mock 与 index.test.ts 同一套
 */
import { localRefOfPath } from './localFileTransform';

import { LocalMusic, migrateLegacyDownloads } from '.';

import type { LocalLibrary } from './types';
import type { IMediaMeta } from '@/core/mediaMeta';
import type { MusicItem } from '@/types';

const mockReadDir = jest.fn(
    async (
        _dir: string,
    ): Promise<{ path: string; isFile: () => boolean }[]> => [],
);
const mockMoveFile = jest.fn(async (..._args: unknown[]) => undefined);
jest.mock('@dr.pogodin/react-native-fs', () => ({
    // 只有 0.x 下载目录在；改名目标不存在
    exists: async (path: string) => path === '/dl/music',
    moveFile: (...args: unknown[]) => mockMoveFile(...args),
    readDir: (dir: string) => mockReadDir(dir),
}));
jest.mock('@/infra/paths', () => ({ defaultDownloadDir: '/dl' }));

// 下列模块在 import 期就要碰原生 / MMKV，与本组用例无关，给最小替身
const mockSetObject = jest.fn((..._args: unknown[]) => true);
const mockGetObject = jest.fn(
    (_store: unknown, _key: string): unknown => undefined,
);
jest.mock('@/infra/storage', () => ({
    getObject: (store: unknown, key: string) => mockGetObject(store, key),
    getOrCreateMMKV: () => ({}),
    setObject: (...args: unknown[]) => mockSetObject(...args),
}));
jest.mock('@/infra/audioTags', () => ({
    readTags: async () => ({ fields: {}, durationMs: 200_000 }),
    writeTags: async (_path: string, patch: { setFields: object }) => ({
        fields: patch.setFields,
        durationMs: 200_000,
    }),
}));
jest.mock('@/infra/sharedStorage', () => ({}));
jest.mock('@/infra/storageVolumes', () => ({}));
// index 末尾 re-export hooks，而 hooks 顶层 import react-native-mmkv（ESM，jest 不转译）
jest.mock('react-native-mmkv', () => ({ useMMKVObject: () => [undefined] }));
jest.mock('@/infra/permission', () => ({}));
jest.mock('@/native/mediaScanner', () => ({ isMediaScannerSupported: true }));

let library: LocalLibrary;
jest.mock('./store', () => ({
    getLibrary: () => mockLibrary(),
    setLibrary: (next: LocalLibrary) => {
        mockSetLibrary(next);
    },
}));

/** jest.mock 工厂被提升到变量初始化之前，故经函数惰性取 */
const mockLibrary = () => library;
const mockSetLibrary = (next: LocalLibrary) => {
    library = next;
};

const LEGACY = '/dl/music';
const OLD = `${LEGACY}/src@s1@晴天@周杰伦.mp3`;
const NEW = `${LEGACY}/晴天 - 周杰伦.mp3`;

const mediaMeta = {
    getLocalFiles: () => [{ path: `file://${OLD}` }],
    setDownloadData: () => undefined,
    clearLocalFile: () => undefined,
    setLocalPath: () => undefined,
} as unknown as IMediaMeta;

const deps = {
    mediaMeta,
    getDownloadTarget: () => ({ dir: '/elsewhere', isAppPrivate: true }),
    getLocale: () => 'zh-CN' as const,
};

function migrate(localMusic: LocalMusic) {
    return migrateLegacyDownloads({
        localMusic,
        mediaMeta,
        downloadDir: '/dl',
        downloadFileNameOf: (item: MusicItem) =>
            `${item.title} - ${item.artist}`,
        hasPluginPlatform: () => true,
    });
}

beforeEach(() => {
    jest.clearAllMocks();
    mockGetObject.mockReturnValue(undefined);
    mockReadDir.mockImplementation(async dir =>
        dir === LEGACY ? [{ path: OLD, isFile: () => true }] : [],
    );
    library = {
        version: 1,
        musicByPath: {
            [OLD]: { ...localRefOfPath(OLD), title: OLD, artist: '' },
        },
        files: {
            [OLD]: {
                mtimeMs: 5,
                sizeBytes: 9,
                addedAt: 3,
                hasCoverArt: false,
                albumArtist: '',
                folderPath: LEGACY,
            },
        },
    } as unknown as LocalLibrary;
});

it('迁完：新路径按下载入库（插件身份、指纹未经扫描确认、沿用入库时间），旧路径条目移出', async () => {
    await migrate(new LocalMusic(deps));

    expect(library.musicByPath[OLD]).toBeUndefined();
    expect(library.musicByPath[NEW]).toMatchObject({
        platform: 'src',
        id: 's1',
    });
    expect(library.files[NEW]).toMatchObject({
        mtimeMs: 0,
        addedAt: 3,
        folderPath: LEGACY,
    });
    expect(mockSetObject).toHaveBeenCalledWith(
        expect.anything(),
        'library',
        library,
    );
    // 旧命名文件都迁走了：写完成标记
    expect(mockSetObject).toHaveBeenCalledWith(
        expect.anything(),
        'legacyDownloadDone',
        true,
    );
});

it('「下载算本地音乐」关着、库里已有旧条目：先不迁，旧条目留着', async () => {
    mockGetObject.mockImplementation((_store, key) =>
        key === 'scanSettings' ? { includeDownloadDir: false } : undefined,
    );

    await migrate(new LocalMusic(deps));

    expect(library.musicByPath[NEW]).toBeUndefined();
    expect(library.musicByPath[OLD]).toBeDefined();
    expect(mockMoveFile).not.toHaveBeenCalled();
});

it('addFile 一次收一批：整库只复制、落库一次', () => {
    const entry = (path: string) => ({
        item: {
            platform: 'src',
            id: path,
            title: path,
            artist: '',
        } as MusicItem,
        path,
        sizeBytes: 1,
        addedAt: 1,
    });

    new LocalMusic(deps).addFile([entry('/dl/a.mp3'), entry('/dl/b.mp3')]);

    expect(
        mockSetObject.mock.calls.filter(([, key]) => key === 'library'),
    ).toHaveLength(1);
    expect(Object.keys(library.musicByPath)).toEqual(
        expect.arrayContaining(['/dl/a.mp3', '/dl/b.mp3']),
    );
});
