/**
 * 插件沙箱注入库的版本契约
 *
 * 结论：沙箱注入库的版本是插件契约的一部分——插件可观察的导出形状、解析与序列化结果都随版本变化，
 * 升级需另行决策，不随依赖批量升级顺带进行。
 */
import { readFileSync } from 'fs';
import { join } from 'path';

import * as webdav from 'webdav';

/** 注入清单见 sandbox.ts（sharedModules + 每插件独立的 axios 实例 + 全局 URL） */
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

function readJson(path: string): {
    version?: string;
    dependencies?: Record<string, string>;
} {
    return JSON.parse(readFileSync(path, 'utf8'));
}

const root = process.cwd();

describe('plugin sandbox shared module versions', () => {
    it.each(Object.entries(LOCKED_VERSIONS))(
        '%s 解析版本等于锁定版本 %s',
        (name, version) => {
            const installed = readJson(
                join(root, 'node_modules', name, 'package.json'),
            );
            expect(installed.version).toBe(version);
        },
    );

    it('package.json 对注入库声明精确版本（不带 ^ / ~）', () => {
        const declared = readJson(join(root, 'package.json')).dependencies;
        for (const [name, version] of Object.entries(LOCKED_VERSIONS)) {
            expect(declared?.[name]).toBe(version);
        }
    });

    it('webdav 的 RN 入口保留插件可见的现有导出', () => {
        // 与 Metro 一致走 react-native 条件，不 mock
        expect(require.resolve('webdav')).toMatch(
            /webdav\/dist\/react-native\/index\.js$/,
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
});
