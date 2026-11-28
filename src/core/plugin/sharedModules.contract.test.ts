/**
 * 插件沙箱注入库的版本契约
 *
 * 结论：沙箱注入库的版本是插件契约的一部分——插件可观察的导出形状、解析与序列化结果都随版本变化，
 * 升级需另行决策，不随依赖批量升级顺带进行。
 */
import { readFileSync } from 'fs';
import { join } from 'path';

import * as webdav from 'webdav';

import {
    compile,
    createPluginModules,
    createSandboxEnv,
    pluginModuleNames,
} from './sandbox';

jest.mock('@/infra/device', () => ({
    appVersion: '1.0.0-test',
    os: 'android',
}));

/** 注入清单见 sandbox.ts：sharedModules + 每插件独立的 axios 实例（require），以及全局 URL（url-polyfill） */
const LOCKED_VERSIONS: Record<string, string> = {
    axios: '1.19.0',
    'big-integer': '1.6.52',
    cheerio: '1.0.0-rc.12',
    'crypto-js': '4.2.0',
    dayjs: '1.11.21',
    he: '1.2.0',
    qs: '6.15.3',
    'react-native-url-polyfill': '3.0.0',
    webdav: '5.10.0',
};

/** 经沙箱形参 URL 注入、不走 require 的库 */
const GLOBAL_INJECTED = ['react-native-url-polyfill'];
/** require 名单里不对应真实依赖的空实现 */
const SHIMS = ['@react-native-cookies/cookies'];

/** 仓库根：本文件位于 src/core/plugin/ */
const repoRoot = join(__dirname, '..', '..', '..');

function readJson(path: string): {
    version?: string;
    dependencies?: Record<string, string>;
} {
    return JSON.parse(readFileSync(path, 'utf8'));
}

/** 编译一个最小插件，把它 require 到的东西原样带出来 */
function requireInPlugin(source: string): Record<string, unknown> {
    const { definition } = compile(
        `${source}\nmodule.exports = { platform: 'contract-probe', probe };`,
        createSandboxEnv(() => ({})),
    );
    return (definition as unknown as { probe: Record<string, unknown> }).probe;
}

describe('plugin sandbox shared module versions', () => {
    it.each(Object.entries(LOCKED_VERSIONS))(
        '%s 解析版本等于锁定版本 %s',
        (name, version) => {
            const installed = readJson(
                join(repoRoot, 'node_modules', name, 'package.json'),
            );
            expect(installed.version).toBe(version);
        },
    );

    it('package.json 对注入库声明精确版本（不带 ^ / ~）', () => {
        const declared = readJson(join(repoRoot, 'package.json')).dependencies;
        for (const [name, version] of Object.entries(LOCKED_VERSIONS)) {
            expect(declared?.[name]).toBe(version);
        }
    });

    it('沙箱 require 名单与锁定清单一致', () => {
        const required = pluginModuleNames
            .filter(name => !SHIMS.includes(name))
            .sort();
        const locked = Object.keys(LOCKED_VERSIONS)
            .filter(name => !GLOBAL_INJECTED.includes(name))
            .sort();
        expect(required).toEqual(locked);
    });

    it('名单与实际 require 表的键集合一致，按插件新建的模块每次编译各一份', () => {
        const first = createPluginModules();
        const second = createPluginModules();
        expect(Object.keys(first).sort()).toEqual(
            [...pluginModuleNames].sort(),
        );
        expect(Object.isFrozen(pluginModuleNames)).toBe(true);
        expect(first.axios).not.toBe(second.axios);
        expect(first.webdav).toBe(second.webdav);
    });

    it('webdav 的 RN 入口保留插件可见的现有导出', () => {
        // 与 Metro 一致走 react-native 条件，不 mock；按包自己的子路径比，不拼平台路径
        expect(require.resolve('webdav')).toBe(
            require.resolve('webdav/react-native'),
        );
        const exported = webdav as unknown as Record<string, unknown>;
        for (const name of [
            'AuthType',
            'ErrorCode',
            'Request',
            'Response',
            'calculateDataLength',
            'createClient',
            'getPatcher',
            'parseStat',
            'parseXML',
            'prepareFileFromProps',
            'processResponsePayload',
            'translateDiskSpace',
        ]) {
            expect(exported[name]).toBeDefined();
        }
    });

    it('插件侧 require 拿到的是真实注入库', () => {
        const probe = requireInPlugin(`
            const webdav = require('webdav');
            const axios = require('axios');
            const qs = require('qs');
            const dayjs = require('dayjs');
            const cheerio = require('cheerio');
            const he = require('he');
            const CryptoJS = require('crypto-js');
            const bigInt = require('big-integer');
            const probe = {
                webdavRequest: typeof webdav.Request,
                webdavResponse: typeof webdav.Response,
                webdavCreateClient: typeof webdav.createClient,
                axiosVersion: axios.VERSION,
                qs: qs.stringify(qs.parse('a=1&b=2')),
                dayjs: dayjs('2020-01-02').format('YYYY-MM-DD'),
                cheerio: cheerio.load('<p>x</p>')('p').text(),
                he: he.decode('&amp;'),
                md5: CryptoJS.MD5('a').toString(),
                bigInt: bigInt('2').pow(70).toString(),
                url: new URL('https://example.com/p?q=1').searchParams.get('q'),
            };
        `);
        expect(probe).toEqual({
            webdavRequest: 'function',
            webdavResponse: 'function',
            webdavCreateClient: 'function',
            axiosVersion: '1.19.0',
            qs: 'a=1&b=2',
            dayjs: '2020-01-02',
            cheerio: 'x',
            he: '&',
            md5: '0cc175b9c0f1b6a831c399e269772661',
            bigInt: '1180591620717411303424',
            url: '1',
        });
    });
});
