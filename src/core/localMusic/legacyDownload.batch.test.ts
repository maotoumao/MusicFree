/**
 * 0.x 旧下载迁移的整批流程：入库、完成标记、剩余列表、规模（fs / 标签 / MMKV 全是替身）
 * 单个文件的解析与迁移见 legacyDownload.test.ts
 */
import { exists, moveFile, readDir } from '@dr.pogodin/react-native-fs';

import { readTags, writeTags } from '@/infra/audioTags';

import { migrateLegacyDownloads } from './legacyDownload';
import { localRefOfPath } from './localFileTransform';
import { setLibrary } from './store';

import type { LocalFileInput, LocalLibrary } from './types';
import type { IMediaMeta } from '@/core/mediaMeta';
import type { AudioTagSnapshot } from '@/infra/audioTags';
import type { MusicItem } from '@/types';

jest.mock('@dr.pogodin/react-native-fs', () => ({
    exists: jest.fn(async () => false),
    moveFile: jest.fn(async () => undefined),
    readDir: jest.fn(async () => []),
    stat: jest.fn(async () => ({ size: 7 })),
}));
jest.mock('@/infra/audioTags', () => ({
    readTags: jest.fn(),
    writeTags: jest.fn(),
}));
jest.mock('@/infra/paths', () => ({
    defaultDownloadDir: '/legacy/download',
}));
/** MMKV 替身：记下完成标记 / 剩余列表与每次写入 */
const mockKv = new Map<string, unknown>();
const mockSetObject = jest.fn((key: string, value: unknown) => {
    if (value === undefined) {
        mockKv.delete(key);
    } else {
        mockKv.set(key, value);
    }
});
jest.mock('@/infra/storage', () => ({
    getOrCreateMMKV: () => ({}),
    getObject: (_store: unknown, key: string) => mockKv.get(key),
    setObject: (_store: unknown, key: string, value: unknown) => {
        mockSetObject(key, value);
        return true;
    },
}));
/** 已挂载的卷：当前下载目录在 /sd 上 */
const mockVolumeRoots = jest.fn(async () => ['/sd']);
jest.mock('@/infra/storageVolumes', () => ({
    getMountedVolumeRoots: () => mockVolumeRoots(),
}));
jest.mock('./store', () => {
    let library: unknown;
    return {
        getLibrary: () => library,
        setLibrary: (next: unknown) => {
            library = next;
        },
    };
});

const fileNameOf = (item: MusicItem) => `${item.title} - ${item.artist}`;

function snapshot(fields: Record<string, string[]> = {}): AudioTagSnapshot {
    return {
        fields,
        durationMs: 200_000,
        bitrateKbps: 128,
        sampleRateHz: 44100,
        channels: 2,
        hasCoverArt: false,
    };
}

beforeEach(() => {
    jest.clearAllMocks();
    mockKv.clear();
    jest.mocked(exists).mockResolvedValue(false);
    jest.mocked(readTags).mockResolvedValue(snapshot());
    jest.mocked(writeTags).mockImplementation(async (_path, patch) => ({
        ...snapshot(patch.setFields),
        fieldsRejected: false,
    }));
});

describe('迁移整批：migrateLegacyDownloads', () => {
    const LEGACY = '/legacy/download/music';
    const OLD = `${LEGACY}/src@s1@晴天@周杰伦.mp3`;
    const NEW = `${LEGACY}/晴天 - 周杰伦.mp3`;
    const OTHER = `${LEGACY}/src@s2@稻香@周杰伦.mp3`;
    const PLUGIN_REF = { platform: 'src', id: 's1' };

    const mediaMeta = {
        getLocalFiles: jest.fn(),
        setDownloadData: jest.fn(),
        clearLocalFile: jest.fn(),
        setLocalPath: jest.fn(),
    };
    const hasPluginPlatform = jest.fn((_platform: string) => true);
    /** 假的写库入口：记下调用，并照 addFile 收进库（开关关掉时什么都不做） */
    let settings = { includeDownloadDir: true, excludedDirs: [] as string[] };
    const localMusic = {
        addFile: jest.fn(
            (input: LocalFileInput | readonly LocalFileInput[]) => {
                if (settings.includeDownloadDir) {
                    for (const one of [input].flat()) {
                        library.musicByPath[one.path] = one.item as MusicItem;
                    }
                }
            },
        ),
        removeFromLibrary: jest.fn(),
        getScanSettings: jest.fn(() => settings as never),
    };
    /** 历次 addFile 收到的全部条目（摊平） */
    const added = () =>
        localMusic.addFile.mock.calls.flatMap(([input]) => [input].flat());
    const deps = {
        localMusic,
        mediaMeta: mediaMeta as unknown as IMediaMeta,
        downloadDir: '/sd/dl',
        downloadFileNameOf: fileNameOf,
        hasPluginPlatform: (platform: string) => hasPluginPlatform(platform),
    };

    let library: LocalLibrary;
    /** 目录 → 里面的文件 */
    let dirs: Map<string, string[]>;
    /** 0.x 下载时按真实 id 记下的锚点（`file://` 形态）：平台|id → 文件 */
    let anchors: Map<string, string>;

    beforeEach(() => {
        settings = { includeDownloadDir: true, excludedDirs: [] };
        mockVolumeRoots.mockResolvedValue(['/sd']);
        library = {
            version: 1,
            musicByPath: { [OLD]: { platform: '本地', id: OLD } },
            files: { [OLD]: { addedAt: 3 } },
        } as unknown as LocalLibrary;
        setLibrary(library);
        hasPluginPlatform.mockReset().mockReturnValue(true);
        dirs = new Map([[LEGACY, [OLD]]]);
        // 目录按 dirs 算存在；改名目标默认不存在
        jest.mocked(exists).mockImplementation(async (p: string) =>
            dirs.has(p),
        );
        jest.mocked(readDir).mockImplementation(
            async (dir: string) =>
                (dirs.get(dir) ?? []).map(path => ({
                    path,
                    size: 9,
                    isFile: () => true,
                })) as never,
        );
        anchors = new Map([
            ['src|s1', OLD],
            ['src|s2', OTHER],
        ]);
        mediaMeta.getLocalFiles.mockImplementation((ref: MusicItem) => {
            const path = anchors.get(`${ref.platform}|${ref.id}`);
            return path ? [{ path: `file://${path}` }] : [];
        });
    });

    it('迁移：按下载入库（插件身份、沿用入库时间），旧路径条目移出，锚点改指新文件', async () => {
        await migrateLegacyDownloads(deps);

        expect(added()).toEqual([
            {
                item: expect.objectContaining(PLUGIN_REF),
                path: NEW,
                sizeBytes: 9,
                addedAt: 3,
            },
        ]);
        expect(localMusic.removeFromLibrary).toHaveBeenCalledWith([
            localRefOfPath(OLD),
        ]);
        expect(mediaMeta.clearLocalFile).toHaveBeenCalledWith(PLUGIN_REF, OLD);
        expect(mediaMeta.setLocalPath).toHaveBeenCalledWith(PLUGIN_REF, NEW);
        // 1.0 按旧路径生成的本地身份可能被歌单引用：改指新文件
        expect(mediaMeta.setLocalPath).toHaveBeenCalledWith(
            localRefOfPath(OLD),
            NEW,
        );
    });

    it('新版下载记录（带音质）指着旧文件：改指新文件、音质不变', async () => {
        mediaMeta.getLocalFiles.mockReturnValue([
            { path: `file://${OLD}` },
            { path: OLD, quality: 'high' },
        ]);

        await migrateLegacyDownloads(deps);

        expect(mediaMeta.setDownloadData).toHaveBeenCalledWith(PLUGIN_REF, {
            path: NEW,
            quality: 'high',
        });
        // 0.x 锚点（不带音质）不是下载记录
        expect(mediaMeta.setDownloadData).toHaveBeenCalledTimes(1);
    });

    it('目标名已被占（没改名）：同一路径换上插件身份，不移出', async () => {
        jest.mocked(exists).mockResolvedValue(true);

        await migrateLegacyDownloads(deps);

        expect(added()).toEqual([expect.objectContaining({ path: OLD })]);
        expect(localMusic.removeFromLibrary).not.toHaveBeenCalled();
        expect(mediaMeta.clearLocalFile).not.toHaveBeenCalled();
        expect(mediaMeta.setLocalPath).toHaveBeenCalledWith(PLUGIN_REF, OLD);
    });

    it.each([
        ['下载不算本地音乐', { includeDownloadDir: false, excludedDirs: [] }],
        ['目录被排除', { includeDownloadDir: true, excludedDirs: [LEGACY] }],
    ])(
        '库里已有旧条目、库不会收新条目（%s）：先不迁，旧条目照旧可播',
        async (_, next) => {
            settings = next;

            await migrateLegacyDownloads(deps);

            expect(moveFile).not.toHaveBeenCalled();
            expect(localMusic.addFile).not.toHaveBeenCalled();
            expect(mediaMeta.setLocalPath).not.toHaveBeenCalled();
        },
    );

    it('库里没有的旧下载，库不收也照迁（与新版下载一致）', async () => {
        settings = { includeDownloadDir: false, excludedDirs: [] };
        dirs.set(LEGACY, [OTHER]);

        await migrateLegacyDownloads(deps);

        expect(moveFile).toHaveBeenCalled();
        expect(localMusic.removeFromLibrary).not.toHaveBeenCalled();
    });

    it('库里还没有的旧下载同样迁、按下载入库（入库时间取现在）', async () => {
        dirs.set(LEGACY, [OTHER]);

        await migrateLegacyDownloads(deps);

        expect(added()).toEqual([
            expect.objectContaining({
                path: `${LEGACY}/稻香 - 周杰伦.mp3`,
                addedAt: expect.any(Number),
            }),
        ]);
    });

    it('失败的跳过，其余照迁', async () => {
        dirs.set(LEGACY, [OLD, OTHER]);
        jest.mocked(writeTags).mockRejectedValueOnce(new Error('io'));

        await migrateLegacyDownloads(deps);

        expect(writeTags).toHaveBeenCalledTimes(2);
        expect(added()).toEqual([
            expect.objectContaining({ path: `${LEGACY}/稻香 - 周杰伦.mp3` }),
        ]);
    });

    it('当前下载目录（0.6 自定义目录沿用下来）里的同样迁', async () => {
        const custom = '/sd/dl/src@s1@晴天@周杰伦.mp3';
        dirs = new Map([['/sd/dl', [custom]]]);
        anchors.set('src|s1', custom);

        await migrateLegacyDownloads(deps);

        expect(jest.mocked(readTags).mock.calls).toEqual([[custom]]);
    });

    it('不迁：不是旧命名的、平台插件没装的、0.x 锚点对不上的', async () => {
        anchors.set('gone|s9', `${LEGACY}/gone@s9@a@b.mp3`);
        anchors.set('src|s1', '/music/src@s1@晴天@周杰伦.mp3');
        hasPluginPlatform.mockImplementation(p => p !== 'gone');
        dirs.set(LEGACY, [
            `${LEGACY}/晴天 - 周杰伦.mp3`,
            `${LEGACY}/gone@s9@a@b.mp3`,
            // 真实 id 是 `a/b`，0.x 落盘成 `a_b`：按文件名还原的 id 没有锚点
            `${LEGACY}/src@a_b@晴天@周杰伦.mp3`,
            // 这个身份的 0.x 锚点指着别的文件
            OLD,
        ]);

        await migrateLegacyDownloads(deps);

        expect(readTags).not.toHaveBeenCalled();
        expect(localMusic.addFile).not.toHaveBeenCalled();
    });

    it('读不了目录：跳过，不报错；不记列表、不写标记，下次启动重读', async () => {
        jest.mocked(readDir).mockRejectedValue(new Error('EACCES'));

        await expect(migrateLegacyDownloads(deps)).resolves.toBeUndefined();
        expect(mockKv.size).toBe(0);

        jest.mocked(readDir).mockClear();
        await migrateLegacyDownloads(deps);
        expect(readDir).toHaveBeenCalled();
    });

    describe('完成标记与剩余列表', () => {
        it('当前下载目录所在的卷没挂载：不算空，不写标记', async () => {
            mockVolumeRoots.mockResolvedValueOnce([]);
            dirs = new Map();

            await migrateLegacyDownloads(deps);

            expect(mockKv.size).toBe(0);
        });

        it('列表里的文件所在的卷没挂载：留在列表里，不写标记', async () => {
            const custom = '/sd/dl/src@s1@晴天@周杰伦.mp3';
            dirs = new Map([['/sd/dl', [custom]]]);
            hasPluginPlatform.mockReturnValue(false);
            await migrateLegacyDownloads(deps);
            expect(mockKv.get('legacyDownloadPending')).toEqual([custom]);
            mockVolumeRoots.mockResolvedValue([]);
            jest.mocked(exists).mockResolvedValue(false);

            await migrateLegacyDownloads(deps);

            expect(mockKv.get('legacyDownloadPending')).toEqual([custom]);
            expect(mockKv.get('legacyDownloadDone')).toBeUndefined();
        });

        it('没有旧命名文件：写标记，之后启动不再碰文件系统', async () => {
            dirs.set(LEGACY, [`${LEGACY}/晴天 - 周杰伦.mp3`]);

            await migrateLegacyDownloads(deps);
            expect(mockKv.get('legacyDownloadDone')).toBe(true);
            expect(mockKv.has('legacyDownloadPending')).toBe(false);

            jest.clearAllMocks();
            await migrateLegacyDownloads(deps);
            expect(readDir).not.toHaveBeenCalled();
            expect(exists).not.toHaveBeenCalled();
        });

        it('目录不存在算空：写标记', async () => {
            dirs = new Map();

            await migrateLegacyDownloads(deps);

            expect(readDir).not.toHaveBeenCalled();
            expect(mockKv.get('legacyDownloadDone')).toBe(true);
        });

        it('旧命名文件本轮全迁走：写标记', async () => {
            await migrateLegacyDownloads(deps);

            expect(moveFile).toHaveBeenCalled();
            expect(mockKv.get('legacyDownloadDone')).toBe(true);
        });

        it('剩余列表在处理前就落盘：中途被杀，下次从列表接着来', async () => {
            dirs.set(LEGACY, [OLD, OTHER]);

            await migrateLegacyDownloads(deps);

            expect(mockSetObject.mock.calls[0]).toEqual([
                'legacyDownloadPending',
                [OLD, OTHER],
            ]);
        });

        it.each([
            [
                '插件没装',
                () => {
                    hasPluginPlatform.mockReturnValue(false);
                },
            ],
            [
                '目标名被占',
                () => {
                    jest.mocked(exists).mockResolvedValue(true);
                },
            ],
            [
                '写不了标签',
                () => {
                    jest.mocked(writeTags).mockRejectedValue(new Error('io'));
                },
            ],
        ])(
            '还有迁不动的旧命名文件（%s）：不写标记、记进列表，下次启动只重试列表',
            async (_, arrange) => {
                dirs.set(LEGACY, [OLD, `${LEGACY}/普通.mp3`]);
                arrange();

                await migrateLegacyDownloads(deps);
                expect(mockKv.get('legacyDownloadDone')).toBeUndefined();
                expect(mockKv.get('legacyDownloadPending')).toEqual([OLD]);

                jest.mocked(readDir).mockClear();
                jest.mocked(readTags).mockClear();
                await migrateLegacyDownloads(deps);
                expect(readDir).not.toHaveBeenCalled();
                expect(exists).toHaveBeenCalledWith(OLD);
            },
        );

        it('列表里的文件后来迁得动了：按列表迁、写标记（大小取自 stat）', async () => {
            hasPluginPlatform.mockReturnValue(false);
            await migrateLegacyDownloads(deps);
            hasPluginPlatform.mockReturnValue(true);
            jest.mocked(exists).mockImplementation(async p => p === OLD);

            await migrateLegacyDownloads(deps);

            expect(added()).toEqual([
                expect.objectContaining({ path: NEW, sizeBytes: 7 }),
            ]);
            expect(mockKv.get('legacyDownloadDone')).toBe(true);
            expect(mockKv.has('legacyDownloadPending')).toBe(false);
        });

        it('列表里的文件不在了：从列表删掉，列表空了写标记', async () => {
            hasPluginPlatform.mockReturnValue(false);
            await migrateLegacyDownloads(deps);
            jest.mocked(exists).mockResolvedValue(false);

            await migrateLegacyDownloads(deps);

            expect(mockKv.get('legacyDownloadDone')).toBe(true);
        });
    });

    it('规模：1 万个普通文件 + 2000 个旧文件，开销随文件数线性；第二次启动不读目录', async () => {
        const legacy = Array.from(
            { length: 2000 },
            (_, i) => `${LEGACY}/src@id${i}@t${i}@a.mp3`,
        );
        dirs = new Map([
            [LEGACY, legacy],
            [
                '/sd/dl',
                Array.from({ length: 10_000 }, (_, i) => `/sd/dl/${i}.mp3`),
            ],
        ]);
        anchors = new Map(legacy.map((path, i) => [`src|id${i}`, path]));

        await migrateLegacyDownloads(deps);

        // 两个目录各读一次
        expect(readDir).toHaveBeenCalledTimes(2);
        // 每个旧文件读写标签、改名各一次
        expect(readTags).toHaveBeenCalledTimes(2000);
        expect(writeTags).toHaveBeenCalledTimes(2000);
        expect(moveFile).toHaveBeenCalledTimes(2000);
        // 库按批提交：2000 / 50 = 40 次入库、40 次移出
        expect(localMusic.addFile).toHaveBeenCalledTimes(40);
        expect(added()).toHaveLength(2000);
        expect(localMusic.removeFromLibrary).toHaveBeenCalledTimes(40);
        // 剩余列表：开头一次 + 每批一次 + 收尾清掉
        expect(mockSetObject).toHaveBeenCalledTimes(43);
        expect(mockKv.get('legacyDownloadDone')).toBe(true);

        jest.clearAllMocks();
        await migrateLegacyDownloads(deps);
        expect(readDir).not.toHaveBeenCalled();
        expect(exists).not.toHaveBeenCalled();
    }, 30_000);
});
