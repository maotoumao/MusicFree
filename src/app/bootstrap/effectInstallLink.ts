/**
 * 音效包一键安装链接 `musicfree://effect/<encodeURIComponent(url)>`（契约 §3.4）
 * deepLinkHandler 只负责收事件；这里取出地址交给 core 下载并解析，导入确认由界面按 pendingImport 弹出
 * 网页能随手拼出这种链接，所以只下载、解析，不会静默装上：落盘必须等用户在确认里点头（confirmImport）
 */
import { showToast } from '@/components/overlay';
import { audioEffect } from '@/core/audioEffect';
import { t } from '@/i18n';
import { normalizeHttpUrl } from '@/utils/url';

const EFFECT_URL_PREFIX = 'musicfree://effect/';

/** 是不是音效包安装链接 */
export function isEffectInstallLink(url: string): boolean {
    return url.startsWith(EFFECT_URL_PREFIX);
}

/**
 * 取出要下载的地址：整体编码过的（`https%3A%2F%2F...`）解一层；直接嵌入的 `https://...` 原样用
 * （再解一层会把查询参数里的 `%26` 之类解掉、改坏签名）。解不开返回原文，由 core 判为无效
 */
export function parseEffectInstallLink(url: string): string {
    const part = url.slice(EFFECT_URL_PREFIX.length);
    if (/^https?:\/\//i.test(part)) {
        return part;
    }
    try {
        return decodeURIComponent(part);
    } catch {
        return part;
    }
}

/**
 * 交给 core：下载、解析，结果进 pendingImport；core 内部恒 resolve
 * 参数不是 http(s) 地址时是链接本身坏了：就地提示链接无效，不走 core 那句「不是有效的音效包」
 */
export function scheduleEffectInstallLink(url: string): void {
    const target = normalizeHttpUrl(parseEffectInstallLink(url));
    if (!target) {
        showToast(t('audioEffect.pack.linkPrompt.invalid'), { type: 'error' });
        return;
    }
    audioEffect.importFromLink(target).catch(() => undefined);
}
