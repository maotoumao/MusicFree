/**
 * 0.x「上传本地歌词」兼容：0.6.x 把用户上传的歌词存在
 * `${basePath}/local_lrc/<md5(platform)>/<md5(id)>.lrc`（译文同名 `.tran.lrc`），优先于插件词。
 * 1.0 不再写这里，只读；「恢复默认歌词」时随自定义词一起删掉，否则恢复后又回到这份旧词
 */
import { exists, readFile, unlink } from '@dr.pogodin/react-native-fs';
import CryptoJS from 'crypto-js';

import { basePath } from '@/infra/paths';

import { toStoredText } from './storedText';

import type { LyricText } from './types';
import type { MediaRef } from '@/types';

function basePathOf(ref: MediaRef): string {
    return `${basePath}/local_lrc/${CryptoJS.MD5(
        ref.platform,
    ).toString()}/${CryptoJS.MD5(ref.id).toString()}`;
}

export async function readLegacyUploadedLyric(
    ref: MediaRef,
): Promise<LyricText | null> {
    const base = basePathOf(ref);
    try {
        if (!(await exists(`${base}.lrc`))) {
            return null;
        }
        const rawLrc = await readFile(`${base}.lrc`, 'utf8');
        const translation = (await exists(`${base}.tran.lrc`))
            ? await readFile(`${base}.tran.lrc`, 'utf8')
            : undefined;
        return toStoredText({ rawLrc, translation });
    } catch {
        return null;
    }
}

/** 删掉这首歌的 0.x 上传歌词（原文与译文）；文件不在或删不掉都当已删 */
export async function removeLegacyUploadedLyric(ref: MediaRef): Promise<void> {
    const base = basePathOf(ref);
    await Promise.all(
        [`${base}.lrc`, `${base}.tran.lrc`].map(path =>
            unlink(path).catch(() => undefined),
        ),
    );
}
