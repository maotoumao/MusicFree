// 运行：node --test 'scripts/release/test/*.test.mjs'
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
    buildRelease,
    classifyAsset,
    compareSemver,
    InputError,
    mergeLatest,
    REQUIRED_STABLE,
    parsePrevious,
    tagsFromListing,
    tagsToPrune,
    versionFromTag,
} from '../build-latest-manifest.mjs';

const SCRIPT = fileURLToPath(new URL('../build-latest-manifest.mjs', import.meta.url));
const DL = 'https://dl.catcat.work/musicfree';
const SHA = 'a'.repeat(64);
const ABIS = ['arm64-v8a', 'armeabi-v7a', 'x86_64', 'x86', 'universal'];
const ALL_APKS = ABIS.map(abi => `MusicFree-v1.0.0-${abi}.apk`);

function asset(name, size = 10, extra = {}) {
    return {
        name,
        size,
        url: `https://github.com/maotoumao/MusicFree/releases/download/v1.0.0/${name}`,
        ...extra,
    };
}

function release(overrides = {}) {
    return {
        tagName: 'v1.0.0',
        body: '## 新增\n- 下载页\n## 修复\n- 闪退',
        publishedAt: '2026-12-01T16:00:00Z',
        url: 'https://github.com/maotoumao/MusicFree/releases/tag/v1.0.0',
        isPrerelease: false,
        isDraft: false,
        assets: [...ALL_APKS.map(name => asset(name)), asset('SHA256SUMS.txt')],
        ...overrides,
    };
}

function digestsFor(rel) {
    return new Map(rel.assets.map(a => [a.name, { size: a.size, sha256: SHA }]));
}

function built(version, prerelease = false) {
    return {
        version,
        tag: `v${version}`,
        publishedAt: 'x',
        releaseUrl: 'https://x',
        notes: [],
        files: [],
        prerelease,
    };
}

const EMPTY = parsePrevious('android', undefined);

test('compareSemver 遵循 semver 优先级', () => {
    const ordered = [
        '1.0.0-alpha',
        '1.0.0-alpha.1',
        '1.0.0-alpha.beta',
        '1.0.0-beta',
        '1.0.0-beta.2',
        '1.0.0-beta.11',
        '1.0.0-rc.1',
        '1.0.0',
        '1.0.1',
        '1.10.0',
    ];
    for (let i = 0; i + 1 < ordered.length; i += 1) {
        assert.equal(compareSemver(ordered[i], ordered[i + 1]), -1, `${ordered[i]} < ${ordered[i + 1]}`);
        assert.equal(compareSemver(ordered[i + 1], ordered[i]), 1, `${ordered[i + 1]} > ${ordered[i]}`);
    }
    assert.equal(compareSemver('1.0.0+build.1', '1.0.0'), 0);
    // 超出安全整数的数字标识仍按数值比较
    assert.equal(compareSemver('1.0.0-beta.9007199254740992', '1.0.0-beta.9007199254740993'), -1);
    assert.equal(compareSemver('9007199254740993.0.0', '9007199254740992.0.0'), 1);
});

test('versionFromTag 要求前导 v 与严格 semver', () => {
    assert.equal(versionFromTag('v1.2.3-beta.1'), '1.2.3-beta.1');
    for (const bad of ['1.2.3', 'v1.2', 'v01.2.3', 'release', 'v1.2.3+build.1']) {
        assert.throws(() => versionFromTag(bad), InputError, bad);
    }
});

test('classifyAsset 覆盖契约表的全部手机版与桌面版文件名', () => {
    const v = '1.0.0-beta.1';
    const cases = [
        ['android', `MusicFree-v${v}-arm64-v8a.apk`, 'android', 'arm64', 'apk'],
        ['android', `MusicFree-v${v}-armeabi-v7a.apk`, 'android', 'armv7', 'apk'],
        ['android', `MusicFree-v${v}-x86_64.apk`, 'android', 'x64', 'apk'],
        ['android', `MusicFree-v${v}-x86.apk`, 'android', 'x86', 'apk'],
        ['android', `MusicFree-v${v}-universal.apk`, 'android', 'universal', 'apk'],
        ['desktop', `MusicFree-${v}-win32-x64-setup.exe`, 'windows', 'x64', 'setup'],
        ['desktop', `MusicFree-${v}-win32-x64-portable.zip`, 'windows', 'x64', 'portable'],
        ['desktop', `MusicFree-${v}-win32-x64-legacy-setup.exe`, 'windows', 'x64', 'legacy-setup'],
        ['desktop', `MusicFree-${v}-win32-x64-legacy-portable.zip`, 'windows', 'x64', 'legacy-portable'],
        ['desktop', `MusicFree-${v}-darwin-x64.dmg`, 'macos', 'x64', 'dmg'],
        ['desktop', `MusicFree-${v}-darwin-arm64.dmg`, 'macos', 'arm64', 'dmg'],
        ['desktop', `MusicFree-${v}-darwin-x64-legacy.dmg`, 'macos', 'x64', 'legacy-dmg'],
        ['desktop', `MusicFree-${v}-linux-amd64.deb`, 'linux', 'x64', 'deb'],
        ['desktop', `MusicFree-${v}-linux-arm64.deb`, 'linux', 'arm64', 'deb'],
        ['desktop', `MusicFree-${v}-linux-amd64.rpm`, 'linux', 'x64', 'rpm'],
        ['desktop', `MusicFree-${v}-linux-arm64.rpm`, 'linux', 'arm64', 'rpm'],
    ];
    for (const [product, name, os, arch, kind] of cases) {
        assert.deepEqual(classifyAsset(product, name, v), { os, arch, kind }, name);
    }
});

test('classifyAsset：契约外的附件返回 null，扩展名与种类不配也不认', () => {
    for (const [product, name] of [
        ['android', 'SHA256SUMS.txt'],
        ['android', 'app-arm64-v8a-release.apk'],
        ['android', 'MusicFree-v1.0.0-arm64-v8a-debug.apk'],
        ['android', 'MusicFree-1.0.0-win32-x64-setup.exe'],
        ['desktop', 'MusicFree-v1.0.0-arm64-v8a.apk'],
        ['desktop', 'MusicFree-1.0.0-win32-x64-setup.zip'],
        ['desktop', 'MusicFree-1.0.0-win32-x64-portable.exe'],
        ['desktop', 'MusicFree-1.0.0-darwin-arm64.zip'],
        ['desktop', 'MusicFree-1.0.0-darwin-arm64-legacy.dmg'],
    ]) {
        assert.equal(classifyAsset(product, name, '1.0.0'), null, name);
    }
});

test('classifyAsset：文件名版本号与发布版本不一致时报错', () => {
    assert.throws(
        () => classifyAsset('android', 'MusicFree-v0.9.0-arm64-v8a.apk', '1.0.0'),
        /不一致/,
    );
    assert.throws(
        () => classifyAsset('desktop', 'MusicFree-1.0.0-beta.1-darwin-x64.dmg', '1.0.0'),
        /不一致/,
    );
});

test('buildRelease 只收录契约内文件，地址指向 R2 与 GitHub，并保留 SHA 与大小', () => {
    const rel = release();
    const out = buildRelease({ product: 'android', release: rel, digests: digestsFor(rel), dlBase: `${DL}/` });
    assert.equal(out.version, '1.0.0');
    assert.equal(out.prerelease, false);
    assert.deepEqual(out.notes, ['【新增】下载页', '【修复】闪退']);
    assert.deepEqual(out.files.map(f => f.name), [...ALL_APKS].sort());
    assert.deepEqual(out.files[0], {
        name: 'MusicFree-v1.0.0-arm64-v8a.apk',
        os: 'android',
        arch: 'arm64',
        kind: 'apk',
        size: 10,
        sha256: SHA,
        url: `${DL}/android/v1.0.0/MusicFree-v1.0.0-arm64-v8a.apk`,
        githubUrl: 'https://github.com/maotoumao/MusicFree/releases/download/v1.0.0/MusicFree-v1.0.0-arm64-v8a.apk',
    });
});

test('buildRelease：预发布只看版本号，GitHub 标记与之不一致时拒绝', () => {
    const flagged = release({ isPrerelease: true });
    assert.throws(
        () => buildRelease({ product: 'android', release: flagged, digests: digestsFor(flagged), dlBase: DL }),
        /预发布标记/,
    );
    const unflagged = release({
        tagName: 'v1.1.0-beta.1',
        assets: [asset('MusicFree-v1.1.0-beta.1-arm64-v8a.apk')],
    });
    assert.throws(
        () => buildRelease({ product: 'android', release: unflagged, digests: digestsFor(unflagged), dlBase: DL }),
        /预发布标记/,
    );
    const named = release({
        tagName: 'v1.1.0-beta.1',
        isPrerelease: true,
        assets: [asset('MusicFree-v1.1.0-beta.1-arm64-v8a.apk')],
    });
    assert.equal(
        buildRelease({ product: 'android', release: named, digests: digestsFor(named), dlBase: DL }).prerelease,
        true,
    );
});

test('buildRelease 拒绝草稿、缺附件、大小或 sha256 不符、没有安装包、非 https', () => {
    const rel = release();
    const ok = digestsFor(rel);
    const cases = [
        [{ release: release({ isDraft: true }) }, /草稿/],
        [{ digests: new Map() }, /未下载/],
        [
            {
                digests: new Map([...ok, ['MusicFree-v1.0.0-universal.apk', { size: 11, sha256: SHA }]]),
            },
            /大小不符/,
        ],
        [
            {
                release: release({
                    assets: [asset('MusicFree-v1.0.0-arm64-v8a.apk', 10, { digest: `sha256:${'b'.repeat(64)}` })],
                }),
            },
            /sha256/,
        ],
        [{ release: release({ assets: [asset('SHA256SUMS.txt')] }) }, /没有任何/],
        [{ dlBase: 'http://dl.catcat.work' }, /https/],
        [{ product: 'ios' }, /product/],
    ];
    for (const [override, pattern] of cases) {
        const input = { product: 'android', release: rel, digests: ok, dlBase: DL, ...override };
        if (override.release && !override.digests) {
            input.digests = digestsFor(override.release);
        }
        assert.throws(() => buildRelease(input), pattern);
    }
});

test('buildRelease 接受与本地一致的 GitHub digest', () => {
    const rel = release({
        assets: ALL_APKS.map(name => asset(name, 10, { digest: `sha256:${SHA}` })),
    });
    assert.equal(
        buildRelease({ product: 'android', release: rel, digests: digestsFor(rel), dlBase: DL }).files.length,
        5,
    );
});

test('buildRelease：正式版缺任何一种安装包都拒绝，预发布可以只发部分', () => {
    for (const missing of ALL_APKS) {
        const rel = release({ assets: ALL_APKS.filter(n => n !== missing).map(n => asset(n)) });
        assert.throws(
            () => buildRelease({ product: 'android', release: rel, digests: digestsFor(rel), dlBase: DL }),
            /缺少安装包/,
            missing,
        );
    }
    const partialPre = release({
        tagName: 'v1.1.0-beta.1',
        isPrerelease: true,
        assets: [asset('MusicFree-v1.1.0-beta.1-arm64-v8a.apk')],
    });
    assert.equal(
        buildRelease({ product: 'android', release: partialPre, digests: digestsFor(partialPre), dlBase: DL }).files.length,
        1,
    );
    const desktopNames = REQUIRED_STABLE.desktop.map(key => {
        const [os, arch, ...kind] = key.split('-');
        const k = kind.join('-');
        if (os === 'windows') {
            return `MusicFree-1.0.0-win32-x64-${k}.${k.endsWith('setup') ? 'exe' : 'zip'}`;
        }
        if (os === 'macos') {
            return `MusicFree-1.0.0-darwin-${arch}${k === 'legacy-dmg' ? '-legacy' : ''}.dmg`;
        }
        return `MusicFree-1.0.0-linux-${arch === 'x64' ? 'amd64' : arch}.${k}`;
    });
    const desktop = release({ assets: desktopNames.map(n => asset(n)) });
    assert.equal(
        buildRelease({ product: 'desktop', release: desktop, digests: digestsFor(desktop), dlBase: DL }).files.length,
        11,
    );
    const desktopMissing = release({ assets: desktopNames.slice(1).map(n => asset(n)) });
    assert.throws(
        () => buildRelease({ product: 'desktop', release: desktopMissing, digests: digestsFor(desktopMissing), dlBase: DL }),
        /windows-x64-setup/,
    );
    const noMacLegacy = release({ assets: desktopNames.filter(n => !n.endsWith('-legacy.dmg')).map(n => asset(n)) });
    assert.throws(
        () => buildRelease({ product: 'desktop', release: noMacLegacy, digests: digestsFor(noMacLegacy), dlBase: DL }),
        /macos-x64-legacy-dmg/,
    );
});

test('parsePrevious：不存在给空清单，内容不合契约报错', () => {
    assert.deepEqual(EMPTY, { schema: 1, product: 'android', updatedAt: null, stable: null, prerelease: null });
    assert.throws(() => parsePrevious('android', '{'), /无法解析/);
    assert.throws(() => parsePrevious('android', JSON.stringify({ ...EMPTY, product: 'desktop' })), /schema/);
    assert.throws(() => parsePrevious('android', JSON.stringify({ ...EMPTY, schema: 2 })), /schema/);
    assert.throws(() => parsePrevious('android', JSON.stringify({ ...EMPTY, stable: {} })), /stable/);
    const entry = { version: '1.0.0', tag: 'v1.0.0', files: [] };
    assert.equal(parsePrevious('android', JSON.stringify({ ...EMPTY, stable: entry })).stable.tag, 'v1.0.0');
    for (const broken of [
        { version: '1.0.0', files: [] },
        { version: '1.0.0', tag: 'v1.0.1', files: [] },
        { version: '1.0.0', tag: '1.0.0', files: [] },
        { version: '1.0.0', tag: 'v1.0.0' },
    ]) {
        assert.throws(
            () => parsePrevious('android', JSON.stringify({ ...EMPTY, prerelease: broken })),
            /prerelease/,
            JSON.stringify(broken),
        );
    }
});

test('mergeLatest：正式版前进、不回退', () => {
    const a = mergeLatest(EMPTY, built('1.0.0'), 't1');
    assert.equal(a.stable.version, '1.0.0');
    assert.equal(a.updatedAt, 't1');
    assert.equal('prerelease' in a.stable, false);
    assert.equal(mergeLatest(a, built('1.0.1'), 't2').stable.version, '1.0.1');
    assert.equal(mergeLatest(a, built('0.9.0'), 't2').stable.version, '1.0.0');
    assert.equal(mergeLatest(a, built('1.0.0'), 't2').stable.version, '1.0.0');
});

test('mergeLatest：同一版本重新同步时以新描述为准', () => {
    const resynced = { ...built('1.0.0'), notes: ['重发'] };
    const a = mergeLatest(EMPTY, built('1.0.0'), 't');
    assert.deepEqual(mergeLatest(a, resynced, 't').stable.notes, ['重发']);
    const pre = mergeLatest(a, built('1.1.0-beta.1', true), 't');
    const preResynced = { ...built('1.1.0-beta.1', true), notes: ['重发'] };
    assert.deepEqual(mergeLatest(pre, preResynced, 't').prerelease.notes, ['重发']);
});

test('mergeLatest：预发布只在比正式版新时写入，正式版追上后清空', () => {
    const base = mergeLatest(EMPTY, built('1.0.0'), 't');
    assert.equal(mergeLatest(base, built('1.0.0-beta.4', true), 't').prerelease, null);
    const beta2 = mergeLatest(base, built('1.1.0-beta.2', true), 't');
    assert.equal(beta2.prerelease.version, '1.1.0-beta.2');
    assert.equal(beta2.stable.version, '1.0.0');
    assert.equal(mergeLatest(beta2, built('1.1.0-beta.1', true), 't').prerelease.version, '1.1.0-beta.2');
    assert.equal(mergeLatest(beta2, built('1.1.0-beta.10', true), 't').prerelease.version, '1.1.0-beta.10');
    assert.equal(mergeLatest(beta2, built('1.0.1'), 't').prerelease.version, '1.1.0-beta.2');
    const caught = mergeLatest(beta2, built('1.1.0'), 't');
    assert.equal(caught.stable.version, '1.1.0');
    assert.equal(caught.prerelease, null);
    assert.equal(mergeLatest(EMPTY, built('1.0.0-rc.1', true), 't').prerelease.version, '1.0.0-rc.1');
});

test('tagsFromListing 只认版本目录', () => {
    const listing = [
        '                           PRE v1.0.0/',
        '                           PRE v1.1.0-beta.1/',
        '                           PRE tmp/',
        '                           PRE 1.0.0/',
        '2026-12-02 08:00:00       1234 latest.json',
        '',
    ].join('\n');
    assert.deepEqual(tagsFromListing(listing), ['v1.0.0', 'v1.1.0-beta.1']);
});

test('tagsToPrune：保留最近 2 个、latest 引用的与本次同步的', () => {
    const tags = ['v0.9.0', 'v1.0.0', 'v1.0.1', 'v1.1.0-beta.1', 'v1.1.0-beta.2'];
    const latest = { stable: { tag: 'v1.0.1' }, prerelease: { tag: 'v1.1.0-beta.2' } };
    assert.deepEqual(tagsToPrune({ tags, latest, current: 'v1.1.0-beta.2' }), ['v1.0.0', 'v0.9.0']);
    assert.deepEqual(
        tagsToPrune({ tags, latest: { stable: { tag: 'v0.9.0' }, prerelease: null }, current: 'v1.1.0-beta.2' }),
        ['v1.0.1', 'v1.0.0'],
    );
    assert.deepEqual(tagsToPrune({ tags, latest, current: 'v1.0.0', keep: 5 }), []);
    assert.deepEqual(tagsToPrune({ tags: ['v1.0.0'], latest: null, current: 'v1.0.0' }), []);
    // 补传旧版本：本次同步的版本即使不在最近 2 个里也保留
    assert.deepEqual(
        tagsToPrune({ tags: ['v0.9.0', 'v1.0.0', 'v1.0.1'], latest: { stable: { tag: 'v1.0.1' } }, current: 'v0.9.0' }),
        [],
    );
    assert.throws(() => tagsToPrune({ tags, latest, current: 'v1.0.0', keep: 0 }), /keep/);
    // 旧 latest.json 还指向的版本留到下一次同步
    assert.deepEqual(
        tagsToPrune({
            tags: ['v1.0.0', 'v1.1.0-beta.2', 'v1.1.0'],
            latest: { stable: { tag: 'v1.1.0' }, prerelease: null },
            previous: { stable: { tag: 'v1.0.0' }, prerelease: { tag: 'v1.1.0-beta.2' } },
            current: 'v1.1.0',
            keep: 1,
        }),
        [],
    );
});

test('命令行：latest 计算真实文件摘要，prune 输出待删 tag', () => {
    const dir = mkdtempSync(join(tmpdir(), 'latest-manifest-'));
    const assets = join(dir, 'assets');
    execFileSync('mkdir', [assets]);
    for (const name of ALL_APKS) {
        writeFileSync(join(assets, name), 'hello');
    }
    writeFileSync(join(assets, 'SHA256SUMS.txt'), 'sums');
    const rel = release({
        assets: [...ALL_APKS.map(name => asset(name, 5)), asset('SHA256SUMS.txt', 4)],
    });
    writeFileSync(join(dir, 'release.json'), JSON.stringify(rel));
    const out = JSON.parse(
        execFileSync(process.execPath, [
            SCRIPT, 'latest', '--product', 'android', '--release', join(dir, 'release.json'),
            '--assets-dir', assets, '--dl-base', DL, '--previous', join(dir, 'missing.json'), '--now', 'T',
        ], { encoding: 'utf8' }),
    );
    assert.equal(out.updatedAt, 'T');
    assert.equal(
        out.stable.files[0].sha256,
        '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824',
    );
    writeFileSync(join(dir, 'latest.json'), JSON.stringify(out));
    writeFileSync(
        join(dir, 'listing.txt'),
        ['PRE v0.8.0/', 'PRE v0.9.0/', 'PRE v1.0.0/'].map(l => `    ${l}`).join('\n'),
    );
    const pruned = execFileSync(process.execPath, [
        SCRIPT, 'prune', '--latest', join(dir, 'latest.json'), '--listing', join(dir, 'listing.txt'),
        '--current', 'v1.0.0',
    ], { encoding: 'utf8' });
    assert.equal(pruned, 'v0.8.0\n');
    assert.throws(
        () => execFileSync(process.execPath, [SCRIPT, 'bogus'], { stdio: 'pipe' }),
        /Command failed/,
    );
});

test('changeLogFromNotes：中英双语只收中文，纯英文照收', async () => {
    const { changeLogFromNotes } = await import('../build-version-manifest.mjs');
    const bilingual = ['### 新增', '- 甲', '### 修复', '- 乙', '', '### Added', '- A', '### Fixed', '- B', '', '---'].join('\n');
    assert.deepEqual(changeLogFromNotes(bilingual), ['【新增】甲', '【修复】乙']);
    assert.deepEqual(changeLogFromNotes(['### Fixed', '- B'].join('\n')), ['B']);
    assert.deepEqual(changeLogFromNotes(['### 弃用', '- 丙', '### Deprecated', '- C'].join('\n')), ['【弃用】丙']);
    const nested = ['### 修复', '#### Windows', '- 乙', '### Fixed', '#### Windows', '- B', '## 其他', '- 丁'].join('\n');
    assert.deepEqual(changeLogFromNotes(nested), ['【修复】乙', '丁']);
});
