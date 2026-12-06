/**
 * 缓存条目的落盘形状：存归一后的插件协议对象（行级文本 + 结构化歌词），目录 cache-v3
 * 缓存的淘汰、负缓存、自定义歌词的用例在 fileStore.test.ts
 */
import {
    mkdir,
    readFile,
    stat,
    touch,
    unlink,
    writeFile,
} from '@dr.pogodin/react-native-fs';

import {
    readCachedLyric,
    readCustomLyric,
    writeCachedLyric,
} from './fileStore';

import type { MediaRef, RawLyric } from '@/types';

jest.mock('../../infra/paths', () => ({ lyricDir: '/base/lyric' }));
jest.mock('@dr.pogodin/react-native-fs', () => ({
    exists: jest.fn(async () => true),
    mkdir: jest.fn(),
    moveFile: jest.fn(),
    readDir: jest.fn(),
    readFile: jest.fn(),
    stat: jest.fn(),
    touch: jest.fn(),
    unlink: jest.fn(),
    writeFile: jest.fn(),
}));
jest.mock('./legacyCache', () => ({ removeLegacyLyricCache: async () => {} }));

const REF: MediaRef = { platform: 'demo', id: '1' };
/** 与 utils/media 的 golden test 同源；此处只需一个确定的文件名 */
const ENTRY =
    '/base/lyric/cache-v3/921f41020d8f180a755310cf2b26b151c8f473d315e0caaf9342e83baafe58b6.json';

const STRUCTURED: RawLyric = {
    rawLrc: '[00:01.00]Hello',
    translation: '[00:01.00]你好',
    romanization: '[00:01.00]hello',
    lines: [
        {
            start: 1000,
            end: 2000,
            original: [
                { start: 1000, end: 1400, text: 'Hel' },
                { start: 1400, text: 'lo' },
            ],
            voice: 'v1',
        },
        { start: 1500, original: '(ooh)', isBackground: true },
    ],
};

const mockReadFile = jest.mocked(readFile);
const mockWriteFile = jest.mocked(writeFile);
const mockUnlink = jest.mocked(unlink);

beforeEach(() => {
    jest.mocked(stat).mockResolvedValue({ mtime: new Date() } as never);
    jest.mocked(mkdir).mockResolvedValue(undefined as never);
    jest.mocked(touch).mockResolvedValue(undefined as never);
    mockReadFile.mockReset();
    mockWriteFile.mockReset().mockResolvedValue(undefined as never);
    mockUnlink.mockReset().mockResolvedValue(undefined as never);
});

describe('缓存升版到 cache-v3', () => {
    it('写入：整份协议对象原样 JSON 落到 cache-v3', async () => {
        await writeCachedLyric(REF, STRUCTURED);

        expect(mockWriteFile).toHaveBeenCalledTimes(1);
        expect(mockWriteFile.mock.calls[0]?.[0]).toBe(ENTRY);
        expect(JSON.parse(String(mockWriteFile.mock.calls[0]?.[1]))).toEqual(
            STRUCTURED,
        );
    });

    it('读取：只读 cache-v3；结构化歌词、音译都读得回来', async () => {
        mockReadFile.mockResolvedValue(JSON.stringify(STRUCTURED));

        await expect(readCachedLyric(REF)).resolves.toStrictEqual({
            kind: 'hit',
            lyric: STRUCTURED,
        });
        expect(mockReadFile.mock.calls.map(call => call[0])).toEqual([ENTRY]);
    });

    it('没有 rawLrc、只有 lines 的条目也是命中（协议允许省略 rawLrc）', async () => {
        const linesOnly = { lines: [{ start: 0, original: 'a' }] };
        mockReadFile.mockResolvedValue(JSON.stringify(linesOnly));

        await expect(readCachedLyric(REF)).resolves.toStrictEqual({
            kind: 'hit',
            lyric: linesOnly,
        });
    });

    it('读回的内容按不可信输入归一：坏掉的 lines 丢弃，其余字段照用', async () => {
        mockReadFile.mockResolvedValue(
            JSON.stringify({
                rawLrc: '[00:01.00]a',
                translation: 7,
                lines: [{ start: 'x', original: 'a' }],
                junk: true,
            }),
        );

        await expect(readCachedLyric(REF)).resolves.toStrictEqual({
            kind: 'hit',
            lyric: { rawLrc: '[00:01.00]a' },
        });
    });

    it.each(['{}', '[]', 'null', '"text"', '{"rawLrc":1,"lines":[]}'])(
        '一个认识的字段都没有（%s）→ 按损坏处理：清掉、重新取',
        async content => {
            mockReadFile.mockResolvedValue(content);

            await expect(readCachedLyric(REF)).resolves.toEqual({
                kind: 'absent',
            });
            expect(mockUnlink.mock.calls.map(call => call[0])).toEqual([ENTRY]);
        },
    );
});

describe('自定义歌词的落盘形状不变', () => {
    it('仍然只认行级文本：没有字符串 rawLrc 的文件算损坏，多余字段不读', async () => {
        mockReadFile.mockResolvedValueOnce(
            JSON.stringify({ lines: [{ start: 0, original: 'a' }] }),
        );
        // 正文损坏 → 去读备份；备份也没有
        jest.mocked(stat)
            .mockResolvedValueOnce({ mtime: new Date() } as never)
            .mockRejectedValueOnce(
                Object.assign(new Error('ENOENT'), { code: 'ENOENT' }),
            );
        await expect(readCustomLyric(REF)).resolves.toBeNull();

        mockReadFile.mockResolvedValueOnce(
            JSON.stringify({
                rawLrc: 'a',
                translation: '甲',
                romanization: 'A',
                lines: [{ start: 0, original: 'a' }],
            }),
        );
        await expect(readCustomLyric(REF)).resolves.toStrictEqual({
            rawLrc: 'a',
            translation: '甲',
        });
    });
});
