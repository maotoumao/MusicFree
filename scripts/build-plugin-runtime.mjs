#!/usr/bin/env node
// 构建插件运行时前导：
//   build/pluginRuntime/hermes/  手机用：单文件 JS + 预编译字节码
//   build/pluginRuntime/worker/  桌面用：核心 + 各大库的单独脚本
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

import { build } from 'esbuild';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = join(root, 'src/pluginRuntime');
const outDir = join(root, 'build/pluginRuntime');

/** 对库和入口统一的打包选项；目标 es2017：Hermes 运行时编译不了更新的语法 */
const common = {
    bundle: true,
    format: 'iife',
    platform: 'browser',
    mainFields: ['react-native', 'browser', 'main'],
    conditions: ['react-native', 'browser'],
    target: 'es2017',
    minify: true,
    // 混淆掉类名会改变插件看到的 error.name / constructor.name
    keepNames: true,
    legalComments: 'none',
    define: { 'process.env.NODE_ENV': '"production"', global: 'globalThis' },
    logLevel: 'warning',
    // 第三方库自带的重复键，无害
    logOverride: { 'duplicate-object-key': 'silent' },
    absWorkingDir: root,
};

/** webdav 求值时就绑定 fetch，要按插件求值：先单独打包，再整体包进一个函数，用形参盖住全局 */
const webdavFactory = {
    name: 'webdav-factory',
    setup(api) {
        api.onResolve({ filter: /^mf:webdav-factory$/ }, ({ path }) => ({
            path,
            namespace: 'webdav-factory',
        }));
        api.onLoad(
            { filter: /.*/, namespace: 'webdav-factory' },
            async () => {
                const { outputFiles } = await build({
                    ...common,
                    format: 'cjs',
                    minify: false,
                    write: false,
                    entryPoints: ['webdav'],
                });
                return {
                    loader: 'js',
                    contents: `module.exports = function (net) {
    const scope = Object.assign(Object.create(globalThis), {
        fetch: net.fetch, Headers: net.Headers, Request: net.Request, Response: net.Response,
    });
    const module = { exports: {} };
    (function (module, exports, globalThis, window, self, WorkerGlobalScope, fetch, Headers, Request, Response) {
${outputFiles[0].text}
    })(module, module.exports, scope, scope, scope, undefined, net.fetch, net.Headers, net.Request, net.Response);
    return module.exports;
};`,
                };
            },
        );
    },
};

const size = file => {
    const bytes = readFileSync(file);
    console.log(
        `${relative(root, file)}  ${(bytes.length / 1024).toFixed(1)} KB，gzip ${(gzipSync(bytes).length / 1024).toFixed(1)} KB`,
    );
};

async function buildHermes() {
    const dir = join(outDir, 'hermes');
    mkdirSync(dir, { recursive: true });
    const js = join(dir, 'pluginRuntime.js');
    const hbc = join(dir, 'pluginRuntime.hbc');
    await build({
        ...common,
        entryPoints: [join(source, 'entry.hermes.ts')],
        outfile: js,
        plugins: [webdavFactory],
    });
    const platform = { darwin: 'osx-bin', linux: 'linux64-bin', win32: 'win64-bin' }[process.platform];
    const hermesc = join(
        root,
        'node_modules/hermes-compiler/hermesc',
        platform,
        process.platform === 'win32' ? 'hermesc.exe' : 'hermesc',
    );
    execFileSync(hermesc, [
        // 库代码的「未声明变量」警告
        '-w',
        '-emit-binary',
        '-O',
        // 看门狗靠它打断库代码里的死循环
        '-emit-async-break-check',
        '-Xes6-block-scoping',
        '-out',
        hbc,
        js,
    ]);
    size(js);
    size(hbc);
}

async function buildWorker() {
    const dir = join(outDir, 'worker');
    mkdirSync(dir, { recursive: true });
    await build({
        ...common,
        entryPoints: [join(source, 'entry.worker.ts')],
        outfile: join(dir, 'pluginRuntime.js'),
    });
    size(join(dir, 'pluginRuntime.js'));
    const libs = {
        cheerio: 'cheerio',
        'crypto-js': 'crypto-js',
        dayjs: 'dayjs',
        'big-integer': 'big-integer',
        qs: 'qs',
        he: 'he',
        axios: 'axios/dist/browser/axios.cjs',
        webdav: 'mf:webdav-factory',
    };
    const contents = Object.fromEntries(
        Object.entries(libs).map(([name, path]) => [
            name,
            `self.__mfLib = require(${JSON.stringify(path)});`,
        ]),
    );
    contents.streams =
        "import { allStreams } from './globals/textStreams'; self.__mfLib = allStreams;";
    await Promise.all(
        Object.entries(contents).map(async ([name, code]) => {
            const outfile = join(dir, `lib-${name}.js`);
            await build({
                ...common,
                stdin: { contents: code, resolveDir: source, loader: 'ts' },
                outfile,
                plugins: [webdavFactory],
            });
            size(outfile);
        }),
    );
}

const target = process.argv[2];
if (target !== 'worker') await buildHermes();
if (target !== 'hermes') await buildWorker();
