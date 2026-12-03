/**
 * #705 添加到歌单时标「已添加」：哪些本地歌单（含「我喜欢」）已经有这首歌
 * 读的是备份用的一致快照（串行队列内）；存储降级或有歌单读不出来时整体 reject，调用方当作没有标记
 */
import { mediaKey } from '@/utils/media';

import type { ILocalPlaylistTransfer } from './types';
import type { MediaRef } from '@/types';

export async function idsContaining(
    playlist: Pick<ILocalPlaylistTransfer, 'snapshotLocalPlaylists'>,
    ref: MediaRef,
): Promise<ReadonlySet<string>> {
    const key = mediaKey(ref);
    const playlists = await playlist.snapshotLocalPlaylists();
    return new Set(
        playlists
            .filter(p => p.musicList.some(item => mediaKey(item) === key))
            .map(p => p.id),
    );
}
