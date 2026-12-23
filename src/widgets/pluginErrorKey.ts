import type { PluginErrorReason } from '@/core/plugin';
import type { TranslationKey } from '@/i18n';

/** 插件用不了的原因 → 文案；插件列表与详情共用 */
const pluginErrorKey = {
    versionMismatch: 'pluginManager.installResult.versionMismatch',
    parseError: 'pluginManager.installResult.parseError',
    loadFailed: 'pluginManager.loadFailed',
    sourceUnavailable: 'pluginManager.loadFailed',
    suspended: 'pluginManager.suspended',
} satisfies Record<PluginErrorReason, TranslationKey>;

export { pluginErrorKey };
