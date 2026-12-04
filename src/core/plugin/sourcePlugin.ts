/**
 * 解析音源（播放、下载共用）用哪个插件：设了替代插件且它能解析音源（getMediaSource）就用它，
 * 喂的仍是原条目（身份不变）；否则用条目自己的插件。替代插件解析失败不回退原插件
 */
import type { IPluginManager, Plugin } from './types';
import type { MediaBase } from '@/types';

export function sourcePluginOf(
    plugins: Pick<
        IPluginManager,
        'getAlternative' | 'getByPlatform' | 'getByMediaItem'
    >,
    item: MediaBase,
): Plugin | undefined {
    const altPlatform = plugins.getAlternative(item.platform);
    const altPlugin = altPlatform
        ? plugins.getByPlatform(altPlatform)
        : undefined;
    return altPlugin?.supportedMethods.has('getMediaSource')
        ? altPlugin
        : plugins.getByMediaItem(item);
}
