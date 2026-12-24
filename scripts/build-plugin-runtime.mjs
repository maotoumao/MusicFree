#!/usr/bin/env node
// 构建插件运行时前导：
//   build/pluginRuntime/hermes/  手机用：单文件 JS + 预编译字节码
//   build/pluginRuntime/worker/  桌面用：核心 + 各大库的单独脚本
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

import { build } from 'esbuild';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = join(root, 'src/pluginRuntime');
// 并行跑的测试各自指定目录，免得读到写了一半的文件
const outDir =
    process.env.PLUGIN_RUNTIME_OUT ?? join(root, 'build/pluginRuntime');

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

/** 桌面最旧的运行环境是 Electron 22（旧版 Windows / macOS 包） */
const workerOptions = { ...common, target: 'chrome108' };

/**
 * 求值时就绑定网络 API 的库：先单独打包，再包进函数，用形参盖住全局
 * params 是形参；setup 里可以为形参准备值
 */
const FACTORIES = {
    // 用同一个转手的 XMLHttpRequest 求值一次，各插件共用
    // 盖住 ReadableStream：它求值时会去探测，把懒加载的流库带起来（Response 没有 body 流，用不上）
    axios: {
        entry: 'axios/dist/browser/axios.cjs',
        args: 'XMLHttpRequest',
        setup: 'const scope = Object.create(globalThis, { ReadableStream: { value: undefined } });',
        bindings: { XMLHttpRequest: 'XMLHttpRequest', globalThis: 'scope' },
        // 它按 fetch 等对象永久缓存 fetch adapter，插件卸载后也放不掉；改成不缓存
        patch: [
            'seedCache = /* @__PURE__ */ new Map();',
            'seedCache = { get: () => undefined, set: () => undefined };',
        ],
    },
    // 按插件求值；它从 globalThis / window / self 上取 fetch
    webdav: {
        entry: 'webdav',
        args: 'fetch',
        setup: 'const scope = Object.assign(Object.create(globalThis), { fetch });',
        bindings: {
            fetch: 'fetch',
            globalThis: 'scope',
            window: 'scope',
            self: 'scope',
        },
    },
};

/** 库升级后对不上就让构建失败，不能悄悄不生效 */
function applyPatch(text, patch) {
    if (!patch) return text;
    const parts = text.split(patch[0]);
    if (parts.length !== 2)
        throw new Error(`库源码里没有唯一的「${patch[0]}」，请核对补丁`);
    return parts.join(patch[1]);
}

const libFactories = {
    name: 'lib-factories',
    setup(api) {
        api.onResolve({ filter: /^mf:.+-factory$/ }, ({ path }) => ({
            path,
            namespace: 'lib-factory',
        }));
        api.onLoad(
            { filter: /.*/, namespace: 'lib-factory' },
            async ({ path }) => {
                const { entry, args, setup, bindings, patch } =
                    FACTORIES[path.slice('mf:'.length, -'-factory'.length)];
                const { outputFiles } = await build({
                    ...common,
                    format: 'cjs',
                    minify: false,
                    write: false,
                    entryPoints: [entry],
                });
                const code = applyPatch(outputFiles[0].text, patch);
                return {
                    loader: 'js',
                    contents: `module.exports = function (${args}) {
    ${setup}
    const module = { exports: {} };
    (function (module, exports, ${Object.keys(bindings).join(', ')}) {
${code}
    })(module, module.exports, ${Object.values(bindings).join(', ')});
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
        `${relative(root, file)}  ${(bytes.length / 1024).toFixed(
            1,
        )} KB，gzip ${(gzipSync(bytes).length / 1024).toFixed(1)} KB`,
    );
};

async function buildHermes(hbc = join(outDir, 'hermes/pluginRuntime.hbc')) {
    const dir = join(outDir, 'hermes');
    mkdirSync(dir, { recursive: true });
    const js = join(dir, 'pluginRuntime.js');
    await build({
        ...common,
        entryPoints: [join(source, 'entry.hermes.ts')],
        outfile: js,
        plugins: [libFactories],
    });
    const platform = {
        darwin: 'osx-bin',
        linux: 'linux64-bin',
        win32: 'win64-bin',
    }[process.platform];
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
    // 去掉已经不再生成的旧脚本，免得被同步到桌面
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    await build({
        ...workerOptions,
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
        axios: 'mf:axios-factory',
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
                ...workerOptions,
                stdin: { contents: code, resolveDir: source, loader: 'ts' },
                outfile,
                plugins: [libFactories],
            });
            size(outfile);
        }),
    );
}

// 用法：build-plugin-runtime.mjs [hermes [字节码路径] | worker]；安卓构建由 Gradle 指定路径
const [target, hbcPath] = process.argv.slice(2);
if (target !== 'worker') await buildHermes(hbcPath);
if (target !== 'hermes') await buildWorker();
