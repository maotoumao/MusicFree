/**
 * 插件自己的持久数据（插件里的 require('musicfree/storage')）
 * 每个插件一个 MMKV，id 用插件身份的 SHA-256：platform 是插件声明的任意字符串，不能直接当文件名
 */
import CryptoJS from 'crypto-js';

import { getObject, getOrCreateMMKV, setObject } from '@/infra/storage';

import type { PluginDataStore } from '@/pluginRuntime/host/pluginData';
import type { MMKV } from 'react-native-mmkv';

/** 持久化契约，不能改 */
const storeId = (platform: string) =>
    `PluginStorage.${CryptoJS.SHA256(platform).toString()}`;

/** 存储出错（多半是空间不足）只影响这次读写，不能让插件用不了 */
function attempt<T>(platform: string, fallback: T, run: (mmkv: MMKV) => T): T {
    try {
        return run(getOrCreateMMKV(storeId(platform)));
    } catch (e) {
        console.error(`[plugin:${platform}] 存储读写失败`, e);
        return fallback;
    }
}

const pluginDataStore: PluginDataStore = {
    read: platform =>
        attempt(platform, {}, mmkv =>
            Object.fromEntries(
                mmkv
                    .getAllKeys()
                    .map(key => [key, getObject<unknown>(mmkv, key)] as const)
                    .filter(
                        (it): it is [string, string] =>
                            typeof it[1] === 'string',
                    ),
            ),
        ),
    set: (platform, key, value) =>
        attempt(platform, undefined, mmkv => {
            setObject(mmkv, key, value);
        }),
    remove: (platform, key) =>
        attempt(platform, undefined, mmkv => {
            mmkv.remove(key);
        }),
    clear: platform => attempt(platform, undefined, mmkv => mmkv.clearAll()),
};

export { pluginDataStore };
