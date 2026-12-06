import CryptoJS from 'crypto-js';

import { stripFileScheme } from '@/utils/path';
import { minDistance } from '@/utils/text';

import type { MediaRef, MusicItem, QualityKey } from '@/types';

/** 相似曲目匹配：标题归一化编辑距离比例超过此值即拒绝，宁缺毋滥 */
const SIMILAR_MATCH_DISTANCE_RATIO = 0.5;

/** 编辑距离是 O(mn)，超过此长度的文本仅接受完整相等，避免不可信字段阻塞 JS */
const MATCH_TEXT_MAX_LENGTH = 256;

/** 本地媒体的 platform wire 值；legacy 数据与插件路由依赖此值，禁止修改 */
export const LOCAL_MEDIA_PLATFORM = '本地';

/**
 * 这个 platform 值是不是「本地」——即由内建本地插件提供、音源是本机文件路径
 *
 * 只回答**字段事实**，不替调用方下结论：由此推出的「下不了」「没有音质档可选」
 * 「不能收进 starred」各有各的上下文，留在各自调用点表达
 *
 * 与 `mediaMeta.hasLocalFile` 是两根不同的轴，名字里的 Platform / File 已点明差别：
 * 前者问身份字段，后者问设备上此刻有没有这个文件。下载来的歌前者为假、后者为真
 */
export function isLocalPlatform(platform: string | undefined): boolean {
    return platform === LOCAL_MEDIA_PLATFORM;
}

/**
 * 音质从低到高的排位：回退顺序与合法性校验的共同来源
 * 新增音质档需同步改此数组与 `QualityKey` 类型；UI 展示顺序另行决定，不必跟随此排位
 */
export const QUALITY_KEYS: readonly QualityKey[] = [
    'low',
    'standard',
    'high',
    'super',
];

const QUALITY_SET = new Set<string>(QUALITY_KEYS);

/** 是否合法音质档；校验不可信来源（持久化数据 / 插件返回） */
export function isQualityKey(value: unknown): value is QualityKey {
    return typeof value === 'string' && QUALITY_SET.has(value);
}

/**
 * `quality` 是否低于 `floor`（按 `QUALITY_KEYS` 排位）
 * 运行时任一方不在排位表内就返回 false，按「不低」处理：宁可不重下或继续使用本地文件，
 * 也不因无法识别的档位重复下载或消耗流量
 */
export function isQualityBelow(
    quality: QualityKey,
    floor: QualityKey,
): boolean {
    const a = QUALITY_KEYS.indexOf(quality);
    const b = QUALITY_KEYS.indexOf(floor);
    return a >= 0 && b >= 0 && a < b;
}

/**
 * 媒体唯一键：把 platform + id 编码成一个字符串，用作 Map 的键
 * 用 JSON 数组编码而不是 `platform@id` 拼接，避免字段里本身含分隔符时两首歌撞键
 */
export function mediaKey(ref: MediaRef): string {
    return JSON.stringify([ref.platform, ref.id]);
}

/** mediaKey 的逆运算；不是 mediaKey 编码出的串（格式不符、字段非字符串）返回 null */
export function parseMediaKey(key: string): MediaRef | null {
    let parsed: unknown;
    try {
        parsed = JSON.parse(key);
    } catch {
        return null;
    }
    if (
        Array.isArray(parsed) &&
        parsed.length === 2 &&
        typeof parsed[0] === 'string' &&
        typeof parsed[1] === 'string'
    ) {
        return { platform: parsed[0], id: parsed[1] };
    }
    return null;
}

/** 两个媒体引用是否指向同一首（只看 platform + id，忽略其它字段） */
export function isSameMediaRef(a: MediaRef, b: MediaRef): boolean {
    return a.platform === b.platform && a.id === b.id;
}

/**
 * 媒体身份的定长十六进制摘要，用作按歌存文件时的文件名
 * 不能直接拿 id 当文件名：它的字符集由插件决定，可能含 `/`、超长或含控制字符
 * 输入取 mediaKey 而非拼接，沿用它「字段含分隔符也不撞键」的编码
 *
 * **输出是冻结的持久化契约**：自定义歌词等不可再生的文件按它命名，改算法或改
 * mediaKey 的编码都会让存量文件全部失联，还会被孤儿清理当成无主文件删掉。
 * 要改必须先写迁移，单测里锁了一个固定 ref 的精确摘要防误改
 */
export function mediaHash(ref: MediaRef): string {
    return CryptoJS.SHA256(mediaKey(ref)).toString();
}

/**
 * 将不可信来源（持久化数据或外部输入）规范为合法 MusicItem：platform 和 id 均不能为空
 * legacy 数字 id 统一转换为字符串，以满足 MediaRef.id 契约；无法规范化时返回 null
 * id 已是非空字符串时原样返回，避免不必要的复制
 */
export function coerceMusicItem(value: unknown): MusicItem | null {
    if (typeof value !== 'object' || value === null) {
        return null;
    }
    const { platform, id } = value as { platform?: unknown; id?: unknown };
    if (typeof platform !== 'string' || platform.length === 0) {
        return null;
    }
    if (typeof id === 'string' && id.length > 0) {
        return value as MusicItem;
    }
    if (typeof id === 'number' && Number.isFinite(id)) {
        return { ...(value as MusicItem), id: String(id) };
    }
    return null;
}

/** 歌词正文：非空白字符串（插件常给只有空白的占位） */
export function isNonBlankLyric(value: unknown): value is string {
    return typeof value === 'string' && value.trim() !== '';
}

/** 旧歌词协议里的歌词地址：只认 http(s) */
export function isLyricUrl(value: unknown): value is string {
    return typeof value === 'string' && /^https?:\/\//i.test(value);
}

/** 裸本地路径 → file:// URI：已带 scheme 原样返回，否则每段 encodeURIComponent 编码（含 # ? % 空格 中文安全，media3 会解码） */
export function localPathToUri(path: string): string {
    if (/^[a-z]+:\/\//i.test(path)) {
        return path;
    }
    return `file://${path.split('/').map(encodeURIComponent).join('/')}`;
}

/**
 * 本地文件锚点（mediaMeta.getLocalFiles 的 path）→ file:// URI
 * 新版锚点是裸路径；0.x 锚点是 `'file://' + 原始路径`（未编码），直接交给 localPathToUri 会原样返回，
 * 文件名里的 # / % 被播放器当成 URI 语法而打不开。先剥 scheme 再按裸路径编码（不 decode，见 stripFileScheme）
 */
export function localAnchorToUri(path: string): string {
    return localPathToUri(stripFileScheme(path));
}

/** file:// URI → 裸本地路径：剥 file:// + 每段 decodeURIComponent（与 localPathToUri 对称）；非 file:// 原样返回 */
export function uriToLocalPath(uri: string): string {
    if (!uri.startsWith('file://')) {
        return uri;
    }
    return uri
        .slice('file://'.length)
        .split('/')
        .map(decodeURIComponent)
        .join('/');
}

/** 去空白并转小写，用于模糊匹配；插件返回的畸形字段按空串处理 */
export function normalizeMatchText(value: unknown): string {
    return (typeof value === 'string' ? value : '')
        .toLowerCase()
        .replace(/\s+/g, '');
}

/** 跨插件搜同一首歌时用的标题：非空 alias 优先，否则回落 title；查询和匹配必须共用这一规则 */
export function similarSearchTitle(item: MusicItem): string {
    const alias = typeof item.alias === 'string' ? item.alias.trim() : '';
    if (alias) {
        return alias;
    }
    return typeof item.title === 'string' ? item.title.trim() : '';
}

/** 归一化编辑距离比例：0=相同、1=完全不同；两边都空按最差处理，超长文本只认完整相等 */
function matchDistanceRatio(a: string, b: string): number {
    const maxLength = Math.max(a.length, b.length);
    if (maxLength === 0) {
        return 1;
    }
    if (a === b) {
        return 0;
    }
    if (maxLength > MATCH_TEXT_MAX_LENGTH) {
        return 1;
    }
    return minDistance(a, b) / maxLength;
}

/**
 * 从别的插件的搜索候选里挑与目标最像的一首：标题（按 similarSearchTitle）是门槛，歌手只负责择优
 * 标题分开算比例，避免「同歌手不同歌」被稀释接受；目标无标题或候选标题都不像则无匹配
 * 分档（档内按标题 + 歌手距离择优）：
 * 0 标题（含 alias）精确且歌手一致；1 原标题与歌手都完全一致（双方歌手非空，目标带 alias 时的回退）；
 * 2 标题精确但歌手不同（如撞名的翻唱）；3 模糊命中。回退不放宽模糊阈值
 */
export function pickSimilarMusic(
    target: MusicItem,
    candidates: readonly MusicItem[],
): MusicItem | null {
    const targetTitle = normalizeMatchText(similarSearchTitle(target));
    if (!targetTitle) {
        return null;
    }
    const targetArtist = normalizeMatchText(target.artist);
    const targetOriginalTitle = normalizeMatchText(target.title);
    /** 档位越小越优先，含义见函数注释 */
    let best: MusicItem | null = null;
    let bestTier = Infinity;
    let bestScore = Infinity;
    for (const candidate of candidates) {
        const candidateTitle = normalizeMatchText(candidate.title);
        const candidateArtist = normalizeMatchText(candidate.artist);
        const titleRatio = matchDistanceRatio(candidateTitle, targetTitle);
        const artistRatio = matchDistanceRatio(candidateArtist, targetArtist);
        let tier: number;
        if (titleRatio === 0 && candidateArtist === targetArtist) {
            tier = 0;
        } else if (
            targetOriginalTitle &&
            targetArtist &&
            candidateTitle === targetOriginalTitle &&
            candidateArtist === targetArtist
        ) {
            tier = 1;
        } else if (titleRatio === 0) {
            tier = 2;
        } else if (titleRatio <= SIMILAR_MATCH_DISTANCE_RATIO) {
            tier = 3;
        } else {
            continue;
        }
        const score = titleRatio + artistRatio;
        if (tier < bestTier || (tier === bestTier && score < bestScore)) {
            best = candidate;
            bestTier = tier;
            bestScore = score;
        }
    }
    return best;
}
