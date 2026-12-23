import type { PluginMethodName } from '@/core/plugin';

/**
 * 推荐源资格：能按分类取推荐歌单即可；没有取分类标签的方法时只有默认分类
 * 模块级常量、稳定引用，供 usePluginsWithMethods memo 化
 */
export const RECOMMEND_METHODS: readonly PluginMethodName[] = [
    'getRecommendPlaylistsByTag',
];
