import { exists, moveFile } from '@dr.pogodin/react-native-fs';

import { readTags, writeTags } from '@/infra/audioTags';
import {
    encodeEmbeddedIdentity,
    parseEmbeddedIdentity,
} from '@/utils/embeddedIdentity';

import {
    migrateLegacyDownload,
    parseLegacyDownloadName,
} from './legacyDownload';

import type { AudioTagSnapshot } from '@/infra/audioTags';
import type { MusicItem } from '@/types';

jest.mock('@dr.pogodin/react-native-fs', () => ({
    exists: jest.fn(async () => false),
    moveFile: jest.fn(async () => undefined),
    readDir: jest.fn(async () => []),
}));
jest.mock('@/infra/audioTags', () => ({
    readTags: jest.fn(),
    writeTags: jest.fn(),
}));
jest.mock('@/infra/paths', () => ({
    defaultDownloadDir: '/legacy/download',
}));
// 整批流程才用到 MMKV（见 legacyDownload.batch.test.ts）；这里只挡住 import 期的原生模块
jest.mock('@/infra/storage', () => ({}));
jest.mock('@/infra/storageVolumes', () => ({}));
jest.mock('./store', () => {
    let library: unknown;
    return {
        getLibrary: () => library,
        setLibrary: (next: unknown) => {
            library = next;
        },
    };
});

const DIR = '/sdcard/download/music';
const PATH = `${DIR}/src@s1@晴天@周杰伦.mp3`;
const NAME = { platform: 'src', id: 's1', title: '晴天', artist: '周杰伦' };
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

const writtenFields = () => jest.mocked(writeTags).mock.calls[0]?.[1].setFields;

beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(exists).mockResolvedValue(false);
    jest.mocked(readTags).mockResolvedValue(snapshot());
    jest.mocked(writeTags).mockImplementation(async (_path, patch) => ({
        ...snapshot(patch.setFields),
        fieldsRejected: false,
    }));
});

describe('parseLegacyDownloadName', () => {
    it('首段平台、次段 id、末段歌手、中间是标题（标题里的 @ 留在标题里）', () => {
        expect(parseLegacyDownloadName(PATH)).toEqual(NAME);
        expect(parseLegacyDownloadName(`${DIR}/src@s1@A@B@歌手.flac`)).toEqual({
            platform: 'src',
            id: 's1',
            title: 'A@B',
            artist: '歌手',
        });
    });

    it.each([
        ['不足四段', `${DIR}/src@s1@晴天.mp3`],
        ['新版命名', `${DIR}/晴天 - 周杰伦.mp3`],
        ['没有扩展名', `${DIR}/src@s1@晴天@周杰伦`],
        ['平台为空', `${DIR}/@s1@晴天@周杰伦.mp3`],
        ['id 为空', `${DIR}/src@@晴天@周杰伦.mp3`],
        ['本地平台', `${DIR}/本地@s1@晴天@周杰伦.mp3`],
    ])('%s → null', (_label, path) => {
        expect(parseLegacyDownloadName(path)).toBeNull();
    });
});

describe('migrateLegacyDownload', () => {
    it('写身份声明与缺的标题 / 歌手（专辑沿用文件自带的），再同目录改成新版命名', async () => {
        jest.mocked(readTags).mockResolvedValue(
            snapshot({ ALBUM: ['叶惠美'] }),
        );

        const result = await migrateLegacyDownload(PATH, NAME, fileNameOf);

        const fields = writtenFields();
        expect(fields?.TITLE).toEqual(['晴天']);
        expect(fields?.ARTIST).toEqual(['周杰伦']);
        expect(
            parseEmbeddedIdentity(fields?.MF_MUSICITEM?.[0] ?? ''),
        ).toMatchObject({ ...NAME, album: '叶惠美', duration: 200 });
        expect(moveFile).toHaveBeenCalledWith(PATH, `${DIR}/晴天 - 周杰伦.mp3`);
        expect(result).toMatchObject({
            path: `${DIR}/晴天 - 周杰伦.mp3`,
            ref: { platform: 'src', id: 's1' },
        });
    });

    it('文件里已有的标题 / 歌手不覆盖', async () => {
        jest.mocked(readTags).mockResolvedValue(
            snapshot({ TITLE: ['原标题'], ARTIST: ['原歌手'] }),
        );

        await migrateLegacyDownload(PATH, NAME, fileNameOf);

        expect(Object.keys(writtenFields() ?? {})).toEqual(['MF_MUSICITEM']);
    });

    it('目标名已被占：不改名，标签照写', async () => {
        jest.mocked(exists).mockResolvedValue(true);

        const result = await migrateLegacyDownload(PATH, NAME, fileNameOf);

        expect(writeTags).toHaveBeenCalled();
        expect(moveFile).not.toHaveBeenCalled();
        expect(result?.path).toBe(PATH);
    });

    it('上次标签已写好（同一身份）：不再写，只改名', async () => {
        const encoded = encodeEmbeddedIdentity({
            ...NAME,
        } as MusicItem) as string;
        jest.mocked(readTags).mockResolvedValue(
            snapshot({ MF_MUSICITEM: [encoded] }),
        );

        const result = await migrateLegacyDownload(PATH, NAME, fileNameOf);

        expect(writeTags).not.toHaveBeenCalled();
        expect(result?.path).toBe(`${DIR}/晴天 - 周杰伦.mp3`);
    });

    it('上次已迁成「标签写好、目标名被占」：不再重复处理', async () => {
        const encoded = encodeEmbeddedIdentity({
            ...NAME,
        } as MusicItem) as string;
        jest.mocked(readTags).mockResolvedValue(
            snapshot({ MF_MUSICITEM: [encoded] }),
        );
        jest.mocked(exists).mockResolvedValue(true);

        await expect(
            migrateLegacyDownload(PATH, NAME, fileNameOf),
        ).resolves.toBeNull();
        expect(writeTags).not.toHaveBeenCalled();
        expect(moveFile).not.toHaveBeenCalled();
    });

    it('已声明成别的身份：不碰', async () => {
        const other = encodeEmbeddedIdentity({
            ...NAME,
            id: 'other',
        } as MusicItem) as string;
        jest.mocked(readTags).mockResolvedValue(
            snapshot({ MF_MUSICITEM: [other] }),
        );

        await expect(
            migrateLegacyDownload(PATH, NAME, fileNameOf),
        ).resolves.toBeNull();
        expect(writeTags).not.toHaveBeenCalled();
        expect(moveFile).not.toHaveBeenCalled();
    });

    it('身份声明被拒（快照里没有 MF_MUSICITEM）：抛错，不改名', async () => {
        jest.mocked(writeTags).mockResolvedValueOnce({
            ...snapshot({ TITLE: ['晴天'] }),
            fieldsRejected: true,
        });
        await expect(
            migrateLegacyDownload(PATH, NAME, fileNameOf),
        ).rejects.toThrow();
        expect(moveFile).not.toHaveBeenCalled();
    });

    it('读 / 写 / 移动失败：抛给调用方跳过', async () => {
        jest.mocked(writeTags).mockRejectedValueOnce(new Error('io'));
        await expect(
            migrateLegacyDownload(PATH, NAME, fileNameOf),
        ).rejects.toThrow('io');
        expect(moveFile).not.toHaveBeenCalled();
    });
});
