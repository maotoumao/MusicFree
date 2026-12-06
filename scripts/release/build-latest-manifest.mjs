#!/usr/bin/env node
// 生成 R2 上的 <app>/<product>/latest.json（--dl-base 传到应用目录为止），并计算该清理哪些旧版本目录。契约见同目录 DISTRIBUTION.md。
//
// 用法：
//   node scripts/release/build-latest-manifest.mjs latest \
//     --product android --release release.json --assets-dir assets \
//     --dl-base https://dl.catcat.work/musicfree [--previous old-latest.json] [--now 2026-12-02T00:00:00Z]
//     release.json 为 `gh release view <tag> --json tagName,body,publishedAt,url,isPrerelease,isDraft,assets` 的输出；
//     assets-dir 为 `gh release download <tag>` 下载的附件目录。stdout 输出新的 latest.json。
//   node scripts/release/build-latest-manifest.mjs prune \
//     --latest latest.json --listing listing.txt --current v1.0.0 [--previous old-latest.json] [--keep 2]
//     listing.txt 为 `aws s3 ls s3://<bucket>/<app>/<product>/` 的输出。stdout 每行一个应删除的 tag。
// 退出码：0 成功；1 输入不合法。

import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { changeLogFromNotes } from './build-version-manifest.mjs';

export const SCHEMA = 1;
const PRODUCTS = new Set(['android', 'desktop']);
const MAX_NOTES = 30;
const DEFAULT_KEEP = 2;
// 与 build-version-manifest.mjs 相同的严格 semver
const STRICT_SEMVER =
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;

export class InputError extends Error {}

/**
 * tag（须带前导 v）→ 版本号。不收构建元数据（+）：R2 键与下载地址里的 + 编码不一致，
 * 工作流里的 tag 校验与此同一口径。
 */
export function versionFromTag(tag) {
    const match = String(tag ?? '').match(/^v(.+)$/);
    if (!match || !STRICT_SEMVER.test(match[1]) || match[1].includes('+')) {
        throw new InputError(`tag 须为 v + 严格 semver（不含 +）：${tag}`);
    }
    return match[1];
}

/** 纯数字标识按大整数比较，避免超出安全整数后排错 */
function compareNumeric(a, b) {
    const x = BigInt(a);
    const y = BigInt(b);
    return x === y ? 0 : x > y ? 1 : -1;
}

export function isPrereleaseVersion(version) {
    return version.match(STRICT_SEMVER)?.[4] !== undefined;
}

/** 完整 semver 优先级比较（含预发布标识逐段比较），构建元数据不参与 */
export function compareSemver(a, b) {
    const pa = a.match(STRICT_SEMVER);
    const pb = b.match(STRICT_SEMVER);
    if (!pa || !pb) {
        throw new InputError(`版本号不合法：${pa ? b : a}`);
    }
    for (let i = 1; i <= 3; i += 1) {
        const diff = compareNumeric(pa[i], pb[i]);
        if (diff !== 0) {
            return diff;
        }
    }
    if (pa[4] === undefined || pb[4] === undefined) {
        return (pa[4] === undefined ? 1 : 0) - (pb[4] === undefined ? 1 : 0);
    }
    const ia = pa[4].split('.');
    const ib = pb[4].split('.');
    for (let i = 0; i < Math.max(ia.length, ib.length); i += 1) {
        if (ia[i] === undefined || ib[i] === undefined) {
            return ia[i] === undefined ? -1 : 1;
        }
        const na = /^\d+$/.test(ia[i]);
        const nb = /^\d+$/.test(ib[i]);
        if (na && nb) {
            const diff = compareNumeric(ia[i], ib[i]);
            if (diff !== 0) {
                return diff;
            }
        } else if (na !== nb) {
            return na ? -1 : 1;
        } else if (ia[i] !== ib[i]) {
            return ia[i] < ib[i] ? -1 : 1;
        }
    }
    return 0;
}

const VERSION_GROUP = '(.+)';
const ANDROID_ABI = new Map([
    ['arm64-v8a', 'arm64'],
    ['armeabi-v7a', 'armv7'],
    ['x86_64', 'x64'],
    ['x86', 'x86'],
    ['universal', 'universal'],
]);
const ANDROID_PATTERN = new RegExp(
    `^MusicFree-v${VERSION_GROUP}-(arm64-v8a|armeabi-v7a|x86_64|x86|universal)\\.apk$`,
);
const DESKTOP_PATTERNS = [
    {
        re: new RegExp(`^MusicFree-${VERSION_GROUP}-win32-x64-(setup|legacy-setup)\\.exe$`),
        to: m => ({ os: 'windows', arch: 'x64', kind: m[2] }),
    },
    {
        re: new RegExp(`^MusicFree-${VERSION_GROUP}-win32-x64-(portable|legacy-portable)\\.zip$`),
        to: m => ({ os: 'windows', arch: 'x64', kind: m[2] }),
    },
    {
        re: new RegExp(`^MusicFree-${VERSION_GROUP}-darwin-(x64|arm64)\\.dmg$`),
        to: m => ({ os: 'macos', arch: m[2], kind: 'dmg' }),
    },
    {
        re: new RegExp(`^MusicFree-${VERSION_GROUP}-darwin-x64-legacy\\.dmg$`),
        to: () => ({ os: 'macos', arch: 'x64', kind: 'legacy-dmg' }),
    },
    {
        re: new RegExp(`^MusicFree-${VERSION_GROUP}-linux-(amd64|arm64)\\.(deb|rpm)$`),
        to: m => ({ os: 'linux', arch: m[2] === 'amd64' ? 'x64' : 'arm64', kind: m[3] }),
    },
];

/**
 * 按契约表识别附件：返回 { os, arch, kind }；不在表内返回 null。
 * 文件名里的版本号与本次发布不一致视为产物错配，直接报错。
 */
export function classifyAsset(product, name, version) {
    let match = null;
    let info = null;
    if (product === 'android') {
        match = name.match(ANDROID_PATTERN);
        info = match && { os: 'android', arch: ANDROID_ABI.get(match[2]), kind: 'apk' };
    } else {
        for (const pattern of DESKTOP_PATTERNS) {
            match = name.match(pattern.re);
            if (match) {
                info = pattern.to(match);
                break;
            }
        }
    }
    if (!match) {
        return null;
    }
    if (match[1] !== version) {
        throw new InputError(`附件 ${name} 的版本号 ${match[1]} 与发布版本 ${version} 不一致`);
    }
    return info;
}

/** 正式版必须齐全的安装包（os-arch-kind）；预发布允许只发部分 */
export const REQUIRED_STABLE = {
    android: [
        'android-arm64-apk',
        'android-armv7-apk',
        'android-x64-apk',
        'android-x86-apk',
        'android-universal-apk',
    ],
    desktop: [
        'windows-x64-setup',
        'windows-x64-portable',
        'windows-x64-legacy-setup',
        'windows-x64-legacy-portable',
        'macos-x64-dmg',
        'macos-arm64-dmg',
        'macos-x64-legacy-dmg',
        'linux-x64-deb',
        'linux-x64-rpm',
        'linux-arm64-deb',
        'linux-arm64-rpm',
    ],
};

function assertProduct(product) {
    if (!PRODUCTS.has(product)) {
        throw new InputError(`product 须为 android 或 desktop：${product}`);
    }
}

function assertHttps(url, what) {
    if (typeof url !== 'string' || !url.startsWith('https://')) {
        throw new InputError(`${what} 须为 https:// 地址：${url}`);
    }
}

/**
 * GitHub Release + 本地附件摘要 → 契约里的 Release。
 * digests：Map<附件名, { size, sha256 }>，由调用方对下载下来的文件实际计算。
 */
export function buildRelease({ product, release, digests, dlBase }) {
    assertProduct(product);
    assertHttps(dlBase, 'dl-base');
    if (release.isDraft) {
        throw new InputError(`${release.tagName} 仍是草稿，不同步`);
    }
    const tag = release.tagName;
    const version = versionFromTag(tag);
    assertHttps(release.url, 'releaseUrl');
    const base = dlBase.replace(/\/+$/, '');
    const files = [];
    for (const asset of release.assets ?? []) {
        const local = digests.get(asset.name);
        if (!local) {
            throw new InputError(`附件 ${asset.name} 未下载到本地`);
        }
        if (local.size !== asset.size) {
            throw new InputError(
                `附件 ${asset.name} 大小不符：本地 ${local.size}，GitHub ${asset.size}`,
            );
        }
        const remoteDigest = typeof asset.digest === 'string' ? asset.digest : '';
        if (remoteDigest.startsWith('sha256:') && remoteDigest.slice(7) !== local.sha256) {
            throw new InputError(`附件 ${asset.name} 的 sha256 与 GitHub 记录不符`);
        }
        const info = classifyAsset(product, asset.name, version);
        if (!info) {
            continue;
        }
        assertHttps(asset.url, `附件 ${asset.name} 的下载地址`);
        files.push({
            name: asset.name,
            ...info,
            size: local.size,
            sha256: local.sha256,
            url: `${base}/${product}/${encodeURIComponent(tag)}/${encodeURIComponent(asset.name)}`,
            githubUrl: asset.url,
        });
    }
    if (files.length === 0) {
        throw new InputError(`${tag} 没有任何符合契约的安装包附件`);
    }
    // 预发布只看版本号；GitHub 上的预发布标记必须与之一致（例如网页上把正式版号勾成预发布）
    const prerelease = isPrereleaseVersion(version);
    if (Boolean(release.isPrerelease) !== prerelease) {
        throw new InputError(
            `${tag} 的 GitHub 预发布标记（${Boolean(release.isPrerelease)}）与版本号不一致：版本号带 "-" 才是预发布`,
        );
    }
    if (!prerelease) {
        // 正式版会推进所有用户的更新提示，缺任何一种包都会让对应设备的用户下载不到
        const present = new Set(files.map(f => `${f.os}-${f.arch}-${f.kind}`));
        const missing = REQUIRED_STABLE[product].filter(key => !present.has(key));
        if (missing.length > 0) {
            throw new InputError(`正式版 ${tag} 缺少安装包：${missing.join(', ')}`);
        }
    }
    files.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    return {
        version,
        tag,
        publishedAt: release.publishedAt,
        releaseUrl: release.url,
        notes: changeLogFromNotes(String(release.body ?? '')).slice(0, MAX_NOTES),
        files,
        prerelease,
    };
}

/** 校验旧 latest.json；不存在返回空清单，存在但不合契约就报错，避免悄悄覆盖 */
export function parsePrevious(product, text) {
    if (text === undefined) {
        return { schema: SCHEMA, product, updatedAt: null, stable: null, prerelease: null };
    }
    let data;
    try {
        data = JSON.parse(text);
    } catch (error) {
        throw new InputError(`旧 latest.json 无法解析：${error.message}`);
    }
    if (data?.schema !== SCHEMA || data?.product !== product) {
        throw new InputError(`旧 latest.json 的 schema / product 与预期不符`);
    }
    for (const key of ['stable', 'prerelease']) {
        const entry = data[key];
        if (entry === null) {
            continue;
        }
        // 清理旧版本靠 tag 判断引用关系，tag 与 version 对不上就宁可停下
        let valid = false;
        try {
            valid =
                typeof entry?.version === 'string' &&
                versionFromTag(entry.tag) === entry.version &&
                Array.isArray(entry.files);
        } catch {
            valid = false;
        }
        if (!valid) {
            throw new InputError(`旧 latest.json 的 ${key} 不合契约`);
        }
    }
    return data;
}

/**
 * 合并：正式版不回退；预发布版只在比 stable 新、且不比现有 prerelease 旧时写入；
 * stable 追上或超过 prerelease 时清空 prerelease。
 */
export function mergeLatest(previous, built, now) {
    const { prerelease: isPre, ...release } = built;
    let { stable, prerelease } = previous;
    if (!isPre) {
        if (!stable || compareSemver(release.version, stable.version) >= 0) {
            stable = release;
        }
    } else if (
        (!stable || compareSemver(release.version, stable.version) > 0) &&
        (!prerelease || compareSemver(release.version, prerelease.version) >= 0)
    ) {
        prerelease = release;
    }
    if (stable && prerelease && compareSemver(prerelease.version, stable.version) <= 0) {
        prerelease = null;
    }
    return {
        schema: SCHEMA,
        product: previous.product,
        updatedAt: now,
        stable: stable ?? null,
        prerelease: prerelease ?? null,
    };
}

/** `aws s3 ls s3://bucket/<product>/` 的输出 → 版本目录 tag 列表；不认识的目录不碰 */
export function tagsFromListing(listing) {
    const tags = [];
    for (const line of listing.split(/\r?\n/)) {
        const match = line.match(/^\s*PRE\s+(.+)\/\s*$/);
        if (!match) {
            continue;
        }
        try {
            versionFromTag(match[1]);
            tags.push(match[1]);
        } catch {
            // 非版本目录（人工放的东西）不参与清理
        }
    }
    return tags;
}

/** 保留最近 keep 个版本 + latest.json 引用的版本 + 本次同步的版本，其余返回待删 */
export function tagsToPrune({ tags, latest, previous = null, current, keep = DEFAULT_KEEP }) {
    if (!Number.isInteger(keep) || keep < 1) {
        throw new InputError(`keep 须为正整数：${keep}`);
    }
    const sorted = [...new Set(tags)].sort((a, b) =>
        compareSemver(versionFromTag(b), versionFromTag(a)),
    );
    const retained = new Set(sorted.slice(0, keep));
    // 旧 latest.json 引用的版本也保留：浏览器与边缘节点可能还缓存着它（max-age=300），晚一次同步再清理
    const refs = [latest?.stable?.tag, latest?.prerelease?.tag, previous?.stable?.tag, previous?.prerelease?.tag, current];
    for (const ref of refs) {
        if (ref) {
            retained.add(ref);
        }
    }
    return sorted.filter(tag => !retained.has(tag));
}

function sha256File(path) {
    return new Promise((resolve, reject) => {
        const hash = createHash('sha256');
        createReadStream(path)
            .on('error', reject)
            .on('data', chunk => hash.update(chunk))
            .on('end', () => resolve(hash.digest('hex')));
    });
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

function readJson(path, what) {
    try {
        return JSON.parse(readFileSync(path, 'utf8'));
    } catch (error) {
        throw new InputError(`${what} 无法读取：${error.message}`);
    }
}

async function runLatest(args) {
    const product = args.product;
    assertProduct(product);
    if (!args.release || !args['assets-dir'] || !args['dl-base']) {
        throw new InputError('缺少 --release、--assets-dir 或 --dl-base');
    }
    const release = readJson(args.release, 'release.json');
    const digests = new Map();
    for (const asset of release.assets ?? []) {
        const path = join(args['assets-dir'], asset.name);
        if (!existsSync(path)) {
            continue;
        }
        digests.set(asset.name, { size: statSync(path).size, sha256: await sha256File(path) });
    }
    const built = buildRelease({ product, release, digests, dlBase: args['dl-base'] });
    const previousText =
        args.previous && existsSync(args.previous) ? readFileSync(args.previous, 'utf8') : undefined;
    const previous = parsePrevious(product, previousText);
    const now = args.now ?? new Date().toISOString();
    process.stdout.write(`${JSON.stringify(mergeLatest(previous, built, now), null, 2)}\n`);
}

function runPrune(args) {
    if (!args.latest || !args.listing || !args.current) {
        throw new InputError('缺少 --latest、--listing 或 --current');
    }
    const latest = readJson(args.latest, 'latest.json');
    const previous =
        args.previous && existsSync(args.previous) ? readJson(args.previous, '旧 latest.json') : null;
    const tags = tagsFromListing(readFileSync(args.listing, 'utf8'));
    const keep = args.keep === undefined ? DEFAULT_KEEP : Number(args.keep);
    for (const tag of tagsToPrune({ tags, latest, previous, current: args.current, keep })) {
        process.stdout.write(`${tag}\n`);
    }
}

const entry = process.argv[1];
if (
    entry &&
    pathToFileURL(realpathSync(new URL(import.meta.url))).href ===
        pathToFileURL(realpathSync(entry)).href
) {
    const [command, ...rest] = process.argv.slice(2);
    Promise.resolve()
        .then(() => {
            const args = parseArgs(rest);
            if (command === 'latest') {
                return runLatest(args);
            }
            if (command === 'prune') {
                return runPrune(args);
            }
            throw new InputError(`未知子命令：${command}（latest | prune）`);
        })
        .catch(error => {
            process.stderr.write(`${error.message}\n`);
            process.exit(1);
        });
}
