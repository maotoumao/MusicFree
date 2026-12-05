// 运行：node --test 'scripts/release/test/*.test.mjs'
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { hasSection, normalizeVersion, releaseChangelog } from '../prepare-release.mjs';

const SCRIPT = fileURLToPath(new URL('../prepare-release.mjs', import.meta.url));
const DATE = '2026-12-05';

const BRACKETED = `# 更新日志

## [Unreleased]

### 修复

- 修了一个问题。

## [1.0.1] - 2026-12-04

- 旧条目。
`;

const PLAIN = `# Changelog

---

## Unreleased

### 新增

- 新功能。

---

## 1.0.1 - 2026-12-04

- 旧条目。
`;

test('bracketed: keeps an empty Unreleased and inserts the version below it', () => {
    assert.equal(
        releaseChangelog(BRACKETED, '1.0.2', DATE),
        BRACKETED.replace('## [Unreleased]\n', `## [Unreleased]\n\n## [1.0.2] - ${DATE}\n`),
    );
});

test('plain: renames the Unreleased heading in place', () => {
    assert.equal(releaseChangelog(PLAIN, '1.0.2', DATE), PLAIN.replace('## Unreleased', `## 1.0.2 - ${DATE}`));
});

test('keeps CRLF line endings', () => {
    const crlf = BRACKETED.replace(/\n/g, '\r\n');
    const out = releaseChangelog(crlf, '1.0.2', DATE);
    assert.ok(out.includes(`## [Unreleased]\r\n\r\n## [1.0.2] - ${DATE}\r\n\r\n### 修复`));
});

test('stable release needs an entry under Unreleased; headings and separators do not count', () => {
    const headingOnly = PLAIN.replace('- 新功能。\n', '');
    assert.throws(() => releaseChangelog(headingOnly, '1.0.2', DATE), /没有条目/);
    // 预发布允许没有条目，原样返回
    assert.equal(releaseChangelog(headingOnly, '1.1.0-beta.1', DATE), headingOnly);
});

test('prerelease without an Unreleased heading leaves the changelog as is', () => {
    const released = releaseChangelog(PLAIN, '1.1.0-beta.1', DATE);
    assert.equal(releaseChangelog(released, '1.1.0-beta.2', DATE), released);
    assert.throws(() => releaseChangelog(released, '1.1.0', DATE), /没有/);
});

test('rejects a version that already has a section, or a missing Unreleased heading', () => {
    assert.throws(() => releaseChangelog(BRACKETED, '1.0.1', DATE), /已有 1.0.1/);
    assert.throws(() => releaseChangelog('# x\n\n## [1.0.1]\n', '1.0.2', DATE), /没有/);
});

test('hasSection matches both heading styles, not longer versions', () => {
    assert.ok(hasSection(BRACKETED, '1.0.1'));
    assert.ok(hasSection(PLAIN, '1.0.1'));
    assert.ok(!hasSection(PLAIN, '1.0'));
    assert.ok(!hasSection('## 1.0.10 - x\n', '1.0.1'));
});

test('normalizeVersion strips a leading v and rejects build metadata', () => {
    assert.equal(normalizeVersion(' v1.2.3-beta.1 '), '1.2.3-beta.1');
    assert.throws(() => normalizeVersion('1.2.3+abc'));
    assert.throws(() => normalizeVersion('1.2'));
});

function runCli(version, pkgVersion, changelog) {
    const dir = mkdtempSync(join(tmpdir(), 'prepare-release-'));
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ version: pkgVersion }));
    writeFileSync(join(dir, 'changelog.md'), changelog);
    const result = spawnSync(process.execPath, [
        SCRIPT,
        '--version', version,
        '--changelog', join(dir, 'changelog.md'),
        '--package', join(dir, 'package.json'),
        '--date', DATE,
    ], { encoding: 'utf8' });
    return { status: result.status, stderr: result.stderr, changelog: readFileSync(join(dir, 'changelog.md'), 'utf8') };
}

test('cli: newer version rewrites the changelog', () => {
    const out = runCli('1.0.2', '1.0.1', BRACKETED);
    assert.equal(out.status, 0, out.stderr);
    assert.ok(hasSection(out.changelog, '1.0.2'));
});

test('cli: same version with a section is already prepared (exit 4), without a section fails', () => {
    assert.equal(runCli('1.0.1', '1.0.1', BRACKETED).status, 4);
    assert.equal(runCli('1.0.2', '1.0.2', BRACKETED).status, 1);
});

test('cli: older version fails', () => {
    const out = runCli('1.0.0', '1.0.1', BRACKETED);
    assert.equal(out.status, 1);
    assert.match(out.stderr, /低于当前版本/);
});
