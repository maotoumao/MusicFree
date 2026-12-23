/**
 * 插件自己的持久数据（插件里的 require('musicfree/storage')）
 * 每个插件一个 MMKV，id 用插件身份的 SHA-256：platform 是插件声明的任意字符串，不能直接当文件名
 */
import CryptoJS from 'crypto-js';

import { getObject, getOrCreateMMKV, setObject } from '@/infra/storage';

import type { PluginDataStore } from '@/pluginRuntime/host/pluginData';
import type { MMKV } from 'react-native-mmkv';

/** 持久化契约，不能改；键存成 JSON 文本，因为 MMKV 不收空键 */
const storeOf = (platform: string) =>
    getOrCreateMMKV(`PluginStorage.${CryptoJS.SHA256(platform).toString()}`);

/** 写入出错（多半是空间不足）只影响这一次，不能让插件用不了 */
function attempt(platform: string, write: (mmkv: MMKV) => void): void {
    try {
        write(storeOf(platform));
    } catch (e) {
        console.error(`[plugin:${platform}] 存储写入失败`, e);
    }
}

const pluginDataStore: PluginDataStore = {
    read: platform => {
        const mmkv = storeOf(platform);
        return Object.fromEntries(
            mmkv
                .getAllKeys()
                .map(
                    key =>
                        [
                            JSON.parse(key) as string,
                            getObject<unknown>(mmkv, key),
                        ] as const,
                )
                .filter(
                    (it): it is [string, string] => typeof it[1] === 'string',
                ),
        );
    },
    set: (platform, key, value) =>
        attempt(platform, mmkv => setObject(mmkv, JSON.stringify(key), value)),
    remove: (platform, key) =>
        attempt(platform, mmkv => mmkv.remove(JSON.stringify(key))),
    clear: platform => attempt(platform, mmkv => mmkv.clearAll()),
};

export { pluginDataStore };
