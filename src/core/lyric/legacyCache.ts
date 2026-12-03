/**
 * 1.0.0 歌词缓存作废：1.0.0 没补 0.x 旧歌词协议时，会把「只有译文」或「没词」记进缓存；
 * 新缓存换到 cache-v2，旧目录里的缓存条目在启动淘汰时删掉（fileStore.pruneLyricCache 调一行）
 */
import { readDir, unlink } from '@dr.pogodin/react-native-fs';

import { lyricDir } from '@/infra/paths';

/** 1.0.0 的缓存目录（新目录是 cache-v2） */
const LEGACY_CACHE_DIR = `${lyricDir}/cache`;
/** 1.0.0 缓存条目：64 位十六进制摘要 + .json（正文）/ .none（负缓存） */
const LEGACY_ENTRY = /^[0-9a-f]{64}\.(json|none)$/;

/**
 * 只删旧目录直接子级里、名字是缓存条目的普通文件：不递归、不删目录本身，
 * 用户若把这个目录选成了别的用途（如下载目录），里面别的文件不受影响；删不掉下次启动再试
 */
export async function removeLegacyLyricCache(): Promise<void> {
    const entries = await readDir(LEGACY_CACHE_DIR).catch(() => []);
    for (const entry of entries) {
        if (entry.isFile() && LEGACY_ENTRY.test(entry.name)) {
            await unlink(entry.path).catch(() => undefined);
        }
    }
}
