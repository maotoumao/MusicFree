import { isLocalPlatform } from '@/utils/media';

import type { t as translate } from '@/i18n';

/**
 * 来源标签的显示文字：本地歌曲的 platform 是固定的 wire 值，显示时换成当前语言，其余原样返回
 * `t` 由调用方从 useT 取，切换语言后随订阅刷新
 */
function sourceLabel(platform: string, t: typeof translate): string {
    return isLocalPlatform(platform) ? t('media.localSource') : platform;
}

export { sourceLabel };
