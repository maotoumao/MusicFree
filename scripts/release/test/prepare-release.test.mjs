// 运行：node --test 'scripts/release/test/*.test.mjs'
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { hasEnglishEntries, hasSection, normalizeVersion, releaseChangelog, releaseWarnings } from '../prepare-release.mjs';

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
});

test('预发布不改 changelog，正式版归档全部条目', () => {
    for (const text of [BRACKETED, PLAIN]) {
        const beta1 = releaseChangelog(text, '1.1.0-beta.1', DATE);
        assert.equal(beta1, text);
        const beta2 = releaseChangelog(beta1.replace(/^- .*$/m, '$&\n- beta 之后新加的。'), '1.1.0-beta.2', DATE);
        const section = releaseChangelog(beta2, '1.1.0', DATE).split(/^## /m).find(s => /^\[?1\.1\.0\]? /.test(s));
        assert.match(section, /修了一个问题|新功能/);
        assert.match(section, /beta 之后新加的/);
    }
    // 没有条目、没有 Unreleased 标题也能发预发布
    assert.equal(releaseChangelog('# x\n', '1.1.0-beta.1', DATE), '# x\n');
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
    return { status: result.status, stdout: result.stdout, stderr: result.stderr, changelog: readFileSync(join(dir, 'changelog.md'), 'utf8') };
}

test('cli: newer version rewrites the changelog', () => {
    const out = runCli('1.0.2', '1.0.1', BRACKETED);
    assert.equal(out.status, 0, out.stderr);
    assert.ok(hasSection(out.changelog, '1.0.2'));
});

test('cli: same version with a section is already prepared (exit 4), without a section fails', () => {
    assert.equal(runCli('1.0.1', '1.0.1', BRACKETED).status, 4);
    assert.equal(runCli('1.1.0-beta.1', '1.1.0-beta.1', BRACKETED).status, 4);
    assert.equal(runCli('1.0.2', '1.0.2', BRACKETED).status, 1);
});

test('cli: older version fails', () => {
    const out = runCli('1.0.0', '1.0.1', BRACKETED);
    assert.equal(out.status, 1);
    assert.match(out.stderr, /低于当前版本/);
});

test('hasEnglishEntries 只看 Unreleased 里的英文小节', () => {
    assert.ok(!hasEnglishEntries(PLAIN));
    assert.ok(hasEnglishEntries(PLAIN.replace('- 新功能。\n', '- 新功能。\n\n### Added\n\n- New feature.\n')));
    // 旧版本里的英文不算
    assert.ok(!hasEnglishEntries(PLAIN.replace('- 旧条目。', '### Fixed\n\n- Old.')));
});

test('cli：正式版缺英文条目只提示不拦，有英文或预发布时不提示', () => {
    const zhOnly = runCli('1.0.2', '1.0.1', BRACKETED);
    assert.equal(zhOnly.status, 0, zhOnly.stderr);
    assert.match(zhOnly.stdout, /::warning::.*没有英文条目/);
    const bilingual = BRACKETED.replace('- 修了一个问题。\n', '- 修了一个问题。\n\n### Fixed\n\n- Fixed an issue.\n');
    assert.equal(runCli('1.0.2', '1.0.1', bilingual).stdout, '');
    assert.equal(runCli('1.1.0-beta.1', '1.0.1', BRACKETED).stdout, '');
});

test('只有「开发者」小节也算有条目，正式版照常归档并提示弹窗无内容', () => {
    const devOnly = PLAIN.replace('### 新增\n\n- 新功能。\n', '### 开发者\n\n- 构建改用 X。\n');
    assert.ok(hasSection(releaseChangelog(devOnly, '1.0.2', DATE), '1.0.2'));
    assert.match(releaseWarnings(devOnly), /::warning::.*没有面向用户的条目/);
    assert.doesNotMatch(releaseWarnings(devOnly), /没有英文条目/);
    assert.doesNotMatch(releaseWarnings(PLAIN), /没有面向用户的条目/);
});

test('releaseWarnings：条目正文过长逐条提示，不含前缀与 issue 引用', () => {
    const long = PLAIN.replace('- 新功能。\n', `- ${'字'.repeat(41)}\n- ${'字'.repeat(40)}（#12）\n\n### Added\n\n- ${'x'.repeat(101)}\n`);
    const lines = releaseWarnings(long).trim().split('\n');
    assert.deepEqual(lines, [
        `::warning::条目正文超过 40 字，请精简：【新增】${'字'.repeat(41)}`,
        `::warning::条目正文超过 100 个字符，请精简：[New] ${'x'.repeat(101)}`,
    ]);
});
