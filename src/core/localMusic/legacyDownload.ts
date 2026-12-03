/**
 * 0.x 旧下载迁成新版下载的样子
 *
 * 0.x 把下载存成 `${platform}@${id}@${title}@${artist}.ext`、不写任何标签；新版扫描只认身份标签，
 * 这些文件升级后会以整串文件名当标题、身份也成了本地文件。
 * 这里补写标签（TITLE / ARTIST 缺才补，加身份声明 MF_MUSICITEM）并改成新版命名。
 * 文件名只在这里解析，**不进 toMusicItem**：迁完的文件与新版下载同构，之后扫描靠标签认
 *
 * 由 app/bootstrap 在下载目录就绪后带着依赖调一次（显式传参，同 playlist/legacyImport）；
 * 写库只走 LocalMusic 的公开入口（addFile / removeFromLibrary），扫描指纹、扫描中的草稿都由它照管
 */
import { exists, moveFile, readDir, stat } from '@dr.pogodin/react-native-fs';

import { readTags, writeTags } from '@/infra/audioTags';
import { defaultDownloadDir } from '@/infra/paths';
import { getObject, getOrCreateMMKV, setObject } from '@/infra/storage';
import { getMountedVolumeRoots } from '@/infra/storageVolumes';
import {
    encodeEmbeddedIdentity,
    parseEmbeddedIdentity,
} from '@/utils/embeddedIdentity';
import { LOCAL_MEDIA_PLATFORM } from '@/utils/media';
import { isAtOrUnderDir, isSameFilePath, isUnderDir } from '@/utils/path';

import { localRefOfPath, toMusicItemFromLocalFile } from './localFileTransform';
import { getLibrary } from './store';
import { LOCAL_MUSIC_STORE_ID } from './types';

import type { ILocalMusic, LocalMusicDeps } from './types';
import type { AudioTagSnapshot } from '@/infra/audioTags';
import type { MediaRef, MusicItem } from '@/types';

/** 0.x 的默认下载目录（新版不往这里写） */
const LEGACY_DOWNLOAD_DIR = `${defaultDownloadDir}/music`;

export interface LegacyDownloadName {
    platform: string;
    id: string;
    title: string;
    artist: string;
}

/**
 * 按 0.x 命名解析文件名；不是这个形状返回 null
 * 首段平台、次段 id、末段歌手、中间整体拼回标题（标题里的 `@` 留在标题里）
 * 各段都经过 0.x 的转义（`/|\\?*"<>:` → `_`），id 是有损的：调用方要拿 0.x 锚点核验
 */
export function parseLegacyDownloadName(
    path: string,
): LegacyDownloadName | null {
    const base = path.slice(path.lastIndexOf('/') + 1);
    const dot = base.lastIndexOf('.');
    if (dot <= 0) {
        return null;
    }
    const parts = base.slice(0, dot).split('@');
    if (parts.length < 4) {
        return null;
    }
    const [platform = '', id = ''] = parts;
    if (!platform.trim() || !id.trim() || platform === LOCAL_MEDIA_PLATFORM) {
        return null;
    }
    return {
        platform,
        id,
        title: parts.slice(2, -1).join('@'),
        artist: parts[parts.length - 1] ?? '',
    };
}

export interface LegacyMigrationResult {
    /** 迁完后的路径（目标名已被占时仍是原路径） */
    path: string;
    snapshot: AudioTagSnapshot;
    ref: MusicItem;
}

/**
 * 迁一个文件：写标签 → 同目录改成新版命名（目标已存在就不改名）
 * 已声明成别的身份的不碰（返回 null）；读写 / 移动失败抛错，由调用方跳过、下次扫描再来
 */
export async function migrateLegacyDownload(
    path: string,
    name: LegacyDownloadName,
    /** 新版下载的文件名（不含扩展名），与下载发布同一规则 */
    fileNameOf: (item: MusicItem) => string,
): Promise<LegacyMigrationResult | null> {
    let snapshot = await readTags(path);
    const field = (key: string) => snapshot.fields[key]?.[0] ?? '';
    const ref = {
        platform: name.platform,
        id: name.id,
        title: name.title,
        artist: name.artist,
        // 文件名里没有专辑；声明会盖过标签，故沿用文件自带的
        album: field('ALBUM'),
        artwork: '',
        duration: snapshot.durationMs / 1000,
    } as MusicItem;
    const slash = path.lastIndexOf('/');
    const ext = path.slice(path.lastIndexOf('.'));
    const target = `${path.slice(0, slash)}/${fileNameOf(ref)}${ext}`;
    const renamable = target !== path && !(await exists(target));
    const declared = field('MF_MUSICITEM');
    if (declared) {
        // 上次标签写好了、只差改名；声明的是别的身份就不是我们的文件
        const item = parseEmbeddedIdentity(declared);
        if (item?.platform !== name.platform || item.id !== name.id) {
            return null;
        }
        // 标签写好了、目标名又被占着：上次已经迁成这样了，不必每次扫描都再来一遍
        if (!renamable) {
            return null;
        }
    } else {
        const encoded = encodeEmbeddedIdentity(ref);
        if (!encoded) {
            return null;
        }
        const setFields: Record<string, string[]> = {
            MF_MUSICITEM: [encoded],
        };
        if (!field('TITLE') && name.title) {
            setFields.TITLE = [name.title];
        }
        if (!field('ARTIST') && name.artist) {
            setFields.ARTIST = [name.artist];
        }
        snapshot = await writeTags(path, { setFields });
        // 身份声明没写进去（部分字段被拒）：不能改名改锚点，否则这个文件之后再也认不出、不会重试
        if (!snapshot.fields.MF_MUSICITEM?.[0]) {
            throw new Error('MF_MUSICITEM not written');
        }
    }
    if (!renamable) {
        return { path, snapshot, ref };
    }
    await moveFile(path, target);
    return { path: target, snapshot, ref };
}

/** 迁移的依赖：由 app/bootstrap 显式传入 */
export interface LegacyDownloadDeps {
    /** 写库入口：迁完的文件按下载入库，旧路径的条目移出 */
    localMusic: Pick<
        ILocalMusic,
        'addFile' | 'removeFromLibrary' | 'getScanSettings'
    >;
    mediaMeta: LocalMusicDeps['mediaMeta'];
    /** 当前下载目录：0.6 自定义的下载目录沿用下来，旧下载也可能在那里 */
    downloadDir: string;
    /** 新版下载的文件名（不含扩展名），与下载发布同一规则（真相源在 core/download） */
    downloadFileNameOf: (item: MusicItem) => string;
    /** 这个平台现在装没装插件：只把已装插件的平台的旧下载迁成插件身份 */
    hasPluginPlatform: (platform: string) => boolean;
}

/** 完成标记（与本地库同一 store）：写过就不再碰文件系统 */
const LEGACY_DOWNLOAD_DONE_KEY = 'legacyDownloadDone';
/** 完整读过目录后还没迁走的旧命名文件：之后启动只重试这些，不再读目录（旧命名在 1.x 不会再产生） */
const LEGACY_DOWNLOAD_PENDING_KEY = 'legacyDownloadPending';
/** 迁完多少个提交一次库：逐个提交每次都整库复制、落库 */
const COMMIT_BATCH_SIZE = 50;

interface LegacyFile {
    path: string;
    name: LegacyDownloadName;
    sizeBytes: number;
}

interface MigratedFile {
    oldPath: string;
    result: LegacyMigrationResult;
    sizeBytes: number;
    addedAt: number;
}

/**
 * 把下载目录（0.x 默认的、当前的）里还是 0.x 旧命名的下载迁成新版下载（补标签、改新命名、改锚点、入库）
 * 只认平台插件已装、且 0.x 锚点正指着它的；迁不动的（插件没装、目标名被占、写不了标签等）留到下次启动
 *
 * 开销：第一次各读一遍两个目录（不递归）；之后只重试记下的旧文件（先看在不在），全迁走就写完成标记、此后直接返回。
 * 读目录失败（含所在的卷没挂载）时不记列表、不写标记，下次启动重读。逐个串行处理、每个之间让出 JS 线程，每 COMMIT_BATCH_SIZE 个提交一次库；
 * 写标签（原生整文件复制到临时文件再替换）只对还没写身份声明的文件做一次
 * 中途被杀：剩余列表每批落一次，下次接着迁；已写好标签的不再写，已改名的不再碰；
 * 被杀那一批里已改名、还没入库的，库里旧条目暂时指空，下次扫描校正（锚点已改指，照样能播）
 */
export async function migrateLegacyDownloads(
    deps: LegacyDownloadDeps,
): Promise<void> {
    const store = getOrCreateMMKV(LOCAL_MUSIC_STORE_ID);
    if (getObject<boolean>(store, LEGACY_DOWNLOAD_DONE_KEY)) {
        return;
    }
    const pending = getObject<string[]>(store, LEGACY_DOWNLOAD_PENDING_KEY);
    const { files, complete } = Array.isArray(pending)
        ? { files: await existingLegacyFiles(pending), complete: true }
        : await listLegacyFiles(deps.downloadDir);
    /** 本轮处理过、仍是旧命名的 */
    const left: string[] = [];
    const saveLeft = (next: number) => {
        if (complete) {
            setObject(store, LEGACY_DOWNLOAD_PENDING_KEY, [
                ...left,
                ...files.slice(next).map(file => file.path),
            ]);
        }
    };
    saveLeft(0);
    let batch: MigratedFile[] = [];
    for (const [index, file] of files.entries()) {
        const migrated = await migrateOne(deps, file);
        if (!migrated || migrated.result.path === file.path) {
            left.push(file.path);
        }
        if (migrated) {
            batch.push(migrated);
        }
        if (batch.length >= COMMIT_BATCH_SIZE) {
            commitBatch(deps, batch);
            batch = [];
            saveLeft(index + 1);
        }
        // 让出 JS 线程：文件多时不连续占着，界面照常响应
        await new Promise(resolve => setTimeout(resolve, 0));
    }
    commitBatch(deps, batch);
    if (!complete) {
        return;
    }
    if (left.length === 0) {
        setObject(store, LEGACY_DOWNLOAD_DONE_KEY, true);
        setObject(store, LEGACY_DOWNLOAD_PENDING_KEY, undefined);
    } else {
        setObject(store, LEGACY_DOWNLOAD_PENDING_KEY, left);
    }
}

/** 读两个目录（各一次、不递归）里的旧命名文件；目录不存在算空（卷没挂载除外），读失败标为不完整 */
async function listLegacyFiles(
    downloadDir: string,
): Promise<{ files: LegacyFile[]; complete: boolean }> {
    const files: LegacyFile[] = [];
    let complete = true;
    for (const dir of new Set([LEGACY_DOWNLOAD_DIR, downloadDir])) {
        const entries = await exists(dir)
            .then(async found =>
                found ? readDir(dir) : (await isReachable(dir)) ? [] : null,
            )
            .catch(() => null);
        if (!entries) {
            complete = false;
            continue;
        }
        for (const entry of entries) {
            const name = entry.isFile()
                ? parseLegacyDownloadName(entry.path)
                : null;
            if (name) {
                files.push({
                    path: entry.path,
                    name,
                    sizeBytes: Number(entry.size),
                });
            }
        }
    }
    return { files, complete };
}

/** 记下的旧文件里还在的（不在了就从列表里去掉；拿不准、或所在的卷没挂载，算还在） */
async function existingLegacyFiles(
    paths: readonly string[],
): Promise<LegacyFile[]> {
    const files: LegacyFile[] = [];
    for (const path of paths) {
        const name = parseLegacyDownloadName(path);
        const present = await exists(path)
            .then(async found => found || !(await isReachable(path)))
            .catch(() => true);
        if (name && present) {
            const sizeBytes = await stat(path).then(
                result => Number(result.size),
                () => 0,
            );
            files.push({ path, name, sizeBytes });
        }
    }
    return files;
}

/**
 * 不存在的路径能不能信：在 app 私有目录（恒可达）或已挂载的卷上才算真不在；
 * 卷没挂载（如放自定义下载目录的 SD 卡拔了）时拿不准，免得把那里的旧下载当成迁完
 */
async function isReachable(path: string): Promise<boolean> {
    if (isAtOrUnderDir(path, defaultDownloadDir)) {
        return true;
    }
    const roots = await getMountedVolumeRoots();
    return roots.some(root => isUnderDir(path, root));
}

/** 迁一个旧命名文件（补标签、改名、改锚点，入库留给 commitBatch）；不迁 / 失败返回 null */
async function migrateOne(
    deps: LegacyDownloadDeps,
    { path, name, sizeBytes }: LegacyFile,
): Promise<MigratedFile | null> {
    if (
        !deps.hasPluginPlatform(name.platform) ||
        // 文件名里的 id 是有损的（0.x 把 `/:?*` 等换成 `_`）：只认 0.x 下载时
        // 按真实 id 记下、正指着这个文件的锚点，对不上就留作本地文件
        !deps.mediaMeta
            .getLocalFiles({ platform: name.platform, id: name.id })
            .some(file => isSameFilePath(file.path, path)) ||
        // 库里已有旧条目、库又不会收新条目（addFile 的两道门）：先不迁，免得旧条目指空
        (path in getLibrary().musicByPath && !libraryAccepts(deps, path))
    ) {
        return null;
    }
    try {
        const result = await migrateLegacyDownload(
            path,
            name,
            deps.downloadFileNameOf,
        );
        if (!result) {
            return null;
        }
        repointLegacyAnchors(deps, path, result.path, result.ref);
        return {
            oldPath: path,
            result,
            sizeBytes,
            addedAt: getLibrary().files[path]?.addedAt ?? Date.now(),
        };
    } catch {
        // 跳过：下次启动再来
        return null;
    }
}

/** 插件身份的锚点（0.x 的 localPath、下载记录）改指新文件；1.0 按旧路径生成的本地身份也改指过去（歌单引用照样能播） */
function repointLegacyAnchors(
    { mediaMeta }: LegacyDownloadDeps,
    oldPath: string,
    newPath: string,
    ref: MediaRef,
): void {
    const identity = { platform: ref.platform, id: ref.id };
    if (oldPath !== newPath) {
        for (const file of mediaMeta.getLocalFiles(identity)) {
            if (
                file.quality !== undefined &&
                isSameFilePath(file.path, oldPath)
            ) {
                mediaMeta.setDownloadData(identity, {
                    path: newPath,
                    quality: file.quality,
                });
            }
        }
        mediaMeta.clearLocalFile(identity, oldPath);
        mediaMeta.setLocalPath(localRefOfPath(oldPath), newPath);
    }
    mediaMeta.setLocalPath(identity, newPath);
}

/** addFile 会不会收这个目录里的文件：「下载算本地音乐」开着、且不在排除目录里（同 addFile 的两道门） */
function libraryAccepts({ localMusic }: LegacyDownloadDeps, path: string) {
    const settings = localMusic.getScanSettings();
    return (
        settings.includeDownloadDir &&
        !settings.excludedDirs.some(dir => isUnderDir(path, dir))
    );
}

/**
 * 一批迁完的文件按下载一次入库（指纹标成「未经扫描确认」，下次扫描重读校正），旧路径的条目随之一次移出
 * addFile 按「下载算本地音乐」开关 / 排除目录决定收不收；库里本没有旧条目时没收也无妨
 */
function commitBatch(
    { localMusic }: LegacyDownloadDeps,
    batch: readonly MigratedFile[],
): void {
    if (batch.length === 0) {
        return;
    }
    localMusic.addFile(
        batch.map(({ result: { path, snapshot }, sizeBytes, addedAt }) => ({
            item: toMusicItemFromLocalFile(path, snapshot),
            path,
            sizeBytes,
            addedAt,
        })),
    );
    const { musicByPath } = getLibrary();
    const moved = batch.filter(
        ({ oldPath, result }) =>
            result.path !== oldPath && result.path in musicByPath,
    );
    if (moved.length > 0) {
        localMusic.removeFromLibrary(
            moved.map(({ oldPath }) => localRefOfPath(oldPath)),
        );
    }
}
