/**
 * @jest-environment node
 *
 * 构建出前导，再把契约用例放进各目标环境里跑：两端入口都在 Node 的 vm 里跑；
 * 设了 HERMES_BIN（字节码版本与 hermes-compiler 一致的 hermes 可执行文件）时，手机入口另在真 Hermes 里跑
 */
import { execFileSync } from 'child_process';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import vm from 'vm';

interface CaseResult {
    name: string;
    error?: string;
}

const root = join(__dirname, '../../..');
const dist = join(root, 'build/pluginRuntime');
const read = (...path: string[]) => readFileSync(join(...path), 'utf8');
const contract = (name: string) => read(__dirname, name);

beforeAll(() => {
    execFileSync('node', [join(root, 'scripts/build-plugin-runtime.mjs')]);
}, 60000);

/** Hermes 自带、vm 新上下文没有的 Web API */
const engineGlobals = () => ({
    TextDecoder,
    TextEncoder,
    atob,
    btoa,
    queueMicrotask,
});

function expectAllPass(results: CaseResult[]) {
    expect(results.length).toBeGreaterThan(30);
    expect(results.filter(r => r.error)).toEqual([]);
}

/** 整份测试是一个返回 Promise 的表达式；前导单独包一层以保住它开头的 'use strict' */
const script = (
    setup: string,
    prelude: string,
    connect: string,
    skip: string,
) =>
    [
        '(function () {',
        contract('harness.js'),
        setup,
        `(function () {${prelude}\n})();`,
        connect,
        contract('cases.plugin.js'),
        contract('cases.globals.js'),
        contract('cases.net.js'),
        contract('cases.robust.js'),
        contract('runner.js'),
        `return runContract(${JSON.stringify(skip)});`,
        '})()',
    ].join('\n');

const hermesScript = (skip: string) =>
    script(
        'contractHost.installNative();',
        read(dist, 'hermes/pluginRuntime.js'),
        'contractHost.connectNative();',
        skip,
    );

const runInVm = (code: string, extra = {}): Promise<CaseResult[]> =>
    vm.runInContext(code, vm.createContext({ ...engineGlobals(), ...extra }));

test('手机入口（Node vm）', async () => {
    // 编码行为由 Hermes 自带的实现决定，Node 的不一样
    expectAllPass(await runInVm(hermesScript('[编码]')));
});

test('桌面入口（Node vm）', async () => {
    const libs = Object.fromEntries(
        readdirSync(join(dist, 'worker'))
            .filter(name => name.startsWith('lib-'))
            .map(name => [name, read(dist, 'worker', name)]),
    );
    expectAllPass(
        await runInVm(
            script(
                `contractHost.installWorker(${JSON.stringify(
                    libs,
                )}, hostClone);`,
                read(dist, 'worker/pluginRuntime.js'),
                '',
                '[无]',
            ),
            { hostClone: structuredClone },
        ),
    );
});

const hermes = process.env.HERMES_BIN;
(hermes ? test : test.skip)('手机入口（Hermes）', () => {
    const dir = mkdtempSync(join(tmpdir(), 'plugin-runtime-'));
    const file = join(dir, 'contract.js');
    // 命令行工具没有打开运行时编译的块级作用域，App 里由 RuntimeConfig 打开，在设备上验证
    writeFileSync(
        file,
        `(function (print) { ${hermesScript(
            '[块级作用域]',
        )}.then(r => print(JSON.stringify(r))); })(print);`,
    );
    const output = execFileSync(hermes!, ['-w', '-Xes6-block-scoping', file], {
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
    });
    expectAllPass(JSON.parse(output));
});
