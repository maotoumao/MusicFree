// 运行：node --test 'scripts/release/test/*.test.mjs'
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { changeLogFromNotes, longEntries } from '../build-version-manifest.mjs';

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

test('中文清单：每条都有小节前缀，正文以该词开头时换成前缀；英文小节（含 Breaking Changes）都不收', () => {
    assert.deepEqual(changeLogFromNotes(BILINGUAL), ['【新增】甲', '【修复】乙', '【破坏性变更】丙']);
    assert.deepEqual(changeLogFromNotes('### 修复\n- 【修复】丁\n- 修复：戊\n'), ['【修复】丁', '【修复】戊']);
    // 0.x 口吻：「修复了…的问题」「优化了…」，「了」随开头的词一起去掉；不以该词开头的照常加前缀
    assert.deepEqual(
        changeLogFromNotes('### 修复\n- 修复了己无法播放的问题\n### 变更\n- 优化了庚的表现\n- 调整辛\n'),
        ['【修复】己无法播放的问题', '【优化】庚的表现', '【优化】调整辛'],
    );
    // 「新增了解…」会被误删成「解…」，规则要求写成「新增：了解…」
    assert.deepEqual(changeLogFromNotes('### 新增\n- 新增：了解更多按钮\n'), ['【新增】了解更多按钮']);
});

test('英文清单：只收英文小节并加前缀，正文以该词开头时换成前缀', () => {
    assert.deepEqual(changeLogFromNotes(BILINGUAL, 'en'), ['[New] A', '[Fixed] B', '[Breaking] C']);
});

test('英文清单：前缀按词判断，单条上限 400（中文仍是 200）', () => {
    assert.deepEqual(
        changeLogFromNotes(['### Added', '- Newly supports X', '- new: y', '- iOS widget', '- [New] Z'].join('\n'), 'en'),
        ['[New] Newly supports X', '[New] Y', '[New] iOS widget', '[New] Z'],
    );
    assert.deepEqual(
        changeLogFromNotes(['### Fixed', '- Fixed: iOS widget layout', '- Fixed-width lyrics no longer clip', '- fixed crash'].join('\n'), 'en'),
        ['[Fixed] iOS widget layout', '[Fixed] Fixed-width lyrics no longer clip', '[Fixed] Crash'],
    );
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

test('「开发者 / Developers」小节不进中英文清单，只进 dev；子标题沿用', () => {
    const notes = [
        '### 修复', '- 甲', '### 开发者', '- 构建', '#### CI', '- 流水线',
        '### Fixed', '- A', '### Developers', '- Build',
    ].join('\n');
    assert.deepEqual(changeLogFromNotes(notes), ['【修复】甲']);
    assert.deepEqual(changeLogFromNotes(notes, 'en'), ['[Fixed] A']);
    assert.deepEqual(changeLogFromNotes(notes, 'dev'), ['构建', '流水线', 'Build']);
});

test('去掉条目里的 issue 引用', () => {
    const notes = '### 修复\n- 甲可以播放（[#727](https://github.com/o/r/issues/727)）。\n- 乙 (#1, #2)\n- 丙 #3 号\n- 文件名含「(#123)」时无法播放（#727）\n';
    assert.deepEqual(changeLogFromNotes(notes), ['【修复】甲可以播放。', '【修复】乙', '【修复】丙 #3 号', '【修复】文件名含「(#123)」时无法播放']);
});

test('longEntries：正文（不含前缀）中文超过 40 字、英文超过 100 字符', () => {
    const notes = `### 修复\n- ${'字'.repeat(40)}\n- ${'字'.repeat(41)}\n### Fixed\n- ${'x'.repeat(100)}\n- ${'x'.repeat(101)}\n`;
    assert.deepEqual(longEntries(notes), [`【修复】${'字'.repeat(41)}`]);
    assert.deepEqual(longEntries(notes, 'en'), [`[Fixed] ${'x'.repeat(101)}`]);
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
    assert.deepEqual(both.manifest.changeLogEn, ['[New] A', '[Fixed] B', '[Breaking] C']);

    const zhOnly = runCli('### 修复\n- 乙\n');
    assert.equal(zhOnly.status, 0, zhOnly.stderr);
    assert.deepEqual(Object.keys(zhOnly.manifest), ['version', 'changeLog', 'download']);
});

test('cli：只有开发者条目时照常生成、changeLog 为空并提示；什么都没有时报错', () => {
    const devOnly = runCli('### 开发者\n- 构建改用 X\n');
    assert.equal(devOnly.status, 0, devOnly.stderr);
    assert.deepEqual(devOnly.manifest.changeLog, []);
    assert.match(devOnly.stderr, /没有面向用户的条目/);
    assert.equal(runCli('没有列表\n').status, 1);
});

test('cli：英文条目与中文各自最多 30 条', () => {
    const many = (n, f) => Array.from({ length: n }, (_, i) => `- ${f}${i}`).join('\n');
    const out = runCli(`### 新增\n${many(31, '甲')}\n### Added\n${many(40, 'A')}\n`);
    assert.equal(out.status, 0, out.stderr);
    assert.equal(out.manifest.changeLog.length, 30);
    assert.equal(out.manifest.changeLogEn.length, 30);
    assert.match(out.stderr, /英文更新说明共 40 条/);
});
