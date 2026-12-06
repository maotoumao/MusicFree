/**
 * 歌词文本的文件仓库（RNFS）
 *
 * 分两区：`custom/` 是用户手工编辑的词，不可再生故持久保留、不参与淘汰；
 * `cache-v3/` 是插件默认词与关联来源的词，都能重新取回，故按近似 LRU 淘汰
 *
 * 文本不进 MMKV：侧表是「一个 key 一个 JSON blob」，把几 KB 歌词塞进去会让改任何字段
 * （扫描写 localPath、拖一下偏移滑杆）都把整份文本重新序列化 append 一遍
 *
 * 两区的写入策略按「毁了要不要紧」分开：缓存区直接覆写，写坏了下次重取即可；
 * custom/ 不可再生，故每次写独立的临时文件、经备份交换替换，新稿确认有效之前旧稿始终可从备份读回
 */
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

import { lyricDir } from '@/infra/paths';
import { mediaHash } from '@/utils/media';

import { removeLegacyLyricCache } from './legacyCache';
import { normalizeRawLyric } from './structured';

import type { LyricText } from './types';
import type { MediaRef, RawLyric } from '@/types';

/** 用户手工编辑的词：持久，不淘汰 */
const CUSTOM_DIR = `${lyricDir}/custom`;
/**
 * 插件词与关联来源的词：可重新取回，按近似 LRU 淘汰
 * 存的是归一后的插件协议对象（行级文本，以及有的话结构化歌词），读出后再解析
 * 目录名带版本：存的内容或取词口径变了、旧条目得重新取时换目录，
 * 旧目录里的条目在启动淘汰时删掉（历次原因见 legacyCache）
 */
const CACHE_DIR = `${lyricDir}/cache-v3`;

/** 缓存条数上限 */
const CACHE_MAX_ENTRIES = 5000;
/**
 * 缓存总字节数上限：只按条数封不住
 * 行级歌词一条几 KB，带逐字时间的结构化歌词一条约几十 KB（实测一首约 56 KB），5000 条逐字歌词约 280 MB
 */
const CACHE_MAX_BYTES = 64 * 1024 * 1024;
/** 超限时一次清到上限的这个比例，留出余量避免刚清完又超限 */
const CACHE_PRUNE_TARGET_RATIO = 0.8;
/**
 * 负缓存有效期：插件明确说「这首没词」时记一笔，省下每次播放的白请求
 * 不能长期有效——插件是不可信代码，可能把网络错误吞掉返回空，一天后重试兜住这种误判
 */
const NEGATIVE_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * 缓存查询结果
 * hit=有词；none=插件明确说过没词且未过期；absent=没缓存过、已过期或内容损坏
 */
export type CacheLookup =
    | { kind: 'hit'; lyric: RawLyric }
    | { kind: 'none' }
    | { kind: 'absent' };

/** 正文文件名：64 位十六进制摘要 + .json */
const TEXT_NAME = /^[0-9a-f]{64}\.json$/;
/** 负缓存标记名：同名摘要 + .none，内容为空、只用 mtime 记时间 */
const MARKER_NAME = /^[0-9a-f]{64}\.none$/;
/** 自定义歌词落盘时的中转名后缀：每次写入各用一份，写完再 move 到目的名 */
const TEMP_SUFFIX = '.writing';
/** 临时文件名：正文名 + 本次写入序号 + 中转后缀 */
const TEMP_NAME = /^[0-9a-f]{64}\.json\.[0-9a-z]+\.writing$/;
/** 超过这个时长的临时文件视为中断残留，可以清掉；远大于一次写入的耗时 */
const TEMP_STALE_MS = 60 * 60 * 1000;
/**
 * 替换期间旧稿暂放的名字；新正文校验有效后才删
 * 替换中途失败或进程退出可能只剩它：读取时正文无效就回退到它
 */
const BACKUP_SUFFIX = '.bak';

/** 同一首歌的覆盖保存按到达顺序串行：替换要挪动旧稿，交错执行会挪走对方的文件 */
const customWrites = new Map<string, Promise<void>>();
/** 临时文件名的进程内序号，配合时间戳保证每次写入不撞名 */
let tempSeq = 0;

// —— 自定义歌词 ——

/**
 * 读某首歌的自定义歌词；没有或文件损坏返回 null
 * 正文缺失或损坏（替换中途失败 / 进程退出 / 复制式移动被截断）而备份有效时返回备份内容，但不自动写回正文名：
 * Android 上「缺失」只能靠 File.exists 判断，读不到也可能被当成缺失，自动写回会拿旧稿覆盖仍在的新稿。
 * 备份留到用户下一次保存时由交换协议处理；正文此刻读不到（unreadable）时不回退
 */
export async function readCustomLyric(
    ref: MediaRef,
): Promise<LyricText | null> {
    const dest = `${CUSTOM_DIR}/${mediaHash(ref)}.json`;
    const result = await readText(dest);
    if (result.status === 'ok') {
        return result.value;
    }
    if (result.status === 'unreadable') {
        return null;
    }
    const backup = await readText(`${dest}${BACKUP_SUFFIX}`);
    return backup.status === 'ok' ? backup.value : null;
}

/** 写某首歌的自定义歌词（覆盖已有）；写失败抛出，由调用方决定是否提示 */
export function writeCustomLyric(
    ref: MediaRef,
    text: LyricText,
): Promise<void> {
    const dest = `${CUSTOM_DIR}/${mediaHash(ref)}.json`;
    return enqueueCustomWrite(dest, () => replaceCustomLyric(dest, text));
}

/** 同一首歌的自定义歌词文件操作按到达顺序串行；前一个失败不阻塞后一个 */
function enqueueCustomWrite(
    dest: string,
    op: () => Promise<void>,
): Promise<void> {
    const previous = customWrites.get(dest) ?? Promise.resolve();
    const run = previous.then(op);
    const settled = run.catch(() => undefined);
    customWrites.set(dest, settled);
    settled.then(() => {
        if (customWrites.get(dest) === settled) {
            customWrites.delete(dest);
        }
    });
    return run;
}

/**
 * 用新稿替换正文：「有效旧正文改名为备份 → 临时文件改名为正文 → 校验新正文 → 删备份」
 * 不对已存在的正文做移动覆盖：Android 的 moveFile 在改名失败时会退化为打开目标复制，中途失败会截断正文
 * 新正文确认有效之前，任何路径都不删备份；读取时正文无效就回退到备份
 */
async function replaceCustomLyric(
    dest: string,
    text: LyricText,
): Promise<void> {
    const temp = `${dest}.${Date.now().toString(36)}${(tempSeq++).toString(
        36,
    )}${TEMP_SUFFIX}`;
    const backup = `${dest}${BACKUP_SUFFIX}`;
    await ensureDir(CUSTOM_DIR);
    try {
        await writeFile(temp, JSON.stringify(text), 'utf8');
        const current = await readText(dest);
        if (current.status === 'unreadable') {
            // 读不到正文就不知道它是否完好：中止交换，原件不动
            throw new Error('custom lyric unreadable');
        }
        if (current.status === 'ok') {
            // 正文有效：已有的备份只会更旧，换成这份
            await removeQuietly(backup);
            await moveFile(dest, backup);
        } else if (current.status === 'corrupt') {
            // 损坏的正文没有保留价值；备份（若有）原样留着，可能是唯一的旧稿
            await unlink(dest);
        }
        await moveFile(temp, dest);
        if ((await readText(dest)).status !== 'ok') {
            throw new Error('custom lyric verification failed');
        }
    } catch (error) {
        // 新正文没有确认有效：备份原样保留，读取会回退到它；临时文件清掉（清不掉的残留启动时按时限清理）
        await removeQuietly(temp);
        throw error;
    }
    await removeQuietly(backup);
}

/** best-effort 删除某首歌的自定义歌词（连同可能残留的备份，免得读取时回退把它找回来） */
export function deleteCustomLyric(ref: MediaRef): Promise<void> {
    const dest = `${CUSTOM_DIR}/${mediaHash(ref)}.json`;
    return enqueueCustomWrite(dest, async () => {
        await removeQuietly(dest);
        await removeQuietly(`${dest}${BACKUP_SUFFIX}`);
    });
}

// —— 缓存 ——

/**
 * 查某个身份的歌词缓存
 * 命中时 touch mtime，使 mtime 表示「最后使用时间」——淘汰按最旧优先才等于近似 LRU；
 * 用写入时间排序会把「常听但很久以前缓存的歌」当成最冷的先淘汰
 */
export async function readCachedLyric(ref: MediaRef): Promise<CacheLookup> {
    const hash = mediaHash(ref);
    const textPath = `${CACHE_DIR}/${hash}.json`;
    const result = await readStored(textPath, decodeCachedLyric);
    if (result.status === 'ok') {
        await touch(textPath, new Date()).catch(() => undefined);
        return { kind: 'hit', lyric: result.value };
    }
    if (result.status === 'corrupt') {
        // 正文写坏了就地清掉，让下次取词重新拉；不去看负缓存标记——
        // 「这条正文坏了」和「插件说过没词」是两回事，混用会把损坏当成没词
        await removeQuietly(textPath);
        return { kind: 'absent' };
    }
    const markerPath = `${CACHE_DIR}/${hash}.none`;
    const markedAt = await mtimeOf(markerPath);
    if (markedAt === null) {
        return { kind: 'absent' };
    }
    if (Date.now() - markedAt >= NEGATIVE_TTL_MS) {
        // 过期即视作没缓存过，顺手清掉标记；清不掉也无妨，下次重新判过期
        await removeQuietly(markerPath);
        return { kind: 'absent' };
    }
    return { kind: 'none' };
}

/** 写入某个身份的歌词缓存；同时清掉负缓存标记，保持正负两态互斥 */
export async function writeCachedLyric(
    ref: MediaRef,
    lyric: RawLyric,
): Promise<void> {
    const hash = mediaHash(ref);
    await ensureDir(CACHE_DIR);
    await writeFile(`${CACHE_DIR}/${hash}.json`, JSON.stringify(lyric), 'utf8');
    await removeQuietly(`${CACHE_DIR}/${hash}.none`);
}

/**
 * 记一笔「这个身份没有歌词」；同时清掉可能存在的正文，保持正负两态互斥
 * 只在插件**成功返回但解析不出行**时调用——插件不存在、插件不支持取词、取词抛错
 * 都不该记：前两者装回或换插件就有了，后者是暂时故障，记下来等于把一次失败变成长期无词
 *
 * 整体 best-effort：记不上负缓存只是下次多请求一次，不值得打断取词
 */
export async function writeCachedMiss(ref: MediaRef): Promise<void> {
    const hash = mediaHash(ref);
    try {
        await ensureDir(CACHE_DIR);
        await writeFile(`${CACHE_DIR}/${hash}.none`, '', 'utf8');
    } catch {
        return;
    }
    await removeQuietly(`${CACHE_DIR}/${hash}.json`);
}

/**
 * 清掉自定义歌词目录里中断残留的临时文件（保存中途进程退出留下的 `.writing`）
 * 只清超过 TEMP_STALE_MS 的，不碰可能正在写的；备份文件不在此清理——它可能是唯一的旧稿
 */
export async function pruneCustomLyricTemps(): Promise<void> {
    let entries;
    try {
        entries = await readDir(CUSTOM_DIR);
    } catch {
        return;
    }
    const staleBefore = Date.now() - TEMP_STALE_MS;
    for (const entry of entries) {
        if (
            entry.isFile() &&
            TEMP_NAME.test(entry.name) &&
            (entry.mtime?.getTime() ?? 0) < staleBefore
        ) {
            await unlink(`${CUSTOM_DIR}/${entry.name}`).catch(() => undefined);
        }
    }
}

/**
 * 淘汰超出上限的缓存条目，按 mtime 最旧优先；上限有两道，哪道先到按哪道
 * - 条数：超过 CACHE_MAX_ENTRIES 时一次清到它的 CACHE_PRUNE_TARGET_RATIO，留出余量避免刚清完又超限
 * - 字节：从最新的往旧的累加文件大小，加上某一条就超过 CACHE_MAX_BYTES 时，它和比它更旧的都删；
 *   单条自身就超过 CACHE_MAX_BYTES 的只删它自己、不参与累加
 * 由 core/lyric 在启动时调一次即可：单次会话新增的条目远到不了上限
 */
export async function pruneLyricCache(): Promise<void> {
    await removeLegacyLyricCache();
    let entries;
    try {
        entries = await readDir(CACHE_DIR);
    } catch {
        // 目录还不存在（首次运行）或读不了，没什么可淘汰的
        return;
    }
    // 必须先要求 isFile：RNFS 的 unlink 对目录是递归删除，名字碰巧匹配就会整棵删掉
    const files = entries.filter(
        entry =>
            entry.isFile() &&
            (TEXT_NAME.test(entry.name) || MARKER_NAME.test(entry.name)),
    );
    // 单条自身就超过字节预算的单独挑出来删：留在下面的累加里，最新的一条超限会把整个目录都带走
    const oversized = files.filter(entry => sizeOf(entry) > CACHE_MAX_BYTES);
    const managed = files.filter(entry => sizeOf(entry) <= CACHE_MAX_BYTES);
    // mtime 缺失的排最前优先淘汰：读不到时间的条目没有「热」的证据
    managed.sort(
        (a, b) => (a.mtime?.getTime() ?? 0) - (b.mtime?.getTime() ?? 0),
    );
    const keepLimit =
        managed.length > CACHE_MAX_ENTRIES
            ? Math.floor(CACHE_MAX_ENTRIES * CACHE_PRUNE_TARGET_RATIO)
            : managed.length;
    let keep = 0;
    let bytes = 0;
    while (keep < keepLimit) {
        bytes += sizeOf(managed[managed.length - 1 - keep]);
        if (bytes > CACHE_MAX_BYTES) {
            break;
        }
        keep += 1;
    }
    for (const entry of [
        ...managed.slice(0, managed.length - keep),
        ...oversized,
    ]) {
        // 条目刚从 readDir 拿到，直接删不必再 exists 一次（省掉一半过桥调用）
        await unlink(`${CACHE_DIR}/${entry.name}`).catch(() => undefined);
    }
}

// —— 内部 ——

/** 缓存条目的字节数；读不到、不是正数的按 0 算 */
function sizeOf(entry: { size: unknown } | undefined): number {
    const size = entry?.size;
    return typeof size === 'number' && size > 0 ? size : 0;
}

/** 读取结果，含义见 readStored */
type ReadResult<T = LyricText> =
    | { status: 'ok'; value: T }
    | { status: 'missing' }
    | { status: 'corrupt' }
    | { status: 'unreadable' };

/** 读一份自定义歌词文本；结论的含义见 readStored */
function readText(path: string): Promise<ReadResult> {
    return readStored(path, decodeCustomText);
}

/** 自定义歌词的落盘形状：正文必须是字符串 */
function decodeCustomText(parsed: unknown): LyricText | null {
    if (
        typeof parsed !== 'object' ||
        parsed === null ||
        typeof (parsed as LyricText).rawLrc !== 'string'
    ) {
        return null;
    }
    const { rawLrc, translation } = parsed as LyricText;
    return typeof translation === 'string'
        ? { rawLrc, translation }
        : { rawLrc };
}

/** 缓存条目的落盘形状：归一后一个认识的字段都不剩，就是写坏了 */
function decodeCachedLyric(parsed: unknown): RawLyric | null {
    const lyric = normalizeRawLyric(parsed);
    return Object.keys(lyric).length > 0 ? lyric : null;
}

/**
 * 读一份落盘的歌词；decode 把 JSON 解析结果收成目标形状，形状不对返回 null
 * 持久化数据是系统边界：异常不抛给取词链，而是分成三种结论——
 * missing=判定不存在；corrupt=存在但内容不可用；unreadable=存在但此刻读不到（文件可能完好）
 *
 * 用 stat 判存在：iOS 的 stat 透传 NSError，能区分「不存在」与 I/O 错误；Android 的 RNFS stat 内部同样基于
 * File.exists，只能做到与 exists 等价。stat 成功后 readFile 的任何失败都算 unreadable——RNFS 会把打开失败也
 * 映射成 ENOENT，但此时已确认文件在
 */
async function readStored<T>(
    path: string,
    decode: (parsed: unknown) => T | null,
): Promise<ReadResult<T>> {
    try {
        await stat(path);
    } catch (error) {
        return isNotFound(error)
            ? { status: 'missing' }
            : { status: 'unreadable' };
    }
    let raw: string;
    try {
        raw = await readFile(path, 'utf8');
    } catch {
        return { status: 'unreadable' };
    }
    try {
        const value = decode(JSON.parse(raw));
        return value === null ? { status: 'corrupt' } : { status: 'ok', value };
    } catch {
        return { status: 'corrupt' };
    }
}

/**
 * 确保目录存在，并（在 iOS 上）断言备份策略
 *
 * 无条件调 mkdir 而不是先 exists：排除备份的属性只能随 mkdir 设置，
 * 加了守卫它就只在首次创建时生效，目录已存在的装机永远补不上、且无路径可修复。
 * 两端的 mkdir 对已存在目录都成功（iOS `withIntermediateDirectories:YES`、
 * Android 建完只校验 exists），故去掉守卫不改变成功语义，调用次数也持平
 *
 * cache/ 里的词都能重新取回，不该占用户的 iCloud 空间；
 * custom/ 不可再生，故意留在备份内——它不进 App 自己的备份文件，正好由系统备份兜住
 */
async function ensureDir(dir: string): Promise<void> {
    await mkdir(dir, { NSURLIsExcludedFromBackupKey: dir === CACHE_DIR });
}

/** RNFS 的「不存在」错误码：Android 为 ENOENT，iOS 为 NSError 的 domain:code */
const NOT_FOUND_CODES = new Set([
    'ENOENT',
    'NSCocoaErrorDomain:4', // NSFileNoSuchFileError
    'NSCocoaErrorDomain:260', // NSFileReadNoSuchFileError
    'NSPOSIXErrorDomain:2', // ENOENT
]);

/** 是否明确的「文件不存在」；其它错误（权限、I/O）一律不算 */
function isNotFound(error: unknown): boolean {
    const code =
        typeof error === 'object' && error !== null
            ? (error as { code?: unknown }).code
            : undefined;
    return typeof code === 'string' && NOT_FOUND_CODES.has(code);
}

/** best-effort 删除单个文件；不存在或删不掉都不抛 */
async function removeQuietly(path: string): Promise<void> {
    try {
        if (await exists(path)) {
            await unlink(path);
        }
    } catch {
        // 清理失败不影响已提交的业务
    }
}

/** 文件的 mtime 毫秒值；不存在或读不到返回 null */
async function mtimeOf(path: string): Promise<number | null> {
    try {
        if (!(await exists(path))) {
            return null;
        }
        return (await stat(path)).mtime.getTime();
    } catch {
        return null;
    }
}
