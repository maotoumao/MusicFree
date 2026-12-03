import { defaultRecommendTagOf } from '@/core/plugin';

import type { Plugin, PluginMethodName } from '@/core/plugin';

/**
 * 推荐源资格：需完整「取分类标签 + 按分类取推荐歌单」流程的方法
 * 模块级常量、稳定引用，供 usePluginsWithMethods memo 化
 * 0.x 兼容插件可以没有取分类标签（按默认分类取，见 RecommendSourceView），故这里只要求后者、再由 isRecommendSource 收窄
 */
export const RECOMMEND_METHODS: readonly PluginMethodName[] = [
    'getRecommendPlaylistsByTag',
];

/** 方法集之外的推荐源资格：有取分类标签，或是有默认分类的 0.x 兼容插件 */
export function isRecommendSource(plugin: Plugin): boolean {
    return (
        plugin.supportedMethods.has('getRecommendPlaylistTags') ||
        defaultRecommendTagOf(plugin) !== undefined
    );
}
