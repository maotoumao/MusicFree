/**
 * app 私有文件路径布局
 * basePath = app 私有外部根目录（Android 外部私有目录 / iOS 文档目录）：免权限、文件管理器可见、= legacy 原路径
 * （Android 外部私有目录不可写时退到内部文件目录，见 basePath）
 * 持久化 MMKV、插件源码、下载等「用户可见 / 需升级延续」的文件都挂在此根下
 */
import {
    DocumentDirectoryPath,
    ExternalDirectoryPath,
} from '@dr.pogodin/react-native-fs';
import { createMMKV } from 'react-native-mmkv';

import { os } from '@/infra/device';

/**
 * 外部私有目录能否放 MMKV：部分模拟器（如雷电）上它可能为 null 或无法 mmap，
 * MMKV 照样建出实例、写入时才抛错，启动装配随之中断（#740）。故先建个探针写一次
 */
function canStoreIn(dir: string | null | undefined): dir is string {
    if (!dir) {
        return false;
    }
    try {
        createMMKV({ id: 'App.storageProbe', path: `${dir}/mmkv` }).set(
            'ok',
            true,
        );
        return true;
    } catch {
        return false;
    }
}

/**
 * ExternalDirectoryPath 在 iOS 为空串，故 iOS 走文档目录；
 * Android 外部私有目录不可写时退到内部文件目录（文件管理器看不到，但 App 能用）
 */
export const basePath =
    os !== 'ios' && canStoreIn(ExternalDirectoryPath)
        ? ExternalDirectoryPath
        : DocumentDirectoryPath;

/**
 * **默认**下载目录（app 私有根下的 download/）：免权限、卸载即删
 * 用户可在设置里改到任意目录，故这只是缺省值——有效目录一律问 `core/download`
 * （`resolveDownloadDir`），别在别处拿这个常量当「下载目录」用
 */
export const defaultDownloadDir = `${basePath}/download`;

/**
 * 歌词文本根目录（app 私有根下的 lyric/）
 * 其下分两区：custom/ 是用户手工编辑的词（持久），cache-v3/ 是插件词与关联来源的词（可淘汰；更早的 cache/、cache-v2/ 已作废）
 */
export const lyricDir = `${basePath}/lyric`;
