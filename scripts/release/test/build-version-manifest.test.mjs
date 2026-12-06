// 运行：node --test 'scripts/release/test/*.test.mjs'
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { changeLogFromNotes } from '../build-version-manifest.mjs';

const SCRIPT = fileURLToPath(new URL('../build-version-manifest.mjs', import.meta.url));

const BILINGUAL = [
    '### 新增',
    '- 甲',
    '### 修复',
    '- 修复乙',
    '### 破坏性变更',
    '- 丙',
    '',
    '### Added',
    '- A',
    '### Fixed',
    '- Fixed B',
    '### Breaking Changes',
    '- C',
].join('\n');

test('中文清单：破坏性变更有前缀，英文小节（含 Breaking Changes）都不收', () => {
    assert.deepEqual(changeLogFromNotes(BILINGUAL), ['【新增】甲', '修复乙', '【破坏性变更】丙']);
});

test('英文清单：只收英文小节并加前缀，正文已以该词开头时不重复', () => {
    assert.deepEqual(changeLogFromNotes(BILINGUAL, 'en'), ['[New] A', 'Fixed B', '[Breaking] C']);
});

test('英文清单：前缀按词判断，单条上限 400（中文仍是 200）', () => {
    assert.deepEqual(changeLogFromNotes(['### Added', '- Newly supports X', '- new: Y'].join('\n'), 'en'), [
        '[New] Newly supports X',
        'new: Y',
    ]);
    const long = 'x'.repeat(1000);
    const [en] = changeLogFromNotes(['### Fixed', `- ${long}`].join('\n'), 'en');
    assert.equal(en.length, 400);
    const [zh] = changeLogFromNotes(['### 修复', `- ${long}`].join('\n'));
    assert.equal(zh.length, 200);
});

test('英文清单：没有英文小节时为空；未知小节与小节前的条目不收；子标题沿用小节', () => {
    assert.deepEqual(changeLogFromNotes(['### 修复', '- 乙'].join('\n'), 'en'), []);
    assert.deepEqual(changeLogFromNotes(['- 散条', '### Other', '- X'].join('\n'), 'en'), []);
    const nested = ['### Fixed', '#### Windows', '- B', '### Notes', '- N'].join('\n');
    assert.deepEqual(changeLogFromNotes(nested, 'en'), ['[Fixed] B']);
});

function runCli(notes) {
    const dir = mkdtempSync(join(tmpdir(), 'version-manifest-'));
    writeFileSync(join(dir, 'notes.md'), notes);
    const result = spawnSync(process.execPath, [
        SCRIPT,
        '--version', '1.0.1',
        '--notes', join(dir, 'notes.md'),
        '--release-url', 'https://github.com/o/r/releases/tag/v1.0.1',
    ], { encoding: 'utf8' });
    return { status: result.status, stderr: result.stderr, manifest: result.status === 0 ? JSON.parse(result.stdout) : null };
}

test('cli：有英文小节时写 changeLogEn（在 changeLog 之后），没有时不写这个字段', () => {
    const both = runCli(BILINGUAL);
    assert.equal(both.status, 0, both.stderr);
    assert.deepEqual(Object.keys(both.manifest), ['version', 'changeLog', 'changeLogEn', 'download']);
    assert.deepEqual(both.manifest.changeLogEn, ['[New] A', 'Fixed B', '[Breaking] C']);

    const zhOnly = runCli('### 修复\n- 乙\n');
    assert.equal(zhOnly.status, 0, zhOnly.stderr);
    assert.deepEqual(Object.keys(zhOnly.manifest), ['version', 'changeLog', 'download']);
});

test('cli：英文条目与中文各自最多 30 条', () => {
    const many = (n, f) => Array.from({ length: n }, (_, i) => `- ${f}${i}`).join('\n');
    const out = runCli(`### 新增\n${many(31, '甲')}\n### Added\n${many(40, 'A')}\n`);
    assert.equal(out.status, 0, out.stderr);
    assert.equal(out.manifest.changeLog.length, 30);
    assert.equal(out.manifest.changeLogEn.length, 30);
    assert.match(out.stderr, /英文更新说明共 40 条/);
});
