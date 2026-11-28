/**
 * 歌词文本的文件仓库（RNFS）
 *
 * 分两区：`custom/` 是用户手工编辑的词，不可再生故持久保留、不参与淘汰；
 * `cache/` 是插件默认词与关联来源的词，都能重新取回，故按近似 LRU 淘汰
 *
 * 文本不进 MMKV：侧表是「一个 key 一个 JSON blob」，把几 KB 歌词塞进去会让改任何字段
 * （扫描写 localPath、拖一下偏移滑杆）都把整份文本重新序列化 append 一遍
 *
 * 两区的写入策略按「毁了要不要紧」分开：cache/ 直接覆写，写坏了下次重取即可；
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

import type { LyricText } from './types';
import type { MediaRef } from '@/types';

/** 用户手工编辑的词：持久，不淘汰 */
const CUSTOM_DIR = `${lyricDir}/custom`;
/** 插件词与关联来源的词：可重新取回，按近似 LRU 淘汰 */
const CACHE_DIR = `${lyricDir}/cache`;

/** 缓存条数上限；一条几 KB，5000 条约十几 MB 封顶 */
const CACHE_MAX_ENTRIES = 5000;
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
    | { kind: 'hit'; text: LyricText }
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
 * 正文确认缺失或损坏（替换中途失败 / 进程退出 / 复制式移动被截断）而备份有效时读备份，并排队把它写回正文名；
 * 正文只是此刻读不到（unreadable）时不回退、不写回——它可能完好，拿备份顶替会丢掉新稿
 */
export async function readCustomLyric(
    ref: MediaRef,
): Promise<LyricText | null> {
    const dest = `${CUSTOM_DIR}/${mediaHash(ref)}.json`;
    const result = await readText(dest);
    if (result.status === 'ok') {
        return result.text;
    }
    if (result.status === 'unreadable') {
        return null;
    }
    const backup = await readText(`${dest}${BACKUP_SUFFIX}`);
    if (backup.status !== 'ok') {
        return null;
    }
    enqueueCustomWrite(dest, () => restoreBackup(dest)).catch(() => undefined);
    return backup.text;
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
 * 用备份恢复正文：排队执行，轮到时重新确认——正文仍是 missing / corrupt、备份仍有效才用备份内容走一遍正常保存
 * 期间已有新稿落地、歌词被删除（备份随之删掉）或此刻读不到，都不动
 */
async function restoreBackup(dest: string): Promise<void> {
    const current = await readText(dest);
    if (current.status !== 'missing' && current.status !== 'corrupt') {
        return;
    }
    const backup = await readText(`${dest}${BACKUP_SUFFIX}`);
    if (backup.status !== 'ok') {
        return;
    }
    await replaceCustomLyric(dest, backup.text, true);
}

/**
 * 用新稿替换正文：「有效旧正文改名为备份 → 临时文件改名为正文 → 校验新正文 → 删备份」
 * 不对已存在的正文做移动覆盖：Android 的 moveFile 在改名失败时会退化为打开目标复制，中途失败会截断正文
 * 新正文确认有效之前，任何路径都不删备份；读取时正文无效就回退到备份
 */
async function replaceCustomLyric(
    dest: string,
    text: LyricText,
    onlyIfAbsent = false,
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
        if (onlyIfAbsent && current.status === 'ok') {
            await removeQuietly(temp); // 写回备份期间已有有效正文：不覆盖
            return;
        }
        if (current.status === 'ok') {
            // 正文有效：已有的备份只会更旧，换成这份
            await removeQuietly(backup);
            await moveFile(dest, backup);
        } else if (current.status === 'corrupt') {
            // 损坏的正文没有保留价值；备份（若有）原样留着，可能是唯一的旧稿
            await unlink(dest);
        }
        if (onlyIfAbsent && (await readText(dest)).status !== 'missing') {
            // 写回备份的最后一步前再确认正文确实不在：Android 的改名会直接覆盖已有文件
            await removeQuietly(temp);
            return;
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
    const result = await readText(textPath);
    if (result.status === 'ok') {
        await touch(textPath, new Date()).catch(() => undefined);
        return { kind: 'hit', text: result.text };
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
    text: LyricText,
): Promise<void> {
    const hash = mediaHash(ref);
    await writeText(CACHE_DIR, `${hash}.json`, text);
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
 * 淘汰超出上限的缓存条目，按 mtime 最旧优先
 * 一次清到上限的 CACHE_PRUNE_TARGET_RATIO，留出余量避免刚清完又超限
 * 由 core/lyric 在启动时调一次即可：单次会话新增的条目远到不了上限
 */
export async function pruneLyricCache(): Promise<void> {
    let entries;
    try {
        entries = await readDir(CACHE_DIR);
    } catch {
        // 目录还不存在（首次运行）或读不了，没什么可淘汰的
        return;
    }
    // 必须先要求 isFile：RNFS 的 unlink 对目录是递归删除，名字碰巧匹配就会整棵删掉
    const managed = entries.filter(
        entry =>
            entry.isFile() &&
            (TEXT_NAME.test(entry.name) || MARKER_NAME.test(entry.name)),
    );
    if (managed.length <= CACHE_MAX_ENTRIES) {
        return;
    }
    // mtime 缺失的排最前优先淘汰：读不到时间的条目没有「热」的证据
    managed.sort(
        (a, b) => (a.mtime?.getTime() ?? 0) - (b.mtime?.getTime() ?? 0),
    );
    const keep = Math.floor(CACHE_MAX_ENTRIES * CACHE_PRUNE_TARGET_RATIO);
    for (const entry of managed.slice(0, managed.length - keep)) {
        // 条目刚从 readDir 拿到，直接删不必再 exists 一次（省掉一半过桥调用）
        await unlink(`${CACHE_DIR}/${entry.name}`).catch(() => undefined);
    }
}

// —— 内部 ——

/** 读取结果，含义见 readText */
type ReadResult =
    | { status: 'ok'; text: LyricText }
    | { status: 'missing' }
    | { status: 'corrupt' }
    | { status: 'unreadable' };

/**
 * 读一份歌词文本
 * 持久化数据是系统边界：异常不抛给取词链，而是分成三种结论——
 * missing=确认不存在；corrupt=存在但内容不可用；unreadable=存在性或内容读取出错（文件可能完好，只是此刻读不到）
 */
async function readText(path: string): Promise<ReadResult> {
    let raw: string;
    try {
        // 用 stat 而不是 exists 判存在：exists 遇到 I/O 错误也只回 false（Android File.exists / iOS 丢弃 NSError），
        // 会把「读不到」误当成「不存在」
        await stat(path);
        raw = await readFile(path, 'utf8');
    } catch (error) {
        return isNotFound(error)
            ? { status: 'missing' }
            : { status: 'unreadable' };
    }
    try {
        const parsed: unknown = JSON.parse(raw);
        if (
            typeof parsed !== 'object' ||
            parsed === null ||
            typeof (parsed as LyricText).rawLrc !== 'string'
        ) {
            return { status: 'corrupt' };
        }
        const { rawLrc, translation } = parsed as LyricText;
        return {
            status: 'ok',
            text:
                typeof translation === 'string'
                    ? { rawLrc, translation }
                    : { rawLrc },
        };
    } catch {
        return { status: 'corrupt' };
    }
}

/** 覆盖写目的文件；两端的 writeFile 都是覆盖语义，无需先删 */
async function writeText(
    dir: string,
    name: string,
    text: LyricText,
): Promise<void> {
    await ensureDir(dir);
    await writeFile(`${dir}/${name}`, JSON.stringify(text), 'utf8');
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
