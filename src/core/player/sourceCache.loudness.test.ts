/**
 * 音源缓存存取响度元数据：内存命中、落盘后水合都带上；落盘数据被篡改时按未知处理
 */
import { SourceCache } from './sourceCache';

import type { ResolvedSource } from './sourceCache';

const mockSetObject = jest.fn();
/** 模拟 MMKV 里已落盘的条目 */
const mockPersisted = new Map<string, unknown>();

jest.mock('@/infra/storage', () => ({
    getOrCreateMMKV: () => ({
        getAllKeys: () => [...mockPersisted.keys()],
        remove: (key: string) => mockPersisted.delete(key),
    }),
    getObject: (_mmkv: unknown, key: string) => mockPersisted.get(key),
    setObject: (_mmkv: unknown, key: string, value: unknown) => {
        mockSetObject(key, value);
        mockPersisted.set(key, JSON.parse(JSON.stringify(value)));
    },
}));

/** 不带响度元数据的解析结果 */
const plain: ResolvedSource = {
    source: { url: 'https://cdn/a.flac' },
    streamType: 'progressive' as ResolvedSource['streamType'],
    quality: 'super',
};
const resolved: ResolvedSource = { ...plain, loudness: -9.4, peak: -0.3 };

beforeEach(() => {
    mockSetObject.mockClear();
    mockPersisted.clear();
});

describe('SourceCache 响度元数据', () => {
    it('内存命中带回 loudness / peak', async () => {
        const cache = new SourceCache();
        await cache.resolveWith('k', async () => ({ resolved }));

        expect(cache.get('k')).toEqual(resolved);
    });

    it('落盘后重启水合仍带回', async () => {
        await new SourceCache().resolveWith('k', async () => ({ resolved }));
        expect(mockSetObject).toHaveBeenCalledTimes(1);

        expect(new SourceCache().get('k')).toEqual(resolved);
    });

    it('只有其一时只带其一；都没有的旧条目照常可用', async () => {
        const cache = new SourceCache();
        const peakOnly: ResolvedSource = { ...plain, peak: -0.3 };
        await cache.resolveWith('a', async () => ({ resolved: peakOnly }));
        await cache.resolveWith('b', async () => ({ resolved: plain }));

        const hydrated = new SourceCache();
        expect(hydrated.get('a')).toEqual(peakOnly);
        expect(hydrated.get('b')).toEqual(plain);
    });

    it('落盘值被篡改成非法值时丢掉该字段，条目保留', async () => {
        await new SourceCache().resolveWith('k', async () => ({ resolved }));
        const entry = mockPersisted.get('k') as Record<string, unknown>;
        mockPersisted.set('k', { ...entry, loudness: 5, peak: 'x' });

        expect(new SourceCache().get('k')).toEqual(plain);
    });
});
