import { CachesDirectoryPath, stat, unlink } from '@dr.pogodin/react-native-fs';
import { v4 as uuidv4 } from 'uuid';

import { appVersion, os } from '@/infra/device';
import { MalformedTextError, readUtf8File } from '@/infra/fileSystem';
import { createTextFileWriter } from '@/infra/fileWriter';
import { getInstallationId } from '@/infra/installationId';
import { saveToDownloads } from '@/infra/sharedStorage';
import { getObject, getOrCreateMMKV, setObject } from '@/infra/storage';
import { delay, TimeoutError } from '@/infra/timer';
import {
    createWebdavStore,
    WebdavRequestError,
    type WebdavCredentials,
    type WebdavStore,
} from '@/infra/webdav';
import { isRecord } from '@/utils/guards';
import { LOCAL_MEDIA_PLATFORM, uriToLocalPath } from '@/utils/media';
import { utf8ByteLength } from '@/utils/text';
import { looksLikeHttpUrl } from '@/utils/url';

import { parseBackupText } from './parse';
import {
    gateLocalMedia,
    restoreMediaMetaSection,
    restoreMusicSheetsSection,
    restorePluginsSection,
    restoreSettingsSection,
    restoreStarredPlaylistsSection,
} from './restore';
import { serializeEnvelope } from './serialize';

import type {
    AbortOptions,
    BackupDeps,
    BackupEnvelope,
    BackupExportResult,
    BackupFile,
    BackupSectionName,
    BackupSections,
    IBackup,
    ParseBackupResult,
    ParseBackupSourceResult,
    ParsedBackup,
    RestoreBackupOptions,
    RestoreBackupResult,
} from './types';
import type { ConfigKey } from '@/core/config';
import type { PluginsTransfer } from '@/core/plugin';

/**
 * 协议约定的跨端互通保证区间，任一维超出即不再承诺对端读得了
 * 字节数：导入时超出直接拒收；导出到本机只警告，上传 WebDAV 则拒绝（本端读不回，还会顶掉远端上一份）
 * 曲目数：只在导出时警告，导入不设闸
 * 曲目维度只统计歌单内嵌曲目；mediaMeta 的 associatedLyric.musicItem 是歌词关联指向，
 * 计入会与歌单里的同一首重复计数
 */
const MAX_INTEROP_FILE_BYTES = 64 * 1024 * 1024;
const MAX_INTEROP_MUSIC_ITEMS = 100_000;
const URL_DOWNLOAD_TIMEOUT_MS = 20_000 + MAX_INTEROP_FILE_BYTES / 16;

/** WebDAV 远端固定位置：协议为保跨端互通而约定，不可按设备改 */
const WEBDAV_DIR = '/MusicFree';
const WEBDAV_BACKUP_PATH = `${WEBDAV_DIR}/MusicFreeBackup.json`;

/** 待上传的备份超出本端可读上限；上传前就拒绝，远端上一份保持不动 */
class BackupTooLargeError extends Error {
    readonly sizeBytes: number;

    constructor(sizeBytes: number) {
        super(`backup too large: ${sizeBytes} bytes`);
        this.name = 'BackupTooLargeError';
        this.sizeBytes = sizeBytes;
    }
}

/** 等待临时文件删除的上限（ms）；删不掉也照样继续，只是不再干等 */
const TEMP_CLEANUP_WAIT_MS = 5_000;

/** 本机记录「WebDAV 上待清理的临时文件」的 store / key（新 key，仅本机使用） */
const BACKUP_STORE_ID = 'App.backup';
const PENDING_TEMPS_KEY = 'webdavPendingTemps';
/** 待清理记录的上限：换过服务器的旧记录不该无限留着 */
const MAX_PENDING_TEMPS = 20;

/**
 * 一条待清理的临时文件：只在同一服务器地址 + 用户名下清理（不存密码）
 * uncertain：上传结果未知（还没拿到结果、取消、超时、网络中断、网关超时）——服务端可能还在落盘，
 * DELETE 回 404 不代表它不会再出现，要连续 404 满 UNCERTAIN_MISS_LIMIT 次才淘汰；misses 记连续 404 次数
 */
interface PendingTemp {
    url: string;
    username: string;
    path: string;
    uncertain?: boolean;
    misses?: number;
}

/** 上传结果未知的残留，DELETE 连续 404 这么多次才确认它不会再出现 */
const UNCERTAIN_MISS_LIMIT = 3;

function readPendingTemps(): PendingTemp[] {
    const stored = getObject<unknown>(
        getOrCreateMMKV(BACKUP_STORE_ID),
        PENDING_TEMPS_KEY,
    );
    return Array.isArray(stored)
        ? stored.filter(
              (entry): entry is PendingTemp =>
                  isRecord(entry) &&
                  typeof entry.url === 'string' &&
                  typeof entry.username === 'string' &&
                  typeof entry.path === 'string',
          )
        : [];
}

/** 改写待清理记录；本机写失败只会让残留多留一轮，不影响导出 */
function updatePendingTemps(
    update: (entries: PendingTemp[]) => PendingTemp[],
): void {
    try {
        setObject(
            getOrCreateMMKV(BACKUP_STORE_ID),
            PENDING_TEMPS_KEY,
            update(readPendingTemps()).slice(-MAX_PENDING_TEMPS),
        );
    } catch {
        // 见上
    }
}

/** 记录是否属于这组凭据对应的服务器账号 */
function isSameAccount(
    entry: PendingTemp,
    credentials: WebdavCredentials,
): boolean {
    return (
        entry.url === credentials.url && entry.username === credentials.username
    );
}

/**
 * 按一次 DELETE 的结局更新某条记录：删掉了 → 移除；404 → 结果确定的移除，
 * 结果未知的连续 404 累计一次、满 UNCERTAIN_MISS_LIMIT 才移除；其它失败 → 保留并把连续计数清零
 */
function settlePendingTemp(
    credentials: WebdavCredentials,
    path: string,
    outcome: 'deleted' | 'missing' | 'failed',
): void {
    updatePendingTemps(entries =>
        entries.flatMap(entry => {
            if (!isSameAccount(entry, credentials) || entry.path !== path) {
                return [entry];
            }
            if (outcome === 'failed') {
                return [entry.misses ? { ...entry, misses: 0 } : entry];
            }
            if (outcome === 'deleted' || !entry.uncertain) {
                return [];
            }
            const misses = (entry.misses ?? 0) + 1;
            return misses >= UNCERTAIN_MISS_LIMIT ? [] : [{ ...entry, misses }];
        }),
    );
}

/** 删除一个远端文件并按结局更新记录；从不抛出 */
function deletePendingTemp(
    store: WebdavStore,
    credentials: WebdavCredentials,
    path: string,
): Promise<void> {
    return Promise.resolve()
        .then(() => store.remove(path))
        .then(
            () => settlePendingTemp(credentials, path, 'deleted'),
            error =>
                settlePendingTemp(
                    credentials,
                    path,
                    isGone(error) ? 'missing' : 'failed',
                ),
        );
}

/** 网关超时类状态：网关放弃等待，后端可能仍在处理 */
const GATEWAY_TIMEOUT_STATUSES: ReadonlySet<number> = new Set([504, 524]);

/** 上传失败但服务端那头结果未知：没拿到答复（取消、超时、网络中断），或网关超时 */
function hasUnknownOutcome(error: unknown): boolean {
    const status =
        error instanceof Error
            ? (error as { status?: unknown }).status
            : undefined;
    return typeof status !== 'number' || GATEWAY_TIMEOUT_STATUSES.has(status);
}

function backupCancelled(): Error {
    return Object.assign(new Error('Backup export cancelled'), {
        name: 'AbortError',
    });
}

/**
 * 有界等待：task 结算或到点即返回（task 的失败吞掉）；外部取消立即以 AbortError 结束
 */
async function waitBounded(
    task: Promise<unknown>,
    signal: AbortSignal | undefined,
): Promise<void> {
    if (signal?.aborted) {
        throw backupCancelled();
    }
    const timer = new AbortController();
    const onAbort = () => timer.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
        await Promise.race([
            task.then(
                () => undefined,
                () => undefined,
            ),
            delay(TEMP_CLEANUP_WAIT_MS, {
                runInBackground: true,
                signal: timer.signal,
            }).catch(() => undefined),
        ]);
    } finally {
        timer.abort();
        signal?.removeEventListener('abort', onAbort);
    }
    if (signal?.aborted) {
        throw backupCancelled();
    }
}

/** 删除结局：删掉了或本就不在（404）都算清理完成 */
function isGone(error: unknown): boolean {
    return (
        error instanceof Error && (error as { status?: unknown }).status === 404
    );
}

/**
 * MOVE 失败后能否退回直接 PUT 正式名：服务端给了答复（带 HTTP 状态）就退，最坏退回原来直接覆盖的行为
 * 例外：401（换个方法也一样认证不过）、507（空间不够，再 PUT 一份只会更糟）；
 * 取消 / 超时 / 网络错误不带状态，照常上抛
 */
function canFallBackToPut(error: unknown): boolean {
    const status =
        error instanceof Error
            ? (error as { status?: unknown }).status
            : undefined;
    return typeof status === 'number' && status !== 401 && status !== 507;
}

/**
 * 备份操作的失败归类：给 UX 决定「怎么说」用
 *
 * 与 `classifyRestoreResult` 同一路子——把原始结局翻成 UX 档位这件事归 core，
 * 免得每个调用方各自去 `instanceof` 传输层的错误类型（那等于把 infra 摆进公开契约）
 * - `cancelled`：用户自己停的，不该再报一遍
 * - `timedOut`：服务端一直没回，要给「去查地址 / 网络」这类下一步
 * - `tooLarge`：备份超出本端可读上限，未上传
 * - `other`：其余一切，走各自的通用失败文案
 */
export type BackupFailureKind =
    | 'cancelled'
    | 'timedOut'
    | 'unauthorized'
    | 'forbidden'
    | 'notFound'
    | 'rateLimited'
    | 'storageFull'
    | 'unsupported'
    | 'tooLarge'
    | 'other';

export function classifyBackupFailure(error: unknown): BackupFailureKind {
    if (error instanceof BackupTooLargeError) {
        return 'tooLarge';
    }
    if (error instanceof Error && error.name === 'AbortError') {
        return 'cancelled';
    }
    if (error instanceof TimeoutError) {
        return 'timedOut';
    }
    if (error instanceof Error) {
        switch ((error as { status?: number }).status) {
            case 401:
                return 'unauthorized';
            case 403:
                return 'forbidden';
            case 404:
                return 'notFound';
            case 429:
                return 'rateLimited';
            case 507:
                return 'storageFull';
            case 405:
            case 501:
                return 'unsupported';
        }
    }
    if (!(error instanceof WebdavRequestError)) {
        return 'other';
    }
    return error.kind === 'cancelled' ? 'cancelled' : 'timedOut';
}

function describeBackupFailure(error: unknown): string {
    if (error instanceof BackupTooLargeError) {
        return `tooLarge: ${error.sizeBytes} bytes`;
    }
    if (
        error instanceof Error &&
        /^WebDAV (PROPFIND|MKCOL|GET|PUT|MOVE|DELETE): HTTP \d{3}$/.test(
            error.message,
        )
    ) {
        return error.message;
    }
    if (error instanceof Error) {
        const { status, method } = error as Error & {
            status?: unknown;
            method?: unknown;
        };
        if (
            typeof status === 'number' &&
            Number.isInteger(status) &&
            status >= 100 &&
            status <= 599
        ) {
            const prefix =
                typeof method === 'string' &&
                /^(GET|HEAD|POST|PUT|DELETE|PROPFIND|MKCOL|MOVE)$/.test(method)
                    ? `${method}: `
                    : '';
            return `${prefix}HTTP ${status}`;
        }
    }
    const kind = classifyBackupFailure(error);
    return error instanceof TypeError
        ? `${kind}: network or transport error`
        : kind;
}

/** 统计信封内的曲目数，用于互通保证区间的曲目维度 */
function countMusicItems(sections: BackupSections): number {
    let count = 0;
    for (const playlist of sections.musicSheets ?? []) {
        count += playlist.musicList.length;
    }
    for (const playlist of sections.starredPlaylists ?? []) {
        count += playlist.musicList?.length ?? 0;
    }
    return count;
}

/** 协议建议的本地备份文件名：MusicFreeBackup_<yyyyMMdd_HHmm>.json */
function backupFileName(at: Date): string {
    const pad = (value: number) => String(value).padStart(2, '0');
    const date = `${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(
        at.getDate(),
    )}`;
    return `MusicFreeBackup_${date}_${pad(at.getHours())}${pad(
        at.getMinutes(),
    )}.json`;
}

/**
 * 手机端 settings 白名单（协议约定的纳入项）；排除密钥与设备绑定项
 * 类型上排除两类，误加应当编译失败而不是靠 review 兜：
 * - `webdav.*`：凭据不入备份是协议红线
 * - `basic.downloadPath`：设备本地路径，换机后未必存在，恢复过去只会把下载指向一个不存在的目录
 */
const SETTINGS_WHITELIST: readonly Exclude<
    ConfigKey,
    `webdav.${string}` | 'basic.downloadPath'
>[] = [
    'basic.autoUpdatePlugin',
    'basic.notCheckPluginVersion',
    'plugin.ignoreAppVersion',
    'basic.useCelluarNetworkPlay',
    'basic.autoPlayWhenAppStart',
    'basic.autoStopWhenError',
    'basic.defaultPlayQuality',
    'basic.playQualityOrder',
    'basic.tryChangeSourceWhenPlayFail',
    'basic.maxCacheSize',
    'basic.maxHistoryLen',
    'playlist.defaultMusicSortMode',
    'basic.clickMusicInSearch',
    'basic.musicDetailAwake',
    'musicDetail.defaultView',
    'basic.useCelluarNetworkDownload',
    'basic.defaultDownloadQuality',
    'basic.downloadQualityOrder',
    'basic.maxDownload',
    'basic.downloadInterval',
    'lyric.autoSearchLyric',
    'lyric.fontSize',
    'lyric.showTranslation',
    'floatingLyric.enabled',
    'floatingLyric.mode',
    'floatingLyric.textColor',
    'floatingLyric.desktop.fontSize',
    'floatingLyric.desktop.backgroundOpacity',
    'floatingLyric.desktop.locked',
    'floatingLyric.statusBar.fontSize',
    'floatingLyric.statusBar.backgroundOpacity',
    'audioEffect.eqEnabled',
];

/** 缺省导出集 = 全部段 */
const ALL_SECTIONS: readonly BackupSectionName[] = [
    'musicSheets',
    'starredPlaylists',
    'plugins',
    'mediaMeta',
    'settings',
];

/** 未选中段的结局；每次返回独立对象，避免结果里多个字段共享同一引用 */
function notSelectedOutcome(): { status: 'skipped'; reason: 'notSelected' } {
    return { status: 'skipped', reason: 'notSelected' };
}

/**
 * 备份编排：组装信封（写）、解析归一（读）、逐段恢复（apply）、导出到本机与 WebDAV
 * React-free
 */
export class Backup implements IBackup {
    readonly #playlist: BackupDeps['playlist'];
    readonly #pluginManager: BackupDeps['pluginManager'];
    readonly #mediaMeta: BackupDeps['mediaMeta'];
    readonly #config: BackupDeps['config'];

    constructor(deps: BackupDeps) {
        this.#playlist = deps.playlist;
        this.#pluginManager = deps.pluginManager;
        this.#mediaMeta = deps.mediaMeta;
        this.#config = deps.config;
    }

    async createBackup(
        selection: readonly BackupSectionName[] = ALL_SECTIONS,
    ): Promise<BackupEnvelope> {
        const want = new Set(selection);
        const sections: BackupSections = {};

        // plugins 段与 mediaMeta 平台集合都依赖就绪、可信的插件注册表；
        // snapshotPlugins 会等待就绪并在对账失败时抛出——任一选中都先过这道屏障，
        // 避免 getOrder 在未就绪时给出残缺平台集、静默产出不完整的 mediaMeta
        let pluginsSnapshot: PluginsTransfer | undefined;
        if (want.has('plugins') || want.has('mediaMeta')) {
            pluginsSnapshot = await this.#pluginManager.snapshotPlugins();
        }

        // 选中段即取快照；快照失败向上抛（如 playlist 存储降级），宁失败不产不完整备份
        if (want.has('musicSheets')) {
            sections.musicSheets =
                await this.#playlist.snapshotLocalPlaylists();
        }
        if (want.has('starredPlaylists')) {
            sections.starredPlaylists =
                await this.#playlist.snapshotStarredPlaylists();
        }
        if (want.has('plugins')) {
            // 屏障已取到（want 含 plugins ⇒ 上面已 await）
            sections.plugins = pluginsSnapshot;
        }
        if (want.has('mediaMeta')) {
            const platforms = await this.#mediaMeta.listPlatforms([
                ...this.#pluginManager.getOrder(),
                LOCAL_MEDIA_PLATFORM,
            ]);
            sections.mediaMeta = this.#mediaMeta.snapshotMediaMeta(platforms);
        }
        if (want.has('settings')) {
            sections.settings = { values: this.#snapshotSettings() };
        }

        return {
            format: 'musicfree-backup',
            version: 2,
            createdAt: Date.now(),
            origin: {
                platform: os,
                appVersion,
                installationId: getInstallationId(),
            },
            sections,
        };
    }

    parseBackup(text: string): ParseBackupResult {
        return parseBackupText(text);
    }

    async parseBackupFile(
        filePathOrUri: string,
    ): Promise<ParseBackupSourceResult> {
        const path = uriToLocalPath(filePathOrUri);
        // 先 stat 再读：超出互通保证区间的文件直接拒收，好过读到一半让 App 莫名死掉
        const { size } = await stat(path);
        if (size > MAX_INTEROP_FILE_BYTES) {
            return { ok: false, reason: 'tooLarge', sizeBytes: size };
        }
        let text: string;
        try {
            text = await readUtf8File(path, size);
        } catch (error) {
            // 不是合法 UTF-8（损坏或其他编码的文件）是内容问题，不是读取失败
            if (error instanceof MalformedTextError) {
                return { ok: false, reason: 'corrupt' };
            }
            throw error;
        }
        return parseBackupText(text);
    }

    async exportBackupToDownloads(
        selection?: readonly BackupSectionName[],
    ): Promise<BackupExportResult> {
        const file = await this.createBackupFile(selection);
        try {
            const uri = await saveToDownloads(
                file.path,
                backupFileName(new Date()),
                'application/json',
            );
            return {
                location: uri,
                sizeBytes: file.sizeBytes,
                exceedsInteropGuarantee: file.exceedsInteropGuarantee,
            };
        } finally {
            // 临时文件的所有权到此为止，交付成败都清掉
            await unlink(file.path).catch(() => undefined);
        }
    }

    async exportBackupToWebdav(
        selection: readonly BackupSectionName[] = ALL_SECTIONS,
        options?: AbortOptions,
    ): Promise<BackupExportResult> {
        // 凭据在操作开始时快照：导出在途时连接面板仍可改配置
        const credentials = this.#webdavCredentials();
        const store = createWebdavStore(credentials, options);
        const envelope = await this.createBackup(selection);

        // 直接攒成字符串：上传要的就是完整文本，绕道临时文件反而要再读回来一遍
        const chunks: string[] = [];
        await serializeEnvelope(envelope, {
            write: chunk => {
                chunks.push(chunk);
                return Promise.resolve();
            },
        });
        const text = chunks.join('');
        // 分块与整串同时存活会让峰值内存翻倍
        chunks.length = 0;
        // 提前量一次字节数：结果里要报，上传也要拿它折算超时预算，不必在 64 MiB 文本上扫两遍
        const sizeBytes = utf8ByteLength(text);
        // 本端读不回的备份不上传：上传会顶掉远端仍可恢复的上一份
        if (sizeBytes > MAX_INTEROP_FILE_BYTES) {
            throw new BackupTooLargeError(sizeBytes);
        }

        await store.ensureDir(WEBDAV_DIR);
        await this.#cleanupPendingTemps(store, credentials, options?.signal);
        await this.#publishToWebdav(
            store,
            credentials,
            text,
            sizeBytes,
            options?.signal,
        );

        return {
            location: WEBDAV_BACKUP_PATH,
            sizeBytes,
            exceedsInteropGuarantee:
                countMusicItems(envelope.sections) > MAX_INTEROP_MUSIC_ITEMS,
        };
    }

    /**
     * 上传前清掉此前导出中断留在同一服务器账号上的临时文件（有界等待、响应取消）
     * 记录如何更新见 settlePendingTemp；没删成的留到下次
     */
    async #cleanupPendingTemps(
        store: WebdavStore,
        credentials: WebdavCredentials,
        signal: AbortSignal | undefined,
    ): Promise<void> {
        const leftovers = readPendingTemps().filter(entry =>
            isSameAccount(entry, credentials),
        );
        if (leftovers.length === 0) {
            return;
        }
        await waitBounded(
            Promise.all(
                leftovers.map(({ path }) =>
                    deletePendingTemp(store, credentials, path),
                ),
            ),
            signal,
        );
    }

    /**
     * 先传到同目录临时名，再 MOVE 覆盖正式名：上传中断、超时或取消时远端上一份备份保持完好
     * MOVE 被服务端拒绝（见 canFallBackToPut）时退回直接 PUT 正式名；退回前有界地等一次临时文件删除，
     * 免得配额被它占着导致 PUT 507；这段等待响应取消，取消即不再 PUT
     * 临时名每次唯一（不会被上一次的延迟删除误删），上传前记入本机待清理记录，
     * 删掉或 MOVE 成功后移除；中断留下的残留由下次导出开头清理
     * 其余失败路径的清理用不带取消信号的连接、且不 await：已取消的信号会把 DELETE 挡回来，
     * 等它又会让失败结算再拖一份预算
     */
    async #publishToWebdav(
        store: WebdavStore,
        credentials: WebdavCredentials,
        text: string,
        sizeBytes: number,
        signal: AbortSignal | undefined,
    ): Promise<void> {
        const tempPath = `${WEBDAV_BACKUP_PATH}.${uuidv4()}.part`;
        const discardTemp = (): Promise<void> =>
            deletePendingTemp(
                createWebdavStore(credentials),
                credentials,
                tempPath,
            );
        // 发出 PUT 前先按「结果未知」登记：应用中途被杀也能留下记录，拿到确定结果后再收窄
        updatePendingTemps(entries => [
            ...entries,
            {
                url: credentials.url,
                username: credentials.username,
                path: tempPath,
                uncertain: true,
            },
        ]);
        const markCertain = () =>
            updatePendingTemps(entries =>
                entries.map(entry =>
                    isSameAccount(entry, credentials) && entry.path === tempPath
                        ? { ...entry, uncertain: false }
                        : entry,
                ),
            );
        try {
            await store.writeFile(tempPath, text, sizeBytes);
        } catch (error) {
            if (!hasUnknownOutcome(error)) {
                markCertain();
            }
            discardTemp();
            throw error;
        }
        markCertain();
        try {
            await store.moveFile(tempPath, WEBDAV_BACKUP_PATH);
            settlePendingTemp(credentials, tempPath, 'deleted');
        } catch (error) {
            if (!canFallBackToPut(error)) {
                discardTemp();
                throw error;
            }
            await waitBounded(discardTemp(), signal);
            await store.writeFile(WEBDAV_BACKUP_PATH, text, sizeBytes);
        }
    }

    async parseBackupFromWebdav(
        options?: AbortOptions,
    ): Promise<ParseBackupSourceResult> {
        const store = createWebdavStore(this.#webdavCredentials(), options);
        const sizeBytes = await store.getFileSize(WEBDAV_BACKUP_PATH);
        if (sizeBytes > MAX_INTEROP_FILE_BYTES) {
            return { ok: false, reason: 'tooLarge', sizeBytes };
        }
        /*
         * 服务端可能不报大小（库把缺失的 content-length 当 "0"、空值 parseInt 成 NaN），
         * 此时上面那道闸形同虚设。传输预算按互通上限给：本端愿意受理的最大就是这么大，
         * 宁可让一次挂起多等一会儿（横幅上有取消键），也不能把一份仍在正常下载的大备份掐断——
         * 那种失败重试多少次都是同样的结果
         */
        const sizeKnown = Number.isFinite(sizeBytes) && sizeBytes > 0;
        const text = await store.readFile(
            WEBDAV_BACKUP_PATH,
            sizeKnown ? sizeBytes : MAX_INTEROP_FILE_BYTES,
        );
        const actualBytes = utf8ByteLength(text);
        if (actualBytes > MAX_INTEROP_FILE_BYTES) {
            return {
                ok: false,
                reason: 'tooLarge',
                sizeBytes: actualBytes,
            };
        }
        return parseBackupText(text);
    }

    async parseBackupFromUrl(
        url: string,
        options?: AbortOptions,
    ): Promise<ParseBackupSourceResult> {
        // 只认 http(s)：挡住 file:// 之类被诱导去读本机文件的输入
        if (!looksLikeHttpUrl(url)) {
            return { ok: false, reason: 'invalidUrl' };
        }
        const { signal } = options ?? {};
        const aborted = () =>
            Object.assign(new Error('Backup read cancelled'), {
                name: 'AbortError',
            });
        if (signal?.aborted) {
            throw aborted();
        }
        return new Promise<ParseBackupSourceResult>((resolve, reject) => {
            const request = new XMLHttpRequest();
            const timer = new AbortController();
            const totalDeadline = Date.now() + URL_DOWNLOAD_TIMEOUT_MS;
            let idleDeadline = Date.now() + 5000;
            let settled = false;
            let consumedLength = 0;
            let sizeBytes = 0;
            let remainingSurrogate = '';
            const finish = (complete: () => void, stop = false) => {
                if (settled) {
                    return;
                }
                settled = true;
                timer.abort();
                signal?.removeEventListener('abort', onAbort);
                request.onreadystatechange = null;
                request.onprogress = null;
                request.onload = null;
                request.onerror = null;
                request.ontimeout = null;
                request.onabort = null;
                if (stop) {
                    request.abort();
                }
                complete();
            };
            const fail = (error: unknown) => finish(() => reject(error), true);
            const onAbort = () => fail(aborted());
            const checkStatus = () => {
                if (request.status < 200 || request.status >= 300) {
                    fail(
                        Object.assign(
                            new Error(`GET: HTTP ${request.status}`),
                            {
                                status: request.status,
                                method: 'GET',
                            },
                        ),
                    );
                    return false;
                }
                return true;
            };
            const watchDeadline = async () => {
                while (!settled) {
                    const wait =
                        Math.min(idleDeadline, totalDeadline) - Date.now();
                    if (wait <= 0) {
                        fail(new TimeoutError());
                        return;
                    }
                    await delay(wait, {
                        runInBackground: true,
                        signal: timer.signal,
                    });
                }
            };
            try {
                request.open('GET', url);
                request.responseType = 'text';
                request.timeout = URL_DOWNLOAD_TIMEOUT_MS;
                request.onreadystatechange = () => {
                    if (!settled && request.readyState === 2 && checkStatus()) {
                        idleDeadline = Date.now() + 15000;
                    }
                };
                request.onprogress = () => {
                    if (settled) {
                        return;
                    }
                    idleDeadline = Date.now() + 15000;
                    let added =
                        remainingSurrogate +
                        request.responseText.slice(consumedLength);
                    consumedLength = request.responseText.length;
                    const last = added.charCodeAt(added.length - 1);
                    remainingSurrogate =
                        last >= 0xd800 && last <= 0xdbff ? added.slice(-1) : '';
                    if (remainingSurrogate) {
                        added = added.slice(0, -1);
                    }
                    sizeBytes += utf8ByteLength(added);
                    if (sizeBytes > MAX_INTEROP_FILE_BYTES) {
                        finish(
                            () =>
                                resolve({
                                    ok: false,
                                    reason: 'tooLarge',
                                    sizeBytes,
                                }),
                            true,
                        );
                    }
                };
                request.onload = () => {
                    if (settled || !checkStatus()) {
                        return;
                    }
                    const actualBytes = utf8ByteLength(request.responseText);
                    finish(() =>
                        resolve(
                            actualBytes > MAX_INTEROP_FILE_BYTES
                                ? {
                                      ok: false,
                                      reason: 'tooLarge',
                                      sizeBytes: actualBytes,
                                  }
                                : parseBackupText(request.responseText),
                        ),
                    );
                };
                request.onerror = () =>
                    fail(new TypeError('Network request failed'));
                request.ontimeout = () => fail(new TimeoutError());
                request.onabort = onAbort;
                signal?.addEventListener('abort', onAbort, { once: true });
                if (signal?.aborted) {
                    onAbort();
                    return;
                }
                watchDeadline().catch(error => {
                    if (!settled) {
                        fail(error);
                    }
                });
                request.send();
            } catch (error) {
                fail(error);
            }
        });
    }

    testWebdavConnection(
        credentials: WebdavCredentials,
        options?: AbortOptions,
    ): Promise<void> {
        return createWebdavStore(credentials, options).testConnection();
    }

    /** 每次操作取一份连接凭据快照；地址未配置时拒绝操作 */
    #webdavCredentials(): WebdavCredentials {
        const url = this.#config.get('webdav.url');
        if (url === undefined || url.length === 0) {
            throw new Error('尚未配置 WebDAV 服务器地址');
        }
        return {
            url,
            username: this.#config.get('webdav.username') ?? '',
            password: this.#config.get('webdav.password') ?? '',
        };
    }

    async createBackupFile(
        selection: readonly BackupSectionName[] = ALL_SECTIONS,
    ): Promise<BackupFile> {
        const envelope = await this.createBackup(selection);
        // 先落私有缓存目录：写入期间文件是残缺的，发布到目的地由调用方在完成后进行
        // 用随机名而非时间戳，避免并发导出撞名后互相截断、或清理时误删对方的文件
        const path = `${CachesDirectoryPath}/musicfree-backup-${uuidv4()}.json`;
        const writer = createTextFileWriter(path);

        let sizeBytes: number;
        try {
            await serializeEnvelope(envelope, writer);
            sizeBytes = await writer.close();
        } catch (error) {
            // 半成品既读不了又会误导，尽力清掉；清理本身失败不应掩盖原始错误
            await unlink(path).catch(() => undefined);
            throw error;
        }

        return {
            path,
            sizeBytes,
            exceedsInteropGuarantee:
                sizeBytes > MAX_INTEROP_FILE_BYTES ||
                countMusicItems(envelope.sections) > MAX_INTEROP_MUSIC_ITEMS,
        };
    }

    async restoreBackup(
        parsed: ParsedBackup,
        options: RestoreBackupOptions,
    ): Promise<RestoreBackupResult> {
        const want = new Set(options.selection ?? ALL_SECTIONS);
        // 本地曲仅在「同一安装」恢复：legacy / 桌面 v1 无 origin，一律按跨设备处理（fail-closed）
        const backupInstallationId = parsed.origin?.installationId;
        const sameInstallation =
            backupInstallationId !== undefined &&
            backupInstallationId.length > 0 &&
            backupInstallationId === getInstallationId();
        // 只门控选中的段：未选中的段既不该计进忽略数，也不必白扫（歌单可达十万曲规模）
        const { sections, localMediaIgnored } = gateLocalMedia(
            {
                ...(want.has('musicSheets')
                    ? { musicSheets: parsed.sections.musicSheets }
                    : {}),
                ...(want.has('starredPlaylists')
                    ? { starredPlaylists: parsed.sections.starredPlaylists }
                    : {}),
                ...(want.has('mediaMeta')
                    ? { mediaMeta: parsed.sections.mediaMeta }
                    : {}),
            },
            sameInstallation,
        );
        const invalid = parsed.invalidEntries ?? {
            playlists: 0,
            music: 0,
            starredPlaylists: 0,
            starredMusic: 0,
        };

        // 段间串行：结果顺序确定、错误归属清晰（协议允许插件段并行，但不强制）
        return {
            musicSheets: want.has('musicSheets')
                ? await restoreMusicSheetsSection(
                      this.#playlist,
                      sections.musicSheets,
                      options.mode,
                      invalid,
                  )
                : notSelectedOutcome(),
            starredPlaylists: want.has('starredPlaylists')
                ? await restoreStarredPlaylistsSection(
                      this.#playlist,
                      sections.starredPlaylists,
                      options.mode,
                      invalid,
                  )
                : notSelectedOutcome(),
            plugins: want.has('plugins')
                ? await restorePluginsSection(
                      this.#pluginManager,
                      parsed.sections.plugins,
                  )
                : notSelectedOutcome(),
            mediaMeta: want.has('mediaMeta')
                ? restoreMediaMetaSection(this.#mediaMeta, sections.mediaMeta)
                : notSelectedOutcome(),
            settings: want.has('settings')
                ? restoreSettingsSection(
                      this.#config,
                      parsed.sections.settings,
                      SETTINGS_WHITELIST,
                  )
                : notSelectedOutcome(),
            localMediaIgnored,
        };
    }

    /** 白名单键 → { key: value }；只纳入用户显式设过的（getStored 有键），未设的略过、恢复时跟随目标端默认 */
    #snapshotSettings(): Record<string, unknown> {
        const values: Record<string, unknown> = {};
        for (const key of SETTINGS_WHITELIST) {
            const value = this.#config.getStored(key);
            if (value !== undefined) {
                values[key] = value;
            }
        }
        return values;
    }
}

/** 裸对象 live-binding；由 app/container 装配 */
export let backup: IBackup;

/** 仅 app/container 调：装配 backup 单例 */
export function provideBackup(instance: IBackup): void {
    backup = instance;
}

export type {
    AbortOptions,
    BackupDeps,
    BackupEnvelope,
    BackupExportResult,
    BackupFile,
    BackupFormatVariant,
    BackupOrigin,
    BackupRestoreMode,
    BackupSectionName,
    BackupSections,
    BackupSettings,
    IBackup,
    ParseBackupResult,
    ParseBackupSourceResult,
    ParsedBackup,
    RestoreBackupOptions,
    RestoreBackupResult,
    RestoreSectionOutcome,
    SettingsRestoreResult,
} from './types';

export { describeBackupFailure };
export { classifyRestoreResult } from './restore';
