/**
 * 0.x 本地歌兼容：只放在这里，本地插件只调 localFileUriOf、不感知 `$` 结构
 *
 * 0.6.x「本地音乐 → 导入」生成的条目没有 url，文件路径只记在内部字段 `$.localPath`；
 * 歌单迁移原样带进 1.0。旧版里播过的歌另有 mediaMeta 锚点兜着，没播过的只剩这个字段
 */
import { isNonEmptyString, isRecord } from '@/utils/guards';
import { localPathToUri } from '@/utils/media';

import type { MusicItem } from '@/types';

/** 本地歌的文件地址：优先 url，缺失时回退 0.x 的 `$.localPath`；都没有返回 undefined */
export function localFileUriOf(item: MusicItem): string | undefined {
    if (item.url) {
        return item.url;
    }
    const internal: unknown = (item as unknown as Record<string, unknown>).$;
    const legacyPath = isRecord(internal) ? internal.localPath : undefined;
    return isNonEmptyString(legacyPath)
        ? localPathToUri(legacyPath)
        : undefined;
}
