/**
 * 响度元数据（MediaSource.loudness / peak）的两条插件入口：getMediaSource 返回值与 MusicItem.source[q] 内嵌
 */
import { methodNormalizers, normalizeMediaItem } from './normalizer';

import type { MusicItem, SearchResult } from '@/types';

const normalizeMediaSource = (raw: unknown) =>
    methodNormalizers.getMediaSource.normalizeResult!(raw, 'p');

describe('getMediaSource 返回值', () => {
    it('合法值原样保留', () => {
        const raw = {
            url: 'https://x/a.flac',
            quality: 'super',
            loudness: -9.4,
            peak: -0.3,
        };
        expect(normalizeMediaSource(raw)).toEqual(raw);
    });

    it('非法字段删掉，其余字段不动，不改插件对象', () => {
        const raw = {
            url: 'https://x/a.flac',
            headers: { Referer: 'r' },
            maxAge: 60,
            loudness: 0.1,
            peak: Number.NaN,
        };
        expect(normalizeMediaSource(raw)).toEqual({
            url: 'https://x/a.flac',
            headers: { Referer: 'r' },
            maxAge: 60,
        });
        expect(raw.loudness).toBe(0.1);
    });

    it('只给 peak 也保留', () => {
        expect(normalizeMediaSource({ url: 'u', peak: 0 })).toEqual({
            url: 'u',
            peak: 0,
        });
    });

    it('null 原样返回', () => {
        expect(normalizeMediaSource(null)).toBeNull();
    });
});

describe('MusicItem.source[q] 内嵌', () => {
    it('逐档独立校验，其余字段与非对象档原样保留', () => {
        const item = normalizeMediaItem(
            {
                id: '1',
                title: 't',
                source: {
                    standard: { url: 's', loudness: -9.6, peak: -0.8 },
                    high: { url: 'h', loudness: -70.1, peak: 6.1 },
                    super: { url: 'x', loudness: 'loud', peak: -0.3 },
                    low: 'bad',
                },
            },
            'p',
        );
        expect(item.source).toEqual({
            standard: { url: 's', loudness: -9.6, peak: -0.8 },
            high: { url: 'h' },
            super: { url: 'x', peak: -0.3 },
            low: 'bad',
        });
    });

    it('经 search 归口的结果同样校验', () => {
        const result = methodNormalizers.search.normalizeResult!(
            {
                isEnd: true,
                data: [
                    {
                        id: '1',
                        source: { standard: { url: 's', loudness: Infinity } },
                    },
                ],
            },
            'p',
        ) as SearchResult<'music'>;
        expect((result.data[0] as MusicItem).source).toEqual({
            standard: { url: 's' },
        });
    });

    it('没有要剔除的值时沿用原表，不重建', () => {
        const source = { standard: { url: 's', loudness: -9 }, ext: 1 };
        expect(normalizeMediaItem({ id: '1', source }, 'p').source).toBe(
            source,
        );
    });

    it('未知扩展键与 __proto__ 键原样保留，不改原型', () => {
        const source = JSON.parse(
            '{"standard":{"url":"s","peak":7},"__proto__":{"x":1},"ext":{"loudness":5}}',
        ) as Record<string, unknown>;
        const out = normalizeMediaItem({ id: '1', source }, 'p')
            .source as Record<string, unknown>;
        expect(out).not.toBe(source);
        expect(out.standard).toEqual({ url: 's' });
        expect(out.ext).toBe(source.ext);
        expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
        expect(
            Object.getOwnPropertyDescriptor(out, '__proto__')?.value,
        ).toEqual({ x: 1 });
    });

    it('没有 source 的条目不多出字段', () => {
        expect(normalizeMediaItem({ id: '1' }, 'p')).toEqual({
            id: '1',
            platform: 'p',
        });
    });
});

describe('getMusicInfo 补丁', () => {
    const normalizePatch = (raw: unknown) =>
        methodNormalizers.getMusicInfo.normalizeResult!(raw, 'p');

    it('补丁里的内嵌音源同样剔除非法响度元数据', () => {
        expect(
            normalizePatch({
                id: 'x',
                title: 'T',
                source: {
                    standard: { url: 's', loudness: -9.6, peak: 'x' },
                    high: { url: 'h', loudness: Number.NaN },
                },
            }),
        ).toEqual({
            title: 'T',
            source: {
                standard: { url: 's', loudness: -9.6 },
                high: { url: 'h' },
            },
        });
    });

    it('没有 source 的补丁照旧', () => {
        expect(normalizePatch({ title: 'T', url: 'u' })).toEqual({
            title: 'T',
        });
    });
});
