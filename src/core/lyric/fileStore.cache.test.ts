/**
 * 缓存条目的落盘形状：存归一后的插件协议对象（行级文本 + 结构化歌词），目录 cache-v3
 * 按总字节数淘汰的用例也在这里；按条数淘汰、负缓存、自定义歌词的用例在 fileStore.test.ts
 */
import {
    mkdir,
    readDir,
    readFile,
    stat,
    touch,
    unlink,
    writeFile,
} from '@dr.pogodin/react-native-fs';

import {
    pruneLyricCache,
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

describe('淘汰：总字节数预算（64 MB）', () => {
    const MB = 1024 * 1024;
    const CACHE = '/base/lyric/cache-v3';
    const mockReadDir = jest.mocked(readDir);

    /** 第 order 新的条目：order 越大 mtime 越新 */
    function entry(order: number, size: unknown) {
        return {
            name: `${order.toString(16).padStart(64, '0')}.json`,
            mtime: new Date(order * 1000),
            size,
            isFile: () => true,
            isDirectory: () => false,
        };
    }

    /** 喂给 readDir 一批条目，跑一次淘汰，返回被删掉的是第几号 */
    async function pruned(entries: ReturnType<typeof entry>[]) {
        mockReadDir.mockResolvedValue(entries as never);
        await pruneLyricCache();
        return mockUnlink.mock.calls.map(([path]) =>
            parseInt(String(path).slice(CACHE.length + 1, -'.json'.length), 16),
        );
    }

    it('条数远没到上限，总字节数超了也要删：从最新的往旧的累加，超出的那条和更旧的都删', async () => {
        // 新 → 旧：30 + 30 = 60 MB 留下，再加 30 就超了
        const deleted = await pruned([
            entry(1, 30 * MB),
            entry(4, 30 * MB),
            entry(2, 30 * MB),
            entry(3, 30 * MB),
        ]);

        expect(deleted).toEqual([1, 2]);
    });

    it('正好 64 MB 不算超', async () => {
        expect(await pruned([entry(1, 32 * MB), entry(2, 32 * MB)])).toEqual(
            [],
        );
        mockUnlink.mockClear();
        expect(
            await pruned([entry(1, 32 * MB + 1), entry(2, 32 * MB)]),
        ).toEqual([1]);
    });

    it('旧条目很小也不越过超出的那条留下：淘汰线之后的都是更久没用的', async () => {
        const deleted = await pruned([
            entry(1, 1),
            entry(2, 40 * MB),
            entry(3, 40 * MB),
        ]);

        expect(deleted).toEqual([1, 2]);
    });

    it('单条自身就超过预算：只删它，不连累其他条目（哪怕它是最新的）', async () => {
        expect(
            await pruned([
                entry(1, 10 * MB),
                entry(2, 10 * MB),
                entry(3, 65 * MB),
            ]),
        ).toEqual([3]);
        mockUnlink.mockClear();
        // 夹在中间的超大条目不占预算：30 + 30 留下，再往旧的才超
        expect(
            await pruned([
                entry(1, 30 * MB),
                entry(2, 30 * MB),
                entry(3, 100 * MB),
                entry(4, 30 * MB),
            ]),
        ).toEqual([1, 3]);
    });

    it('大小读不到 / 不是正数的条目按 0 字节算，不会因此被删', async () => {
        const deleted = await pruned([
            entry(1, undefined),
            entry(2, NaN),
            entry(3, -5),
            entry(4, '9999999999'),
            entry(5, 10 * MB),
        ]);

        expect(deleted).toEqual([]);
    });

    it('条数与字节数两道上限同时生效：哪道更紧按哪道', async () => {
        // 5001 条、每条 32 KB：按条数留 4000 条是 125 MB，按字节只留得下 2048 条
        const KB32 = 32 * 1024;
        const deleted = await pruned(
            Array.from({ length: 5001 }, (_unused, i) => entry(i, KB32)),
        );

        expect(deleted).toHaveLength(5001 - 2048);
        expect(deleted[0]).toBe(0);
        expect(Math.max(...deleted)).toBe(5001 - 2048 - 1);
    });
});
