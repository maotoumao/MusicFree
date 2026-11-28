/**
 * 音源缓存的落盘边界：不精确的解析结果（音质回退 / 相似歌）只进内存、不持久化
 */
import { SourceCache } from './sourceCache';

import type { ResolvedSource } from './sourceCache';

const mockSetObject = jest.fn();

jest.mock('@/infra/storage', () => ({
    getOrCreateMMKV: () => ({ getAllKeys: () => [], remove: () => undefined }),
    getObject: () => undefined,
    setObject: (...args: unknown[]) => mockSetObject(...args),
}));

const resolved = (extra: Partial<ResolvedSource> = {}): ResolvedSource => ({
    source: { url: 'https://cdn/a.mp3' },
    streamType: 'progressive' as ResolvedSource['streamType'],
    quality: 'standard',
    ...extra,
});

beforeEach(() => {
    mockSetObject.mockClear();
});

describe('SourceCache 落盘', () => {
    it('精确结果写穿持久化', async () => {
        const cache = new SourceCache();

        await cache.resolveWith('k', async () => ({ resolved: resolved() }));

        expect(mockSetObject).toHaveBeenCalledTimes(1);
    });

    it('不精确结果只进内存，命中时保留标记', async () => {
        const cache = new SourceCache();

        await cache.resolveWith('k', async () => ({
            resolved: resolved({ quality: 'high', approximate: true }),
        }));

        expect(mockSetObject).not.toHaveBeenCalled();
        expect(cache.get('k')).toMatchObject({ approximate: true });
    });
});
