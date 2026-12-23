import {
    getQualityFallbackOrder,
    resolveDownloadSource,
    resolveEmbeddedSource,
} from './source';

import type { Plugin } from '@/core/plugin';
import type { MediaSource, MusicItem, QualityKey } from '@/types';

const music = {
    platform: 'demo',
    id: 'song-1',
    title: 't',
    artist: 'a',
} as unknown as MusicItem;

/** 用给定 getMediaSource 造一个最小 Plugin */
const mkPlugin = (
    getMediaSource: (
        m: MusicItem,
        q: QualityKey,
    ) => Promise<MediaSource | null>,
): Plugin => ({ methods: { getMediaSource } } as unknown as Plugin);

describe('getQualityFallbackOrder', () => {
    it('asc：从目标往更高、再往更低', () => {
        expect(getQualityFallbackOrder('standard', 'asc')).toEqual([
            'standard',
            'high',
            'super',
            'low',
        ]);
    });

    it('desc：从目标往更低、再往更高', () => {
        expect(getQualityFallbackOrder('high', 'desc')).toEqual([
            'high',
            'standard',
            'low',
            'super',
        ]);
    });

    it('目标不在排位表则返回完整排位', () => {
        expect(getQualityFallbackOrder('unknown' as QualityKey, 'asc')).toEqual(
            ['low', 'standard', 'high', 'super'],
        );
    });
});

describe('resolveDownloadSource', () => {
    it('返回首个 progressive 直链 + 实际命中音质', async () => {
        const plugin = mkPlugin(async (_m, q) =>
            q === 'high' ? { url: 'https://x/a.mp3', quality: q } : null,
        );
        const r = await resolveDownloadSource(plugin, music, 'standard', 'asc');
        expect(r).toEqual({
            url: 'https://x/a.mp3',
            headers: {},
            resolvedQuality: 'high',
        });
    });

    it('跳过 HLS/DASH 继续回退', async () => {
        const plugin = mkPlugin(async (_m, q) => {
            if (q === 'standard') return { url: 'https://x/a.m3u8' };
            if (q === 'high') return { url: 'https://x/a.flac' };
            return null;
        });
        const r = await resolveDownloadSource(plugin, music, 'standard', 'asc');
        expect(r?.url).toBe('https://x/a.flac');
    });

    it('getMediaSource 抛错视为无源、继续回退', async () => {
        const plugin = mkPlugin(async (_m, q) => {
            if (q === 'standard') throw new Error('boom');
            return q === 'high' ? { url: 'https://x/a.mp3' } : null;
        });
        const r = await resolveDownloadSource(plugin, music, 'standard', 'asc');
        expect(r?.resolvedQuality).toBe('high');
    });

    it('全部音质无源则返 null', async () => {
        const plugin = mkPlugin(async () => null);
        expect(
            await resolveDownloadSource(plugin, music, 'standard', 'asc'),
        ).toBeNull();
    });

    it('采信插件声明的实际命中音质（ms.quality）', async () => {
        const plugin = mkPlugin(async (_m, q) =>
            q === 'standard'
                ? { url: 'https://x/a.flac', quality: 'high' }
                : null,
        );
        const r = await resolveDownloadSource(plugin, music, 'standard', 'asc');
        expect(r?.resolvedQuality).toBe('high');
    });

    it('跳过非 http(s) URL（ftp/file）继续回退', async () => {
        const plugin = mkPlugin(async (_m, q) => {
            if (q === 'standard') return { url: 'ftp://x/a.mp3' };
            if (q === 'high') return { url: 'https://x/a.mp3' };
            return null;
        });
        const r = await resolveDownloadSource(plugin, music, 'standard', 'asc');
        expect(r?.url).toBe('https://x/a.mp3');
    });

    it('已有下载好的文件时只问更高的音质，插件给了更低的也不要', async () => {
        const asked: QualityKey[] = [];
        const plugin = mkPlugin(async (_m, q) => {
            asked.push(q);
            return { url: 'https://x/a.mp3', quality: 'standard' };
        });
        const resolve = (owned: QualityKey) =>
            resolveDownloadSource(plugin, music, 'super', 'desc', owned);

        await expect(resolve('high')).resolves.toBeNull();
        expect(asked).toEqual(['super']);
        await expect(resolve('low')).resolves.toMatchObject({
            resolvedQuality: 'standard',
        });
    });

    it('并入 userAgent 到 headers', async () => {
        const plugin = mkPlugin(async () => ({
            url: 'https://x/a.mp3',
            userAgent: 'UA/1',
        }));
        const r = await resolveDownloadSource(plugin, music, 'standard', 'asc');
        expect(r?.headers['User-Agent']).toBe('UA/1');
    });
});

describe('resolveEmbeddedSource', () => {
    const songWith = (over: Partial<MusicItem>) => ({ ...music, ...over });

    it('同一档先看 source 再看 qualities，都没有才降档，最后是顶层 url', () => {
        const full = songWith({
            source: { high: { url: 'https://a.test/s-high.flac' } },
            qualities: {
                high: { url: 'https://a.test/q-high.flac' },
                standard: { url: 'https://a.test/q-std.mp3' },
            },
            url: 'https://a.test/top.mp3',
        });
        expect(resolveEmbeddedSource(full, 'high', 'desc')?.url).toBe(
            'https://a.test/s-high.flac',
        );
        expect(
            resolveEmbeddedSource({ ...full, source: {} }, 'super', 'desc'),
        ).toMatchObject({
            url: 'https://a.test/q-high.flac',
            resolvedQuality: 'high',
        });
        expect(
            resolveEmbeddedSource(
                songWith({ url: 'https://a.test/top.mp3' }),
                'super',
                'asc',
            ),
        ).toMatchObject({ resolvedQuality: 'standard' });
    });

    it('地址里有残缺字符时跳过，继续找下一条', () => {
        const song = songWith({
            source: { standard: { url: 'https://a.test/\ud800.mp3' } },
            url: 'https://a.test/top.mp3',
        });
        expect(resolveEmbeddedSource(song, 'standard', 'asc')?.url).toBe(
            'https://a.test/top.mp3',
        );
    });

    it('流媒体和非 http(s) 地址不能下载；什么都没有返回 null', () => {
        expect(
            resolveEmbeddedSource(
                songWith({
                    source: { standard: { url: 'https://a.test/a.m3u8' } },
                    url: 'file:///a.mp3',
                }),
                'standard',
                'asc',
            ),
        ).toBeNull();
        expect(resolveEmbeddedSource(music, 'standard', 'asc')).toBeNull();
    });

    it('已有下载好的文件时只接受更高的音质', () => {
        const song = songWith({
            qualities: { super: { url: 'https://a.test/q-super.flac' } },
            url: 'https://a.test/top.mp3',
        });
        const resolve = (owned: QualityKey) =>
            resolveEmbeddedSource(song, 'super', 'desc', owned);
        expect(resolve('high')?.resolvedQuality).toBe('super');
        expect(resolve('super')).toBeNull();
        expect(
            resolveEmbeddedSource(
                songWith({ url: 'https://a.test/top.mp3' }),
                'super',
                'desc',
                'high',
            ),
        ).toBeNull();
    });
});
