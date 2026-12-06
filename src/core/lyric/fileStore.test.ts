import {
    exists,
    mkdir,
    moveFile,
    readDir,
    readFile,
    stat,
    touch,
    unlink,
    writeFile,
} from '@dr.pogodin/react-native-fs';

import {
    deleteCustomLyric,
    pruneCustomLyricTemps,
    pruneLyricCache,
    readCachedLyric,
    readCustomLyric,
    writeCachedLyric,
    writeCachedMiss,
    writeCustomLyric,
} from './fileStore';

import type { MediaRef } from '@/types';

jest.mock('../../infra/paths', () => ({ lyricDir: '/base/lyric' }));
jest.mock('@dr.pogodin/react-native-fs', () => ({
    exists: jest.fn(),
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

const CUSTOM_DIR = '/base/lyric/custom';
const CACHE_DIR = '/base/lyric/cache-v3';

const mockExists = jest.mocked(exists);
const mockMkdir = jest.mocked(mkdir);
const mockMoveFile = jest.mocked(moveFile);
const mockReadDir = jest.mocked(readDir);
const mockReadFile = jest.mocked(readFile);
const mockStat = jest.mocked(stat);
const mockTouch = jest.mocked(touch);
const mockUnlink = jest.mocked(unlink);
const mockWriteFile = jest.mocked(writeFile);

const REF: MediaRef = { platform: 'demo', id: '1' };
const OTHER: MediaRef = { platform: 'demo', id: '2' };
/** 与 utils/media 的 golden test 同源；此处只需一个确定的文件名 */
const REF_NAME =
    '921f41020d8f180a755310cf2b26b151c8f473d315e0caaf9342e83baafe58b6.json';

/** 取第 call 次调用的第 index 个参数并字符串化；越界回空串，让断言失败而不是类型报错 */
function argAt(calls: unknown[][], call: number, index: number): string {
    return String(calls[call]?.[index] ?? '');
}

/** 所有写入过的路径 */
function written(): string[] {
    return mockWriteFile.mock.calls.map((_call, index) =>
        argAt(mockWriteFile.mock.calls, index, 0),
    );
}

/** 所有删除过的路径 */
function unlinked(): string[] {
    return mockUnlink.mock.calls.map((_call, index) =>
        argAt(mockUnlink.mock.calls, index, 0),
    );
}

type DirEntries = Awaited<ReturnType<typeof readDir>>;

function fileEntry(name: string, mtimeMs: number) {
    return {
        name,
        mtime: new Date(mtimeMs),
        isFile: () => true,
        isDirectory: () => false,
    };
}

/** 名字碰巧匹配的目录：RNFS 的 unlink 对目录是递归删除，必须被挡住 */
function dirEntryNamedLikeFile(name: string) {
    return {
        name,
        mtime: new Date(0),
        isFile: () => false,
        isDirectory: () => true,
    };
}

function asEntries(items: { name: string }[]): DirEntries {
    return items as unknown as DirEntries;
}

function statWithMtime(msAgo: number): Awaited<ReturnType<typeof stat>> {
    return {
        mtime: new Date(Date.now() - msAgo),
    } as unknown as Awaited<ReturnType<typeof stat>>;
}

/** RNFS 风格的「不存在」错误 */
function notFound(): Error {
    return Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
}

/** stat 跟随 exists 桩：存在就回指定 mtime，不存在按 ENOENT 失败 */
function statFollowingExists(msAgo = 0): void {
    mockStat.mockImplementation(async path => {
        if (await mockExists(path)) {
            return statWithMtime(msAgo);
        }
        throw notFound();
    });
}

beforeEach(() => {
    jest.resetAllMocks();
    mockExists.mockResolvedValue(true);
    mockMkdir.mockResolvedValue(undefined);
    mockUnlink.mockResolvedValue(undefined);
    mockWriteFile.mockResolvedValue(undefined);
    mockMoveFile.mockResolvedValue(undefined);
    mockTouch.mockResolvedValue(undefined);
    mockReadDir.mockResolvedValue(asEntries([]));
    statFollowingExists();
});

describe('自定义歌词', () => {
    it('读回正文与译文', async () => {
        mockReadFile.mockResolvedValue(
            JSON.stringify({ rawLrc: 'a', translation: 'b' }),
        );

        await expect(readCustomLyric(REF)).resolves.toEqual({
            rawLrc: 'a',
            translation: 'b',
        });
    });

    it('文件不存在时返回 null', async () => {
        mockExists.mockResolvedValue(false);

        await expect(readCustomLyric(REF)).resolves.toBeNull();
        expect(mockReadFile).not.toHaveBeenCalled();
    });

    it('内容损坏只当没有，不把异常抛给取词链', async () => {
        mockReadFile.mockResolvedValue('{ 不是 json');

        await expect(readCustomLyric(REF)).resolves.toBeNull();
    });

    it('形状不对（缺 rawLrc）同样当没有', async () => {
        mockReadFile.mockResolvedValue(JSON.stringify({ translation: 'b' }));

        await expect(readCustomLyric(REF)).resolves.toBeNull();
    });

    it('删除是 best-effort，删不掉也不抛', async () => {
        mockUnlink.mockRejectedValue(new Error('locked'));

        await expect(deleteCustomLyric(REF)).resolves.toBeUndefined();
    });
});

/** 排空微任务与已排队的文件操作 */
const flushPromises = () => new Promise(resolve => setTimeout(resolve, 0));

/**
 * 内存文件系统：moveFile 默认按 iOS 语义（目的已存在即失败）；可按调用序号注入故障，
 * 或模拟 Android 改名失败后退化为复制、中途失败把目标截断（源文件保留）
 * 断言看的是落盘结果，而不是调用了哪些函数
 */
describe('自定义歌词覆盖保存（内存文件系统）', () => {
    const DEST = `${CUSTOM_DIR}/${REF_NAME}`;
    const BAK = `${DEST}.bak`;
    const lrc = (rawLrc: string) => JSON.stringify({ rawLrc });
    let files: Map<string, string>;
    let moveCalls: number;
    let failMoveAt: Set<number>;
    /** 在这些序号上模拟「复制式移动中途失败」：目标被写成半截，源保留，然后抛错 */
    let truncateMoveAt: Set<number>;
    /** 读这些路径时 I/O 出错（文件在，只是此刻读不到） */
    let unreadable: Set<string>;
    /** 读这些路径时挂起，直到用例手动放行 */
    let heldReads: Map<string, () => void>;
    /** stat 这些路径时出非「不存在」的错误 */
    let statFails: Set<string>;
    /** exists 对这些路径误报 false（文件其实还在） */
    let existsLies: Set<string>;

    beforeEach(() => {
        files = new Map([[DEST, lrc('old')]]);
        moveCalls = 0;
        failMoveAt = new Set();
        truncateMoveAt = new Set();
        unreadable = new Set();
        statFails = new Set();
        existsLies = new Set();
        heldReads = new Map();
        mockExists.mockImplementation(
            async path => files.has(path) && !existsLies.has(path),
        );
        mockStat.mockImplementation(async path => {
            if (statFails.has(path)) {
                throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
            }
            if (!files.has(path)) {
                throw notFound();
            }
            return statWithMtime(0);
        });
        mockReadFile.mockImplementation(async path => {
            if (unreadable.has(path)) {
                throw new Error('EIO');
            }
            // 先取内容再挂起：模拟「已经读到内容、结果还没交回」
            const content = files.get(path);
            if (heldReads.has(path)) {
                await new Promise<void>(release =>
                    heldReads.set(path, release),
                );
            }
            if (content === undefined) {
                throw notFound();
            }
            return content;
        });
        mockWriteFile.mockImplementation(async (path, content) => {
            files.set(path, content);
        });
        mockUnlink.mockImplementation(async path => {
            files.delete(path);
        });
        mockMoveFile.mockImplementation(async (from, to) => {
            moveCalls++;
            if (failMoveAt.has(moveCalls)) {
                throw new Error(`io at move #${moveCalls}`);
            }
            const content = files.get(from);
            if (truncateMoveAt.has(moveCalls)) {
                files.set(to, (content ?? '').slice(0, 5));
                throw new Error(`copy interrupted at move #${moveCalls}`);
            }
            if (content === undefined || files.has(to)) {
                throw new Error('move refused');
            }
            files.delete(from);
            files.set(to, content);
        });
    });

    /** 盘上的文件名（相对 custom/），排序后便于断言 */
    function names(): string[] {
        return [...files.keys()]
            .map(path => path.slice(CUSTOM_DIR.length + 1))
            .sort();
    }

    it('正常覆盖：旧正文换到备份、新稿就位并校验后删备份，只留新稿', async () => {
        await writeCustomLyric(REF, { rawLrc: 'new' });

        expect(await readCustomLyric(REF)).toEqual({ rawLrc: 'new' });
        expect(names()).toEqual([REF_NAME]);
    });

    it('首次保存（没有旧正文）', async () => {
        files.clear();

        await writeCustomLyric(REF, { rawLrc: 'new' });

        expect(files.get(DEST)).toBe(lrc('new'));
    });

    it('每次写入各用一份临时文件，不同歌不撞名', async () => {
        await writeCustomLyric(REF, { rawLrc: 'a' });
        await writeCustomLyric(REF, { rawLrc: 'b' });
        await writeCustomLyric(OTHER, { rawLrc: 'c' });

        const temps = written();
        expect(new Set(temps).size).toBe(3);
        expect(temps.every(path => path.endsWith('.writing'))).toBe(true);
    });

    it('写临时文件失败：正文不动，临时文件清掉', async () => {
        mockWriteFile.mockRejectedValueOnce(new Error('boom'));

        await expect(writeCustomLyric(REF, { rawLrc: 'new' })).rejects.toThrow(
            'boom',
        );

        expect(names()).toEqual([REF_NAME]);
        expect(files.get(DEST)).toBe(lrc('old'));
    });

    it('旧正文换到备份失败：正文原位不动，临时文件清掉', async () => {
        failMoveAt.add(1);

        await expect(
            writeCustomLyric(REF, { rawLrc: 'new' }),
        ).rejects.toThrow();

        expect(await readCustomLyric(REF)).toEqual({ rawLrc: 'old' });
        expect(names()).toEqual([REF_NAME]);
    });

    it('新稿就位失败：读取返回备份内容但不自动写回，下次保存照常替换', async () => {
        failMoveAt.add(2);

        await expect(
            writeCustomLyric(REF, { rawLrc: 'new' }),
        ).rejects.toThrow();
        expect(files.has(DEST)).toBe(false);
        expect(files.get(BAK)).toBe(lrc('old'));

        expect(await readCustomLyric(REF)).toEqual({ rawLrc: 'old' });
        await flushPromises();
        expect(files.has(DEST)).toBe(false);
        expect(files.get(BAK)).toBe(lrc('old'));

        await writeCustomLyric(REF, { rawLrc: 'newer' });
        expect(files.get(DEST)).toBe(lrc('newer'));
        expect(files.has(BAK)).toBe(false);
    });

    it('新稿就位时复制被截断：半截正文不算数，读取回退到备份', async () => {
        truncateMoveAt.add(2);

        await expect(
            writeCustomLyric(REF, { rawLrc: 'new' }),
        ).rejects.toThrow();
        expect(files.get(DEST)).toBe(lrc('new').slice(0, 5));
        expect(files.get(BAK)).toBe(lrc('old'));

        expect(await readCustomLyric(REF)).toEqual({ rawLrc: 'old' });
    });

    it('正文已被截断时再保存又失败：半截正文不会顶替备份里的旧稿', async () => {
        files.set(DEST, '{"raw');
        files.set(BAK, lrc('old'));
        failMoveAt.add(1);

        await expect(
            writeCustomLyric(REF, { rawLrc: 'new' }),
        ).rejects.toThrow();

        expect(files.get(BAK)).toBe(lrc('old'));
        expect(await readCustomLyric(REF)).toEqual({ rawLrc: 'old' });
    });

    it('正文已被截断时再保存成功：新稿就位后才删备份', async () => {
        files.set(DEST, '{"raw');
        files.set(BAK, lrc('old'));

        await writeCustomLyric(REF, { rawLrc: 'new' });

        expect(names()).toEqual([REF_NAME]);
        expect(await readCustomLyric(REF)).toEqual({ rawLrc: 'new' });
    });

    it('上次失败只剩备份，再保存又失败：备份不删，仍能读回旧稿', async () => {
        failMoveAt.add(2);
        await expect(
            writeCustomLyric(REF, { rawLrc: 'new' }),
        ).rejects.toThrow();

        failMoveAt.add(3);
        await expect(
            writeCustomLyric(REF, { rawLrc: 'newer' }),
        ).rejects.toThrow();

        expect(files.get(BAK)).toBe(lrc('old'));
        expect(await readCustomLyric(REF)).toEqual({ rawLrc: 'old' });
    });

    it('上次失败只剩备份，再保存成功：新稿落地，备份清掉', async () => {
        failMoveAt.add(2);
        await expect(
            writeCustomLyric(REF, { rawLrc: 'new' }),
        ).rejects.toThrow();

        await writeCustomLyric(REF, { rawLrc: 'newer' });

        expect(await readCustomLyric(REF)).toEqual({ rawLrc: 'newer' });
        expect(files.has(BAK)).toBe(false);
    });

    it('正文此刻读不到：不回退备份、不写回，两份原样保留', async () => {
        files.set(BAK, lrc('older'));
        unreadable.add(DEST);

        expect(await readCustomLyric(REF)).toBeNull();
        await flushPromises();

        expect(files.get(DEST)).toBe(lrc('old'));
        expect(files.get(BAK)).toBe(lrc('older'));
        expect(mockMoveFile).not.toHaveBeenCalled();
    });

    it('保存时正文读不到：中止交换，正文与备份都不动，临时文件清掉', async () => {
        files.set(BAK, lrc('older'));
        unreadable.add(DEST);

        await expect(
            writeCustomLyric(REF, { rawLrc: 'new' }),
        ).rejects.toThrow();

        expect(names()).toEqual([`${REF_NAME}`, `${REF_NAME}.bak`]);
        expect(files.get(DEST)).toBe(lrc('old'));
        expect(mockMoveFile).not.toHaveBeenCalled();
    });

    it('读备份期间歌词被删除：读取不会把旧稿写回磁盘', async () => {
        files.delete(DEST);
        files.set(BAK, lrc('old'));
        heldReads.set(BAK, () => undefined);

        const reading = readCustomLyric(REF);
        await flushPromises();
        await deleteCustomLyric(REF); // 读备份期间用户删除了这首的自定义歌词
        heldReads.get(BAK)?.();
        heldReads.delete(BAK);
        await reading;
        await flushPromises();

        expect(names()).toEqual([]);
    });

    it('exists 误报不存在但 stat 能确认（iOS 语义）：照常读到正文，不回退备份', async () => {
        files.set(BAK, lrc('older'));
        existsLies.add(DEST);

        expect(await readCustomLyric(REF)).toEqual({ rawLrc: 'old' });
        await flushPromises();
        expect(files.get(DEST)).toBe(lrc('old'));
        expect(files.get(BAK)).toBe(lrc('older'));
    });

    it('exists 误报不存在但 stat 能确认（iOS 语义）：保存仍先把旧正文换到备份', async () => {
        existsLies.add(DEST);
        failMoveAt.add(2); // 新稿就位失败

        await expect(
            writeCustomLyric(REF, { rawLrc: 'new' }),
        ).rejects.toThrow();

        expect(files.get(BAK)).toBe(lrc('old'));
    });

    it('stat 出非「不存在」的错误：按读不到处理，不回退备份', async () => {
        files.set(BAK, lrc('older'));
        statFails.add(DEST);

        expect(await readCustomLyric(REF)).toBeNull();
        await flushPromises();
        expect(files.get(DEST)).toBe(lrc('old'));
        expect(mockMoveFile).not.toHaveBeenCalled();
    });

    it('stat 成功但打开失败被映射为 ENOENT（Android RNFS）：按读不到处理，不回退、不改动文件', async () => {
        files.set(BAK, lrc('older'));
        const read = mockReadFile.getMockImplementation();
        mockReadFile.mockImplementation(async (path, ...rest) => {
            if (path === DEST) {
                throw Object.assign(new Error('open failed'), {
                    code: 'ENOENT',
                });
            }
            return read!(path, ...rest);
        });

        expect(await readCustomLyric(REF)).toBeNull();
        await flushPromises();
        expect(files.get(DEST)).toBe(lrc('old'));
        expect(files.get(BAK)).toBe(lrc('older'));
        expect(mockMoveFile).not.toHaveBeenCalled();
    });

    it('删除时连同残留备份一起删，读取不会把它找回来', async () => {
        files.set(BAK, lrc('stale'));

        await deleteCustomLyric(REF);

        expect(await readCustomLyric(REF)).toBeNull();
    });

    it('并发保存同一首：按顺序替换，最后一份胜出，不留中间文件', async () => {
        await Promise.all([
            writeCustomLyric(REF, { rawLrc: 'first' }),
            writeCustomLyric(REF, { rawLrc: 'second' }),
        ]);

        expect(await readCustomLyric(REF)).toEqual({ rawLrc: 'second' });
        expect(names()).toEqual([REF_NAME]);
    });

    it('前一次保存失败不阻塞后一次', async () => {
        failMoveAt.add(1);

        const first = writeCustomLyric(REF, { rawLrc: 'first' });
        const second = writeCustomLyric(REF, { rawLrc: 'second' });

        await expect(first).rejects.toThrow();
        await expect(second).resolves.toBeUndefined();
        expect(await readCustomLyric(REF)).toEqual({ rawLrc: 'second' });
    });
});

describe('自定义歌词临时文件清理', () => {
    it('只清超时的 .writing，正在写的、备份和正文都不碰', async () => {
        const now = Date.now();
        const stale = `${REF_NAME}.abc1.writing`;
        const fresh = `${REF_NAME}.abc2.writing`;
        mockReadDir.mockResolvedValue(
            asEntries([
                fileEntry(stale, now - 2 * 60 * 60 * 1000),
                fileEntry(fresh, now),
                fileEntry(`${REF_NAME}.bak`, 0),
                fileEntry(REF_NAME, 0),
                dirEntryNamedLikeFile(`${REF_NAME}.abc3.writing`),
            ]),
        );

        await pruneCustomLyricTemps();

        expect(unlinked()).toEqual([`${CUSTOM_DIR}/${stale}`]);
    });

    it('目录不存在时安静返回', async () => {
        mockReadDir.mockRejectedValue(new Error('ENOENT'));

        await expect(pruneCustomLyricTemps()).resolves.toBeUndefined();
    });
});

describe('缓存', () => {
    it('命中时 touch mtime，让淘汰按「最后使用」而不是「写入时间」排序', async () => {
        mockReadFile.mockResolvedValue(JSON.stringify({ rawLrc: 'a' }));

        await expect(readCachedLyric(REF)).resolves.toEqual({
            kind: 'hit',
            lyric: { rawLrc: 'a' },
        });
        expect(mockTouch).toHaveBeenCalledTimes(1);
        expect(argAt(mockTouch.mock.calls, 0, 0)).toBe(
            `${CACHE_DIR}/${REF_NAME}`,
        );
    });

    it('没有正文也没有标记时是 absent', async () => {
        mockExists.mockResolvedValue(false);

        await expect(readCachedLyric(REF)).resolves.toEqual({
            kind: 'absent',
        });
    });

    it('正文损坏时清掉它并返回 absent，不去看负缓存标记', async () => {
        mockReadFile.mockResolvedValue('坏的');
        // 若误去看标记，这个未过期的标记会让结果变成 none
        statFollowingExists(1000);

        await expect(readCachedLyric(REF)).resolves.toEqual({
            kind: 'absent',
        });
        expect(unlinked()).toEqual([`${CACHE_DIR}/${REF_NAME}`]);
    });

    it('负缓存未过期时是 none，省下这次请求', async () => {
        // 正文不存在、标记存在且是刚写的
        mockExists.mockImplementation(async path =>
            String(path).endsWith('.none'),
        );
        statFollowingExists(1000);

        await expect(readCachedLyric(REF)).resolves.toEqual({ kind: 'none' });
    });

    it('负缓存过期后退回 absent 并清掉标记，让插件有机会重试', async () => {
        mockExists.mockImplementation(async path =>
            String(path).endsWith('.none'),
        );
        statFollowingExists(25 * 60 * 60 * 1000);

        await expect(readCachedLyric(REF)).resolves.toEqual({
            kind: 'absent',
        });
        expect(unlinked().some(path => path.endsWith('.none'))).toBe(true);
    });

    it('写入正文时清掉负缓存标记，保持正负两态互斥', async () => {
        await writeCachedLyric(REF, { rawLrc: 'a' });

        expect(unlinked().some(path => path.endsWith('.none'))).toBe(true);
    });

    it('记负缓存时清掉正文，保持正负两态互斥', async () => {
        await writeCachedMiss(REF);

        expect(argAt(mockWriteFile.mock.calls, 0, 0).endsWith('.none')).toBe(
            true,
        );
        expect(argAt(mockWriteFile.mock.calls, 0, 1)).toBe('');
        expect(unlinked()).toEqual([`${CACHE_DIR}/${REF_NAME}`]);
    });

    it('记负缓存失败不抛：下次多请求一次而已，不该打断取词', async () => {
        mockWriteFile.mockRejectedValue(new Error('disk full'));

        await expect(writeCachedMiss(REF)).resolves.toBeUndefined();
    });

    it('建目录失败同样不抛（首次运行且存储不可用）', async () => {
        mockMkdir.mockRejectedValue(new Error('no space'));

        await expect(writeCachedMiss(REF)).resolves.toBeUndefined();
        expect(mockWriteFile).not.toHaveBeenCalled();
    });
});

describe('备份策略（iOS）', () => {
    /**
     * 排除属性只能随 mkdir 设置。若 ensureDir 加了 exists 守卫，
     * 目录已存在时就跳过 mkdir、属性永远补不上——这条断言锁住「无条件 mkdir」
     */
    it('目录已存在也照样 mkdir，让属性能自愈', async () => {
        mockExists.mockResolvedValue(true);

        await writeCachedLyric(REF, { rawLrc: 'a' });

        expect(mockMkdir).toHaveBeenCalledTimes(1);
    });

    it('cache 排除备份：这些词能重新取回，不该占用户的 iCloud 空间', async () => {
        await writeCachedLyric(REF, { rawLrc: 'a' });

        expect(mockMkdir).toHaveBeenCalledWith(CACHE_DIR, {
            NSURLIsExcludedFromBackupKey: true,
        });
    });

    it('custom 留在备份内：手工编辑的词不可再生，正好由系统备份兜住', async () => {
        // 这里只看建目录的参数；默认桩读不回有效正文，保存本身会失败
        await writeCustomLyric(REF, { rawLrc: 'a' }).catch(() => undefined);

        expect(mockMkdir).toHaveBeenCalledWith(CUSTOM_DIR, {
            NSURLIsExcludedFromBackupKey: false,
        });
    });
});

describe('淘汰', () => {
    it('未超上限时一个都不删', async () => {
        mockReadDir.mockResolvedValue(
            asEntries(
                Array.from({ length: 10 }, (_unused, i) =>
                    fileEntry(`${'0'.repeat(63)}${i}.json`, i),
                ),
            ),
        );

        await pruneLyricCache();

        expect(mockUnlink).not.toHaveBeenCalled();
    });

    it('超上限时按 mtime 最旧优先清到留存线以下', async () => {
        // 5001 条：上限 5000、留存 4000，应删掉最旧的 1001 条
        const entries = Array.from({ length: 5001 }, (_unused, i) =>
            fileEntry(`${i.toString(16).padStart(64, '0')}.json`, i),
        );
        const oldest = entries[0]?.name ?? '';
        const newest = entries.at(-1)?.name ?? '';
        mockReadDir.mockResolvedValue(asEntries(entries));

        await pruneLyricCache();

        expect(mockUnlink).toHaveBeenCalledTimes(1001);
        const deleted = unlinked();
        expect(deleted[0]).toBe(`${CACHE_DIR}/${oldest}`);
        expect(deleted).not.toContain(`${CACHE_DIR}/${newest}`);
    });

    it('名字碰巧匹配的目录不删：RNFS 的 unlink 对目录是递归删除', async () => {
        const entries = [
            ...Array.from({ length: 5001 }, (_unused, i) =>
                fileEntry(`${i.toString(16).padStart(64, '0')}.json`, i + 1),
            ),
            dirEntryNamedLikeFile(`${'f'.repeat(64)}.json`),
        ];
        mockReadDir.mockResolvedValue(asEntries(entries));

        await pruneLyricCache();

        expect(unlinked()).not.toContain(`${CACHE_DIR}/${'f'.repeat(64)}.json`);
    });

    it('目录还不存在时安静返回', async () => {
        mockReadDir.mockRejectedValue(new Error('ENOENT'));

        await expect(pruneLyricCache()).resolves.toBeUndefined();
    });
});
