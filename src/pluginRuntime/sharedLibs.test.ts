/**
 * 插件可 require 的库的版本契约
 * 导出形状、解析与序列化结果都随版本变化，插件看得见；升级要单独决定，不随依赖批量升级
 */
import { readFileSync } from 'fs';
import { join } from 'path';

/** 前导打包用的版本；react-native-url-polyfill 是插件的全局 URL */
const LOCKED_VERSIONS: Record<string, string> = {
    axios: '1.21.1',
    'big-integer': '1.6.52',
    cheerio: '1.0.0-rc.12',
    'crypto-js': '4.2.0',
    dayjs: '1.11.21',
    he: '1.2.0',
    qs: '6.15.3',
    'react-native-url-polyfill': '3.0.0',
    webdav: '5.10.0',
};

const root = join(__dirname, '../..');
const readJson = (...path: string[]) =>
    JSON.parse(readFileSync(join(root, ...path, 'package.json'), 'utf8')) as {
        version: string;
        dependencies: Record<string, string>;
    };

test.each(Object.entries(LOCKED_VERSIONS))('%s 锁定在 %s', (name, version) => {
    expect(readJson('node_modules', name).version).toBe(version);
    // package.json 里也是精确版本，不带 ^ / ~
    expect(readJson().dependencies[name]).toBe(version);
});
