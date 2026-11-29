#!/usr/bin/env node
// 生成 App 更新检查读取的 release/version.json（字段与限制见 src/core/appUpdate）。
// 用法：node scripts/release/build-version-manifest.mjs \
//   --version 1.0.0 --notes release-notes.md --release-url <https://…> \
//   [--previous old-version.json] [--extra "https://a https://b"]
// 结果写到 stdout；changeLog 取更新说明里的列表项，下载地址 = 本次 Release 页 + 额外地址
// （未给 --extra 时沿用上一份清单里非 GitHub Release 页的地址）。

import { readFileSync } from 'node:fs';

const MAX_CHANGELOG_LINES = 30;
const MAX_CHANGELOG_LINE_LENGTH = 200;
const MAX_DOWNLOAD_URLS = 5;
const STRICT_SEMVER =
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const SECTION_TAGS = new Map([
    ['新增', '新增'],
    ['变更', '优化'],
    ['修复', '修复'],
    ['移除', '移除'],
    ['安全', '安全'],
]);

function parseArgs(argv) {
    const args = {};
    for (let i = 0; i < argv.length; i += 2) {
        const key = argv[i];
        if (!key.startsWith('--') || argv[i + 1] === undefined) {
            throw new Error(`参数格式错误：${key}`);
        }
        args[key.slice(2)] = argv[i + 1];
    }
    return args;
}

/** markdown 行内格式 → 纯文本：链接留文字，去掉强调与行内代码标记 */
function plainText(line) {
    return line
        .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .replace(/(\*\*|__)(.+?)\1/g, '$2')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/\s+/g, ' ')
        .trim();
}

function truncate(line) {
    const chars = Array.from(line);
    return chars.length <= MAX_CHANGELOG_LINE_LENGTH
        ? line
        : `${chars.slice(0, MAX_CHANGELOG_LINE_LENGTH - 1).join('')}…`;
}

/** 更新说明 → changeLog：只取顶层列表项，按所在小节加【新增】等前缀；超出条数时截断 */
export function changeLogFromNotes(notes) {
    const lines = [];
    let tag = '';
    for (const raw of notes.split(/\r?\n/)) {
        const heading = raw.match(/^#{2,6}\s+(.+?)\s*$/);
        if (heading) {
            tag = SECTION_TAGS.get(plainText(heading[1])) ?? '';
            continue;
        }
        const item = raw.match(/^[-*+]\s+(.+)$/);
        if (!item) {
            continue;
        }
        const text = plainText(item[1]);
        if (text) {
            // 条目本身以同名动词开头时不再重复前缀
            const prefixed = tag && !text.startsWith(tag) ? `【${tag}】${text}` : text;
            lines.push(truncate(prefixed));
        }
    }
    return lines.slice(0, MAX_CHANGELOG_LINES);
}

function isHttpsUrl(value) {
    if (typeof value !== 'string') {
        return false;
    }
    try {
        return new URL(value.trim()).protocol === 'https:';
    } catch {
        return false;
    }
}

function isReleasePage(url) {
    return /^https:\/\/github\.com\/[^/]+\/[^/]+\/releases\/tag\//.test(url);
}

export function downloadUrls(releaseUrl, extra, previous) {
    const carried = extra
        ? extra.split(/[\s,]+/).filter(Boolean)
        : (Array.isArray(previous?.download) ? previous.download : []).filter(
              url => typeof url === 'string' && !isReleasePage(url.trim()),
          );
    const urls = [releaseUrl, ...carried].map(url => String(url).trim());
    const invalid = urls.filter(url => !isHttpsUrl(url));
    if (invalid.length > 0) {
        throw new Error(`下载地址必须是 https：${invalid.join(', ')}`);
    }
    return [...new Set(urls)].slice(0, MAX_DOWNLOAD_URLS);
}

function main() {
    const args = parseArgs(process.argv.slice(2));
    const version = String(args.version ?? '').replace(/^v/i, '');
    if (!STRICT_SEMVER.test(version)) {
        throw new Error(`版本号不是严格的 semver：${args.version}`);
    }
    if (!args.notes || !args['release-url']) {
        throw new Error('缺少 --notes 或 --release-url');
    }
    const changeLog = changeLogFromNotes(readFileSync(args.notes, 'utf8'));
    if (changeLog.length === 0) {
        throw new Error('更新说明里没有可用的列表项');
    }
    let previous;
    if (args.previous) {
        try {
            previous = JSON.parse(readFileSync(args.previous, 'utf8'));
        } catch {
            previous = undefined;
        }
    }
    const manifest = {
        version,
        changeLog,
        download: downloadUrls(args['release-url'], args.extra, previous),
    };
    process.stdout.write(`${JSON.stringify(manifest, null, 2)}\n`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
    try {
        main();
    } catch (error) {
        process.stderr.write(`${error.message}\n`);
        process.exit(1);
    }
}
