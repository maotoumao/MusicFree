/**
 * 下载解析透传响度元数据：合法值带到 DownloadSource，非法值按未知处理
 */
import { resolveDownloadSource } from './source';

import type { Plugin } from '@/core/plugin';
import type { MediaSource, MusicItem } from '@/types';

const music = { platform: 'demo', id: 'song-1', title: 't' } as MusicItem;

const mkPlugin = (ms: MediaSource): Plugin =>
    ({ methods: { getMediaSource: async () => ms } } as unknown as Plugin);

describe('resolveDownloadSource 响度元数据', () => {
    it('合法的 loudness / peak 带到解析结果', async () => {
        const plugin = mkPlugin({
            url: 'https://x/a.flac',
            quality: 'super',
            loudness: -9.4,
            peak: -0.3,
        });
        expect(
            await resolveDownloadSource(plugin, music, 'super', 'asc'),
        ).toEqual({
            url: 'https://x/a.flac',
            headers: {},
            resolvedQuality: 'super',
            loudness: -9.4,
            peak: -0.3,
        });
    });

    it('非法字段丢掉，另一字段照常；都没有时不出现', async () => {
        const bad = mkPlugin({
            url: 'https://x/a.flac',
            loudness: Number.NEGATIVE_INFINITY,
            peak: 6,
        });
        expect(
            await resolveDownloadSource(bad, music, 'standard', 'asc'),
        ).toEqual({
            url: 'https://x/a.flac',
            headers: {},
            resolvedQuality: 'standard',
            peak: 6,
        });

        const plain = mkPlugin({ url: 'https://x/a.flac' });
        expect(
            await resolveDownloadSource(plain, music, 'standard', 'asc'),
        ).toEqual({
            url: 'https://x/a.flac',
            headers: {},
            resolvedQuality: 'standard',
        });
    });
});
