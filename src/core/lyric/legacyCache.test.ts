import { readDir, unlink } from '@dr.pogodin/react-native-fs';

import { removeLegacyLyricCache } from './legacyCache';

jest.mock('../../infra/paths', () => ({ lyricDir: '/base/lyric' }));
jest.mock('@dr.pogodin/react-native-fs', () => ({
    readDir: jest.fn(),
    unlink: jest.fn(),
}));

const DIR = '/base/lyric/cache';
const HASH = 'a'.repeat(64);
const entry = (name: string, isFile = true) => ({
    name,
    path: `${DIR}/${name}`,
    isFile: () => isFile,
});

beforeEach(() => {
    jest.resetAllMocks();
    jest.mocked(unlink).mockResolvedValue(undefined);
});

describe('removeLegacyLyricCache', () => {
    it('只删 1.0.0 缓存条目（摘要名的 .json / .none 普通文件），别的文件、子目录、目录本身都不碰', async () => {
        jest.mocked(readDir).mockResolvedValue([
            entry(`${HASH}.json`),
            entry(`${HASH}.none`),
            entry('晴天 - 周杰伦.mp3'),
            entry(`${HASH}.json.tmp`),
            entry(`${'b'.repeat(64)}.json`, false),
        ] as never);

        await removeLegacyLyricCache();

        expect(jest.mocked(unlink).mock.calls.map(call => call[0])).toEqual([
            `${DIR}/${HASH}.json`,
            `${DIR}/${HASH}.none`,
        ]);
    });

    it('旧目录不存在 / 读不了、单个文件删不掉：不抛错，其余照删', async () => {
        jest.mocked(readDir).mockRejectedValueOnce(new Error('ENOENT'));
        await expect(removeLegacyLyricCache()).resolves.toBeUndefined();

        jest.mocked(readDir).mockResolvedValue([
            entry(`${HASH}.json`),
            entry(`${HASH}.none`),
        ] as never);
        jest.mocked(unlink).mockRejectedValueOnce(new Error('EPERM'));
        await expect(removeLegacyLyricCache()).resolves.toBeUndefined();
        expect(unlink).toHaveBeenCalledTimes(2);
    });
});
