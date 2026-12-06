/**
 * 插件取不到词时，回落读这首歌在本机的文件（下载来的、0.x 旧下载锚点）旁的同名 .lrc 与内嵌歌词
 * 0.6.x 的行为：插件词拿不到（插件没装 / 被禁用 / 接口失败）时仍有本地歌词可看。
 * 本地平台的歌本就由本地插件读这些，不走这里
 */
import {
    isLocalPlatform,
    localAnchorToUri,
    LOCAL_MEDIA_PLATFORM,
} from '@/utils/media';

import { toStoredText } from './storedText';

import type { LyricText } from './types';
import type { IMediaMeta } from '@/core/mediaMeta';
import type { IPluginManager } from '@/core/plugin';
import type { MusicItem } from '@/types';

export async function readLocalFileLyric(
    item: MusicItem,
    mediaMeta: IMediaMeta,
    pluginManager: IPluginManager,
): Promise<LyricText | null> {
    if (isLocalPlatform(item.platform)) {
        return null;
    }
    try {
        const path = mediaMeta.getLocalFiles(item)[0]?.path;
        const localPlugin = pluginManager.getByPlatform(LOCAL_MEDIA_PLATFORM);
        if (!path || !localPlugin) {
            return null;
        }
        const raw = await localPlugin.methods.getLyric({
            ...item,
            platform: LOCAL_MEDIA_PLATFORM,
            url: localAnchorToUri(path),
        });
        return toStoredText(raw);
    } catch {
        return null; // 文件已不在 / 读不出：当没有
    }
}
