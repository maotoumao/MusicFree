/**
 * 原始歌词 → 可落盘 / 可展示的歌词文本（插件词与各兼容来源共用同一判据）
 */
import { parseLyric } from './parser';

import type { LyricText } from './types';
import type { RawLyric } from '@/types';

/**
 * 把原始歌词归一为可落盘的文本；解析不出可显示的行时返回 null
 *
 * 判「到底有没有词」必须真解析一次，不能只看 rawLrc 非空：插件可能返回一串空白，
 * 或只有 [ti:]/[ar:] 标签的空壳。把这些当成有词缓存下来，之后每次都是空白画布且不再联网
 */
export function toStoredText(raw: RawLyric | null): LyricText | null {
    const rawLrc = typeof raw?.rawLrc === 'string' ? raw.rawLrc : '';
    const translation =
        typeof raw?.translation === 'string' ? raw.translation : undefined;
    if (parseLyric(rawLrc, { translation }).lines.length === 0) {
        return null;
    }
    return translation === undefined ? { rawLrc } : { rawLrc, translation };
}
