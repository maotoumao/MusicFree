#!/usr/bin/env node
// 发布新版本：校验版本号，把 changelog 里 Unreleased 的内容归到新版本标题下。版本号由工作流用 npm version 改。
// 用法：node scripts/release/prepare-release.mjs --version 1.0.2 --changelog changelog.md --package package.json --date 2026-12-05
// 正式版的 Unreleased 缺英文条目、没有面向用户的条目、条目过长时只输出 ::warning::，不拦。
// 退出码：0 已改写 changelog；4 package.json 已是这个版本（上次已准备好，直接沿用）；1 输入不合法。
// 两种标题写法都认，按仓库原有习惯改写：
//   "## [Unreleased]"（手机版）：保留空的 Unreleased，在它下面插入 "## [1.0.2] - 日期"；
//   "## Unreleased"（桌面版）：把标题原地改成 "## 1.0.2 - 日期"。
// 两个 App 仓库各存一份，内容保持一致。

import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import { compareSemver, InputError, isPrereleaseVersion, versionFromTag } from './build-latest-manifest.mjs';
import { changeLogFromNotes, longEntries, MAX_ENTRY_LENGTH } from './build-version-manifest.mjs';

export const EXIT_ALREADY_PREPARED = 4;

const UNRELEASED = /^## (\[Unreleased\]|Unreleased)\s*$/i;

/** 去掉前导 v 并按严格 semver（不含 +）校验 */
export function normalizeVersion(raw) {
    return versionFromTag(`v${String(raw ?? '').trim().replace(/^v/i, '')}`);
}

/** 是否已有这个版本的小节（"## [1.0.2]" 或 "## 1.0.2"，后面可跟日期） */
export function hasSection(text, version) {
    return text.split('\n').some(raw => {
        const line = raw.replace(/\r$/, '');
        return [`## [${version}]`, `## ${version}`].some(h => line === h || line.startsWith(`${h} `));
    });
}

/** Unreleased 小节在行数组里的范围：标题行 start（没有为 -1），正文到 end（不含）为止 */
function unreleasedRange(lines) {
    const start = lines.findIndex(line => UNRELEASED.test(line.replace(/\r$/, '')));
    let end = start + 1;
    while (start !== -1 && end < lines.length && !lines[end].startsWith('## ')) {
        end += 1;
    }
    return { start, end };
}

/** Unreleased 小节的正文；没有 Unreleased 时为空串 */
function unreleasedNotes(text) {
    const lines = text.split('\n');
    const { start, end } = unreleasedRange(lines);
    return start === -1 ? '' : lines.slice(start + 1, end).join('\n');
}

/** Unreleased 里有没有英文条目（与 build-version-manifest.mjs 的 changeLogEn 同一口径）；没有 Unreleased 时为 false */
export function hasEnglishEntries(text) {
    return changeLogFromNotes(unreleasedNotes(text), 'en').length > 0;
}

/** 正式版发版前对 Unreleased 的提示（GitHub Actions 的 ::warning:: 行），不拦 */
export function releaseWarnings(text) {
    const notes = unreleasedNotes(text);
    const warnings = [];
    const userEntries = changeLogFromNotes(notes).length > 0;
    if (!userEntries) {
        warnings.push('changelog 的 Unreleased 没有面向用户的条目（只有「开发者」小节），App 更新弹窗将不显示更新内容');
    }
    if (userEntries && !hasEnglishEntries(text)) {
        warnings.push('changelog 的 Unreleased 没有英文条目（Added / Changed / Fixed …），英文界面的用户将看到中文更新说明');
    }
    for (const lang of ['zh', 'en']) {
        for (const item of longEntries(notes, lang)) {
            warnings.push(`条目正文超过 ${MAX_ENTRY_LENGTH[lang]} ${lang === 'en' ? '个字符' : '字'}，请精简：${item}`);
        }
    }
    return warnings.map(warning => `::warning::${warning}\n`).join('');
}

/**
 * 把 Unreleased 的内容归到新版本下，返回新的 changelog 文本。
 * 正式版要求 Unreleased 至少有一条条目（面向用户的或「开发者」小节的，与 build-version-manifest.mjs 同一口径）；
 * 预发布允许没有条目、甚至没有 Unreleased 标题，这时原样返回（发布时用 GitHub 自动生成的说明）。
 */
export function releaseChangelog(text, version, date) {
    if (hasSection(text, version)) {
        throw new InputError(`changelog 已有 ${version} 的小节`);
    }
    const lines = text.split('\n');
    const { start, end } = unreleasedRange(lines);
    if (start === -1) {
        if (isPrereleaseVersion(version)) {
            return text;
        }
        throw new InputError('changelog 里没有 "## [Unreleased]" 或 "## Unreleased" 标题');
    }
    const notes = lines.slice(start + 1, end).join('\n');
    if (changeLogFromNotes(notes).length === 0 && changeLogFromNotes(notes, 'dev').length === 0) {
        if (isPrereleaseVersion(version)) {
            return text;
        }
        throw new InputError('changelog 的 Unreleased 里没有条目，正式版需要先写更新内容');
    }
    const eol = lines[start].endsWith('\r') ? '\r' : '';
    if (lines[start].replace(/\r$/, '').includes('[')) {
        lines.splice(start + 1, 0, eol, `## [${version}] - ${date}${eol}`);
    } else {
        lines[start] = `## ${version} - ${date}${eol}`;
    }
    return lines.join('\n');
}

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

function run(args) {
    for (const name of ['version', 'changelog', 'package', 'date']) {
        if (!args[name]) {
            throw new InputError(`缺少参数 --${name}`);
        }
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(args.date)) {
        throw new InputError(`日期须为 YYYY-MM-DD：${args.date}`);
    }
    const version = normalizeVersion(args.version);
    const current = JSON.parse(readFileSync(args.package, 'utf8')).version;
    const order = compareSemver(version, current);
    const changelog = readFileSync(args.changelog, 'utf8');
    if (order < 0) {
        throw new InputError(`新版本 ${version} 低于当前版本 ${current}`);
    }
    if (order === 0) {
        if (!isPrereleaseVersion(version) && !hasSection(changelog, version)) {
            throw new InputError(`package.json 已是 ${version}，但 changelog 没有它的小节`);
        }
        return EXIT_ALREADY_PREPARED;
    }
    writeFileSync(args.changelog, releaseChangelog(changelog, version, args.date));
    // 英文可选、条目长度是建议：只提示，App 对英文用户回退显示中文
    if (!isPrereleaseVersion(version)) {
        process.stdout.write(releaseWarnings(changelog));
    }
    return 0;
}

const entry = process.argv[1];
if (
    entry &&
    pathToFileURL(realpathSync(new URL(import.meta.url))).href ===
        pathToFileURL(realpathSync(entry)).href
) {
    try {
        process.exit(run(parseArgs(process.argv.slice(2))));
    } catch (error) {
        process.stderr.write(`${error.message}\n`);
        process.exit(1);
    }
}
