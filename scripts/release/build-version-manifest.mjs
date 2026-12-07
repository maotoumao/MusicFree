#!/usr/bin/env node
// 生成 App 更新检查读取的 release/version.json（字段与校验对齐 src/core/appUpdate 的 parseRelease）。
// 用法：node scripts/release/build-version-manifest.mjs \
//   --version 1.0.0 --notes release-notes.md --release-url <https://…> \
//   [--previous old-version.json] [--extra "https://a https://b"]
// 退出码：0 生成成功（stdout 为清单）；3 版本不高于当前清单，无需更新；1 输入不合法。
// 只为正式版生成：带预发布标识的版本一律拒绝，避免 0.x 与正式版用户被提示升级到测试版。

import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const MAX_VERSION_LENGTH = 64;
const MAX_CHANGELOG_LINES = 30;
const MAX_CHANGELOG_LINE_LENGTH = 200;
// 同样的内容英文约为中文的两倍长；changeLogEn 只有新版 App 读，单条上限单独放宽
const MAX_CHANGELOG_EN_LINE_LENGTH = 400;
const MAX_DOWNLOAD_URLS = 5;
const MAX_URL_LENGTH = 2048;
export const EXIT_NOT_NEWER = 3;
// 与 compare-versions 的 validateStrict 相同
const STRICT_SEMVER =
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;
const SECTION_TAGS = new Map([
    ['新增', '新增'],
    ['变更', '优化'],
    ['修复', '修复'],
    ['移除', '移除'],
    ['安全', '安全'],
    ['弃用', '弃用'],
    ['破坏性变更', '破坏性变更'],
]);
// 中英双语 changelog：中文小节之后的英文小节是同一批条目的译文。中文清单不收它们，英文清单只收它们
const ENGLISH_SECTION_TAGS = new Map([
    ['Added', 'New'],
    ['Changed', 'Improved'],
    ['Fixed', 'Fixed'],
    ['Removed', 'Removed'],
    ['Security', 'Security'],
    ['Deprecated', 'Deprecated'],
    ['Breaking Changes', 'Breaking'],
]);
// 只给开发者看的小节（构建、CI、发版流程、插件协议等）：留在 changelog 与 Release 页，不进 App 的更新弹窗
const DEVELOPER_SECTIONS = new Set(['开发者', 'Developers']);
// 条目末尾的 issue 引用「（#727）」「(#1, #2)」（后面可以跟句号）：弹窗里点不了，不带进清单；正文中间的不动
const ISSUE_REFS = /\s*[（(]\s*#\d+(?:\s*[,，、]\s*#\d+)*\s*[)）](?=[。.]?$)/;
// 条目正文（不含类型前缀）的建议长度，超了发版时提示
export const MAX_ENTRY_LENGTH = { zh: 40, en: 100 };

class InputError extends Error {}

function parseArgs(argv) {
    const args = {};
    for (let i = 0; i < argv.length; i += 2) {
        const key = argv[i];
        if (!key.startsWith('--') || argv[i + 1] === undefined) {
            throw new InputError(`参数格式错误：${key}`);
        }
        args[key.slice(2)] = argv[i + 1];
    }
    return args;
}

/** 校验正式版版本号（App 先去掉前导 v 再按严格 semver 校验，长度不超过 64） */
export function stableVersion(raw) {
    const version = String(raw ?? '')
        .trim()
        .replace(/^v/i, '');
    const match = version.match(STRICT_SEMVER);
    if (!match || version.length > MAX_VERSION_LENGTH) {
        throw new InputError(`版本号不合法：${raw}`);
    }
    if (match[4] !== undefined) {
        throw new InputError(`预发布版本不写入更新清单：${version}`);
    }
    return version;
}

/** 比较两个版本的 major.minor.patch；预发布低于同号正式版，构建元数据不参与比较 */
export function compareVersions(a, b) {
    const pa = a.match(STRICT_SEMVER);
    const pb = b.match(STRICT_SEMVER);
    for (let i = 1; i <= 3; i += 1) {
        const diff = Number(pa[i]) - Number(pb[i]);
        if (diff !== 0) {
            return Math.sign(diff);
        }
    }
    if (pa[4] === undefined && pb[4] !== undefined) {
        return 1;
    }
    if (pa[4] !== undefined && pb[4] === undefined) {
        return -1;
    }
    return 0;
}

/** markdown 行内格式 → 纯文本：链接与图片留文字，去掉强调与行内代码标记 */
function plainText(line) {
    const link = /!?\[((?:[^[\]]|\[[^\]]*\])*)\]\((?:[^()\s]|\([^()]*\))*(?:\s+"[^"]*")?\)/g;
    return line
        .replace(/!\[(?:[^[\]]|\[[^\]]*\])*\]\((?:[^()]|\([^()]*\))*\)/g, '')
        .replace(link, '$1')
        .replace(/(\*\*|__)(.+?)\1/g, '$2')
        .replace(/(^|[\s(（])\*([^*\s][^*]*?)\*(?=$|[\s)）,，.。;；:：!！?？])/g, '$1$2')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/\s+/g, ' ')
        .trim();
}

/** 按 UTF-16 码元截断（与 App 的 slice 口径一致），不切开代理对 */
function truncate(line, max) {
    if (line.length <= max) {
        return line;
    }
    let end = max - 1;
    const code = line.charCodeAt(end - 1);
    if (code >= 0xd800 && code <= 0xdbff) {
        end -= 1;
    }
    return `${line.slice(0, end)}…`;
}

/** 加小节前缀：中文【修复】，英文 [Fixed]；正文以该词开头时（「修复（了）…」「Fixed …」）换成前缀，不重复 */
function withTag(tag, text, english) {
    if (!tag) {
        return text;
    }
    const label = english ? `[${tag}]` : `【${tag}】`;
    if (text.startsWith(label)) {
        return text;
    }
    if (english) {
        // 只去掉独立的词「Fixed …」「Fixed: …」；「Newly …」「Fixed-width …」不动（tag 都是字母，无需转义）。
        // 剩下的首词全是小写才改首字母大写，「iOS」这类专名保持原样
        const rest = text.replace(new RegExp(`^${tag}(?:\\s*:\\s*|\\s+)`, 'i'), '');
        if (rest === text) {
            return `${label} ${text}`;
        }
        return `${label} ${/^[a-z]+\b/.test(rest) ? rest.charAt(0).toUpperCase() + rest.slice(1) : rest}`;
    }
    // 0.x 口吻常写「修复了…」「优化了…」，连同「了」一起换成前缀
    return `${label}${text.replace(new RegExp(`^${tag}了?[\\s:：，,]*`), '')}`;
}

/**
 * 更新说明 → 清单条目：顶层列表项（含续行），跳过代码块，去掉 issue 引用
 * - lang 'zh'（changeLog）：按所在小节加【新增】等前缀，跳过中文之后的英文译文小节；没有中文小节时照收（无前缀）
 * - lang 'en'（changeLogEn）：只收英文小节（Added / Fixed …），加 [New] 等前缀；没有英文小节时为空
 * - lang 'dev'：只收「开发者 / Developers」小节（无前缀），供发版脚本判断有没有条目
 * 「开发者 / Developers」小节不进 'zh' 和 'en'
 */
export function changeLogFromNotes(notes, lang = 'zh') {
    const english = lang === 'en';
    const developerOnly = lang === 'dev';
    const items = [];
    let tag = '';
    let seenChinese = false;
    // 英文清单在遇到英文小节之前一律不收
    let skip = english || developerOnly;
    /** 当前小节标题的级别；更深的子标题（如 #### Windows）沿用小节的前缀与跳过状态 */
    let sectionLevel = 0;
    let fence = null;
    let current = null;
    const flush = () => {
        if (current && !skip) {
            const text = plainText(current.text).replace(ISSUE_REFS, '');
            if (text) {
                items.push(
                    truncate(
                        withTag(current.tag, text, english),
                        english ? MAX_CHANGELOG_EN_LINE_LENGTH : MAX_CHANGELOG_LINE_LENGTH,
                    ),
                );
            }
        }
        current = null;
    };
    for (const raw of notes.split(/\r?\n/)) {
        // 围栏按 CommonMark：同字符、长度不短于开围栏才闭合
        const marker = raw.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
        if (fence) {
            if (
                marker &&
                marker[1][0] === fence[0] &&
                marker[1].length >= fence.length &&
                marker[2].trim() === ''
            ) {
                fence = null;
            }
            continue;
        }
        if (marker && !(marker[1][0] === '`' && marker[2].includes('`'))) {
            flush();
            fence = marker[1];
            continue;
        }
        const heading = raw.match(/^(#{2,6})\s+(.+?)\s*$/);
        if (heading) {
            flush();
            const level = heading[1].length;
            if (sectionLevel && level > sectionLevel) {
                continue;
            }
            const title = plainText(heading[2]);
            const chineseTag = SECTION_TAGS.get(title) ?? '';
            const englishTag = ENGLISH_SECTION_TAGS.get(title) ?? '';
            const developer = DEVELOPER_SECTIONS.has(title);
            seenChinese ||= Boolean(chineseTag);
            if (developerOnly) {
                tag = '';
                skip = !developer;
            } else if (english) {
                tag = englishTag;
                skip = !englishTag;
            } else {
                tag = chineseTag;
                skip = developer || (seenChinese && Boolean(englishTag));
            }
            sectionLevel = chineseTag || englishTag || developer ? level : 0;
            continue;
        }
        const item = raw.match(/^(?:[-*+]|\d+[.)])\s+(.+)$/);
        if (item) {
            flush();
            current = { tag, text: item[1] };
            continue;
        }
        if (current && /^\s+\S/.test(raw) && !/^\s+(?:[-*+]|\d+[.)])\s/.test(raw)) {
            current.text += ` ${raw.trim()}`;
            continue;
        }
        flush();
    }
    flush();
    return items;
}

/** 正文（去掉类型前缀）超过建议长度的条目；只用于发版提示 */
export function longEntries(notes, lang = 'zh') {
    const limit = MAX_ENTRY_LENGTH[lang === 'en' ? 'en' : 'zh'];
    return changeLogFromNotes(notes, lang).filter(
        item => item.replace(/^(?:【[^】]*】|\[[^\]]*\] )/, '').length > limit,
    );
}

/** 与 App 的 isAllowedDownloadUrl 同口径：小写 https:// 开头、能解析出主机、不超过 2048 字符 */
function isAllowedUrl(value) {
    if (typeof value !== 'string' || value.length > MAX_URL_LENGTH) {
        return false;
    }
    const trimmed = value.trim();
    if (!trimmed.startsWith('https://')) {
        return false;
    }
    try {
        return new URL(trimmed).hostname.length > 0;
    } catch {
        return false;
    }
}

/** 沿用旧清单时排除指向某个旧版本的 GitHub Release 页与直链 */
function isVersionSpecific(url) {
    try {
        const { hostname, pathname } = new URL(url.trim());
        return (
            hostname.toLowerCase() === 'github.com' &&
            /^\/[^/]+\/[^/]+\/releases\/(?:tag|download)\//i.test(pathname)
        );
    } catch {
        return false;
    }
}

/** 下载地址：额外地址（未填时沿用旧清单的通用地址）在前，本次 Release 页在后；0.x 客户端以首个为首选 */
export function downloadUrls(releaseUrl, extra, previous) {
    const extraText = String(extra ?? '').trim();
    const carried = extraText
        ? extraText.split(/\s+/)
        : (Array.isArray(previous?.download) ? previous.download : [])
              .filter(url => typeof url === 'string' && !isVersionSpecific(url))
              .map(url => url.trim());
    const urls = [...new Set([...carried, releaseUrl.trim()])];
    const invalid = urls.filter(url => !isAllowedUrl(url));
    if (invalid.length > 0) {
        throw new InputError(`下载地址不合法（须为小写 https://、不超过 2048 字符）：${invalid.join(' ')}`);
    }
    if (urls.length > MAX_DOWNLOAD_URLS) {
        throw new InputError(`下载地址最多 ${MAX_DOWNLOAD_URLS} 个，实际 ${urls.length} 个`);
    }
    return urls;
}

function readPrevious(path) {
    if (!path || !existsSync(path)) {
        return undefined;
    }
    try {
        return JSON.parse(readFileSync(path, 'utf8'));
    } catch (error) {
        throw new InputError(`当前清单无法解析：${error.message}`);
    }
}

function main() {
    const args = parseArgs(process.argv.slice(2));
    const version = stableVersion(args.version);
    if (!args.notes || !args['release-url']) {
        throw new InputError('缺少 --notes 或 --release-url');
    }
    const previous = readPrevious(args.previous);
    const previousVersion =
        typeof previous?.version === 'string'
            ? previous.version.trim().replace(/^v/i, '')
            : undefined;
    if (
        previousVersion &&
        STRICT_SEMVER.test(previousVersion) &&
        compareVersions(version, previousVersion) <= 0
    ) {
        process.stderr.write(
            `当前清单已是 ${previousVersion}，不高于它的 ${version} 无需更新清单\n`,
        );
        process.exit(EXIT_NOT_NEWER);
    }
    const notes = readFileSync(args.notes, 'utf8');
    const allItems = changeLogFromNotes(notes);
    if (allItems.length === 0) {
        // 只有开发者条目的版本照常发布，App 更新弹窗不显示更新内容
        if (changeLogFromNotes(notes, 'dev').length === 0) {
            throw new InputError('更新说明里没有可用的列表项');
        }
        process.stderr.write('更新说明里没有面向用户的条目，App 更新弹窗将不显示更新内容\n');
    }
    if (allItems.length > MAX_CHANGELOG_LINES) {
        process.stderr.write(
            `更新说明共 ${allItems.length} 条，清单只保留前 ${MAX_CHANGELOG_LINES} 条\n`,
        );
    }
    // 英文更新说明可选：没有英文小节就不写这个字段，App 回退显示 changeLog
    const englishItems = changeLogFromNotes(notes, 'en');
    if (englishItems.length > MAX_CHANGELOG_LINES) {
        process.stderr.write(
            `英文更新说明共 ${englishItems.length} 条，清单只保留前 ${MAX_CHANGELOG_LINES} 条\n`,
        );
    }
    const manifest = {
        version,
        changeLog: allItems.slice(0, MAX_CHANGELOG_LINES),
        ...(englishItems.length > 0
            ? { changeLogEn: englishItems.slice(0, MAX_CHANGELOG_LINES) }
            : {}),
        download: downloadUrls(args['release-url'], args.extra, previous),
    };
    process.stdout.write(`${JSON.stringify(manifest, null, 2)}\n`);
}

const entry = process.argv[1];
if (
    entry &&
    pathToFileURL(realpathSync(new URL(import.meta.url))).href ===
        pathToFileURL(realpathSync(entry)).href
) {
    try {
        main();
    } catch (error) {
        process.stderr.write(`${error.message}\n`);
        process.exit(1);
    }
}
