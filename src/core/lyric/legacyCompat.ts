/**
 * 0.x 插件兼容（歌词侧）：条目自带歌词时，插件没实现取词也照样走插件归口——归口会用上条目歌词（0.x 行为）
 */
import { isLyricUrl, isNonBlankLyric } from '@/utils/media';

import type { Plugin } from '@/core/plugin';
import type { MusicItem } from '@/types';

/**
 * 条目自己带着歌词（0.x 插件常在搜索结果里直接给 rawLrc 或歌词 URL）
 * 插件没实现 getLyric 时，取词要不要走插件归口就看它
 */
export function hasEmbeddedLyric(item: MusicItem): boolean {
    return isNonBlankLyric(item.rawLrc) || isLyricUrl(item.lrc);
}

/** 插件能不能为这首取词：实现了 getLyric，或条目自带歌词 */
export function canFetchLyric(plugin: Plugin, item: MusicItem): boolean {
    return plugin.supportedMethods.has('getLyric') || hasEmbeddedLyric(item);
}
