/**
 * 0.x 插件兼容：只放在这里，业务代码不感知
 * App 版本范围判定；按插件实例的调用适配（歌单搜索改发 'sheet'、旧歌词 URL 补拉、方法缺失时的替代结果），
 * 由 PluginManager 按实例建好、经 plugin.ts 装进方法归口（methods.ts 的 adaptFn）；推荐歌单没有分类时的默认分类
 */
import axios from 'axios';
import { satisfies } from 'compare-versions';

import { appVersion } from '@/infra/device';
import { withTimeout } from '@/infra/timer';
import { isNonEmptyString, isRecord } from '@/utils/guards';
import { isLyricUrl, isNonBlankLyric } from '@/utils/media';

import { hasValidId } from './normalizer';

import type { MethodAdapter, PluginFn } from './methods';
import type { Plugin, PluginMetaRecord } from './types';
import type { RecommendTag } from '@/types';

/**
 * 旧版插件常把 App 版本范围写成 0.x（如 `^0.6.0`、`<0.7.0`、`<=0.6.2`）。
 * 当前版本不满足、但 0.6 系列能满足的范围按兼容放行，只在插件页弱提示：
 * 逐个探 0.6 系列发过的版本（含 beta，钉死某个版本的范围也认得出）；0.6.99 兜住 `^0.6.5` 这类上界写到 0.6 之后的范围
 */
const LEGACY_APP_VERSIONS: readonly string[] = [
    '0.6.0-beta.1',
    '0.6.0-beta.2',
    '0.6.0-beta.3',
    '0.6.0',
    '0.6.1',
    '0.6.2',
    '0.6.3-beta.0',
    '0.6.3-beta.1',
    '0.6.99',
];

/**
 * compatible：范围满足当前版本，或没声明 / 写坏了（不因插件的脏元数据拒装）
 * legacy：当前版本不满足、0.6 系列满足，按兼容放行、界面弱提示
 * incompatible：都不满足，按不兼容处理
 * 判定直接用 compare-versions 的 satisfies，复合范围（`||`）、prerelease 的口径与它一致
 */
export type AppVersionCompat = 'compatible' | 'legacy' | 'incompatible';

export function checkAppVersion(
    range: unknown,
    currentVersion: string,
): AppVersionCompat {
    if (!isNonEmptyString(range)) {
        return 'compatible';
    }
    try {
        if (satisfies(currentVersion, range)) {
            return 'compatible';
        }
        return LEGACY_APP_VERSIONS.some(version => satisfies(version, range))
            ? 'legacy'
            : 'incompatible';
    } catch {
        return 'compatible';
    }
}

/** 插件只声明支持 0.x 旧版（按兼容放行）：插件行与详情据此给弱提示 */
export function isLegacyAppOnly(plugin: Pick<Plugin, 'appVersion'>): boolean {
    return checkAppVersion(plugin.appVersion, appVersion) === 'legacy';
}

/**
 * 走 0.x 兼容分支的插件：没声明 / 写坏版本范围、或范围容得下 0.6 系列
 * （官方 0.x 模板写的是 `>0.1.0-alpha.0` 这类开放下限，当前版本也满足，不能只看 legacy 判定）；
 * 范围排除了 0.x 的插件（`^1.0.0`、`>=1.0.0`）保持 1.x 原行为
 */
function coversLegacyApp(range: unknown): boolean {
    if (!isNonEmptyString(range)) {
        return true;
    }
    try {
        return LEGACY_APP_VERSIONS.some(version => satisfies(version, range));
    } catch {
        return true;
    }
}

/**
 * 推荐歌单：插件没给任何分类时，0.x 插件按空 id 的默认分类取（每次现造，插件改了也不串）；
 * 其余插件返回 undefined，照旧不取
 */
export function defaultRecommendTagOf(
    plugin: Pick<Plugin, 'appVersion'>,
): RecommendTag | undefined {
    return coversLegacyApp(plugin.appVersion) ? { id: '' } : undefined;
}

/**
 * 按插件实例建方法适配：只发给走兼容分支的插件，其余返回 undefined（归口原样调用）
 * 探测出的歌单搜索类型名记在本实例内存里，App 重启或插件重装后重新判断，不落盘
 */
export function createLegacyAdapter(
    meta: Pick<PluginMetaRecord, 'appVersion' | 'supportedSearchTypes'>,
): MethodAdapter | undefined {
    if (!coversLegacyApp(meta.appVersion)) {
        return undefined;
    }
    const memo: SearchMemo = {};
    // 声明了 supportedSearchType 的插件认得 'playlist'，不必探测
    const probeSearch = !Array.isArray(meta.supportedSearchTypes);
    return (method, fn, def) => {
        const call = (args: unknown[]): Promise<unknown> =>
            Promise.resolve(fn ? fn.apply(def, args) : null);
        switch (method) {
            case 'search':
                return fn && probeSearch
                    ? (...args) => legacyPlaylistSearch(call, args, memo)
                    : fn;
            case 'getLyric':
                // 插件没实现 getLyric 也走（0.x 只靠条目自带的歌词也能显示）
                return (...args) => legacyLyric(call, args);
            case 'getAlbumInfo':
            case 'getPlaylistInfo':
                return fn ?? embeddedDetail;
            default:
                return fn;
        }
    };
}

/** 搜歌单时该插件实际认的类型名：没声明 supportedSearchType 的旧插件可能只认 'sheet' */
interface SearchMemo {
    playlistSearchType?: 'playlist' | 'sheet';
}

/** 改发 'sheet' 那一次最多等多久；超时按没结果处理，不让本来能立即返回的空页一直转圈 */
export const SHEET_SEARCH_PROBE_TIMEOUT_MS = 5000;

/** 插件搜索的原始返回是否带了条目（只看形状，条目是否合法交给 normalizeResult） */
function hasSearchHits(raw: unknown): raw is { data: unknown[] } {
    return isRecord(raw) && Array.isArray(raw.data) && raw.data.length > 0;
}

/**
 * 这一页其实是单曲：旧插件遇到不认识的类型名常走默认分支搜歌。
 * 单曲带专辑或时长，歌单带播放量 / 曲目数——只看字段在不在，不看值
 */
function looksLikeMusicPage(raw: unknown): boolean {
    const items = validItemsOf(raw);
    return (
        items.length > 0 &&
        items.every(
            item =>
                ('album' in item || 'duration' in item) &&
                !('playCount' in item) &&
                !('worksNum' in item),
        )
    );
}

/** 搜歌单拿到了可信的结果：有合法条目、且不是单曲（无效条目归一化时本就会被丢掉，不算数） */
function hasPlaylistHits(raw: unknown): boolean {
    return validItemsOf(raw).length > 0 && !looksLikeMusicPage(raw);
}

function validItemsOf(raw: unknown): Record<string, unknown>[] {
    return hasSearchHits(raw) ? raw.data.filter(hasValidId) : [];
}

/** 旧歌词协议补拉的超时（与 0.x 一致） */
const LEGACY_LRC_TIMEOUT_MS = 3000;

/**
 * 下载旧协议里的歌词 URL；内容不是文本当没有
 * 用 App 自己的 axios、不用插件的实例：歌词常在独立 CDN，插件给自己账号 API 设的默认头
 * （Authorization / Cookie）不该被带到别的站点
 * 网络失败照常抛出：取词失败按暂时性处理，不能被记成「这首没词」。
 * 拿到的是网页（地址失效后跳到登录页 / 错误页也常是 200）同样按失败处理，不能当歌词显示、写进缓存
 */
async function fetchLegacyLrc(url: string): Promise<string | undefined> {
    const response = await axios.get<unknown>(url, {
        timeout: LEGACY_LRC_TIMEOUT_MS,
        responseType: 'text',
    });
    const data: unknown = response.data;
    // 只看正文：不少旧插件的歌词接口是 PHP，默认回 text/html 头、正文却是 LRC
    if (typeof data === 'string' && isErrorBody(data)) {
        throw new Error('lyric url returned a web page or an error body');
    }
    return isNonBlankLyric(data) ? data : undefined;
}

/**
 * 歌词地址回的不是歌词：网页（地址失效后跳到登录页 / 错误页也常是 200）或 JSON 错误体
 * LRC 每行以 `[` 开头；增强 LRC 的 `<mm:ss>` 只在行内，故正文以标签开头即网页；
 * 合法的 LRC（`[ti:..]`、`[00:01.00]..`）也不可能是合法 JSON，故能解析成 JSON 的一律不是歌词
 */
function isErrorBody(body: string): boolean {
    const text = body.trimStart();
    if (/^<[a-z!?/]/i.test(text)) {
        return true;
    }
    if (!text.startsWith('{') && !text.startsWith('[')) {
        return false;
    }
    try {
        JSON.parse(text);
        return true;
    } catch {
        return false;
    }
}

// 没声明 supportedSearchType 的旧插件搜歌单：先发 'playlist'，返回空、抛错或其实是单曲再试 'sheet'；
// 哪个拿到可信的歌单结果就记住，本插件实例之后直接发它
async function legacyPlaylistSearch(
    call: (args: unknown[]) => Promise<unknown>,
    args: unknown[],
    memo: SearchMemo,
): Promise<unknown> {
    const [query, page, type] = args;
    if (type !== 'playlist') {
        return call(args);
    }
    const remembered = memo.playlistSearchType;
    if (remembered) {
        return call([query, page, remembered]);
    }
    let first: unknown;
    let firstError: { error: unknown } | undefined;
    try {
        first = await call(args);
    } catch (error) {
        // 按类型查表分派的旧插件收到不认识的 'playlist' 会直接抛错
        firstError = { error };
    }
    if (!firstError && hasPlaylistHits(first)) {
        // 只认第一个结论：并发搜索里迟到的一方不得改掉已经确认的选择
        memo.playlistSearchType ??= 'playlist';
        return first;
    }
    /** 不回退时交还第一次的结果或错误；单曲页不能当歌单显示，换成空页 */
    const settleFirst = (): unknown => {
        if (firstError) {
            throw firstError.error;
        }
        return looksLikeMusicPage(first) ? { isEnd: true, data: [] } : first;
    };
    // 等待期间并发的另一次搜索已确认插件认 'playlist'：这次的空就是真的没有
    if (memo.playlistSearchType === 'playlist') {
        return settleFirst();
    }
    let second: unknown;
    try {
        // 用户正看着搜索页，前台 JS 计时足够
        second = await withTimeout(
            call([query, page, 'sheet']),
            SHEET_SEARCH_PROBE_TIMEOUT_MS,
            { runInBackground: false },
        );
    } catch (error) {
        // 试探性的第二次调用出错或超时，不该盖掉第一次的结果
        if (__DEV__) {
            console.warn('[plugin] sheet 搜索试探失败', error);
        }
        return settleFirst();
    }
    if (hasPlaylistHits(second)) {
        memo.playlistSearchType ??= 'sheet';
        return second;
    }
    // 'playlist' 抛错而 'sheet' 正常返回了空页：这就是真的没有结果，不该报搜索失败
    // （没有命中就不记忆，下次照旧先试 'playlist'）
    // 只认形状合法的空页；sheet 也走不进任何分支（返回 undefined 等）时，第一次的错误才是真相
    // 'sheet' 也只给单曲：这个插件就搜不了歌单，空页比报错贴切
    if (firstError && isRecord(second) && Array.isArray(second.data)) {
        return looksLikeMusicPage(second) ? { isEnd: true, data: [] } : second;
    }
    return settleFirst();
}

// 旧歌词协议：返回里没有 rawLrc 时，先用歌曲自带的 rawLrc，再下载 lrc（返回里的，或歌曲自带的
// 歌词 URL）。0.x 在有 translation 时不下载，这里照样补拉原文
async function legacyLyric(
    call: (args: unknown[]) => Promise<unknown>,
    args: unknown[],
): Promise<unknown> {
    const raw = await call(args);
    if (isRecord(raw) && isNonBlankLyric(raw.rawLrc)) {
        return raw;
    }
    // 给了结构化歌词（lines）的是新协议，rawLrc 允许省略，不按旧协议补拉
    if (isRecord(raw) && Array.isArray(raw.lines) && raw.lines.length > 0) {
        return raw;
    }
    // 0.x 插件返回 null / 不返回时同样回落到歌曲自带的歌词；什么都没找到就原样交回
    const found = isRecord(raw) ? raw : {};
    const item: unknown = args[0];
    const music = isRecord(item) ? item : {};
    if (isNonBlankLyric(music.rawLrc)) {
        return { ...found, rawLrc: music.rawLrc };
    }
    const url = isLyricUrl(found.lrc)
        ? found.lrc
        : isLyricUrl(music.lrc)
        ? music.lrc
        : undefined;
    // 补拉失败整体抛出（即便插件给了译文）：只带译文的结果会被当成完整歌词写进缓存，
    // 网络恢复后也不会再补原文；按暂时性失败处理，下次播放重试
    const rawLrc = url ? await fetchLegacyLrc(url) : undefined;
    return rawLrc ? { ...found, rawLrc } : raw;
}

/**
 * 插件没实现 getAlbumInfo / getPlaylistInfo 时，用条目自带的 musicList 当唯一一页（0.x 行为）；
 * 结果照常经归口的 normalizeResult 盖 platform、丢无效条目
 */
const embeddedDetail: PluginFn = (item: unknown) => {
    const musicList = isRecord(item) ? item.musicList : undefined;
    return {
        isEnd: true,
        musicList: Array.isArray(musicList) ? musicList : [],
    };
};
