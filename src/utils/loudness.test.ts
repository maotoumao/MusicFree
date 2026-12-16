import { omitInvalidLoudness, pickLoudness } from './loudness';

describe('pickLoudness 边界', () => {
    it.each([
        [-70, true],
        [0, true],
        [-9.4, true],
        [-70.1, false],
        [0.1, false],
        [Number.NaN, false],
        [Number.POSITIVE_INFINITY, false],
        [Number.NEGATIVE_INFINITY, false],
        ['-9', false],
        [null, false],
    ])('loudness = %p → 保留 %p', (loudness, kept) => {
        expect(pickLoudness({ loudness })).toEqual(kept ? { loudness } : {});
    });

    it.each([
        [-60, true],
        [6, true],
        [0, true],
        [-60.1, false],
        [6.1, false],
        [Number.NaN, false],
        [Number.POSITIVE_INFINITY, false],
        ['0', false],
    ])('peak = %p → 保留 %p', (peak, kept) => {
        expect(pickLoudness({ peak })).toEqual(kept ? { peak } : {});
    });

    it('两个字段各自独立判定，只给其一也有效', () => {
        expect(pickLoudness({ peak: -0.3 })).toEqual({ peak: -0.3 });
        expect(pickLoudness({ loudness: -9.4 })).toEqual({ loudness: -9.4 });
        expect(pickLoudness({ loudness: 3, peak: -0.3 })).toEqual({
            peak: -0.3,
        });
        expect(pickLoudness({ loudness: -9.4, peak: 'x' })).toEqual({
            loudness: -9.4,
        });
    });

    it('缺失 / null / undefined → 空对象', () => {
        expect(pickLoudness({})).toEqual({});
        expect(pickLoudness(null)).toEqual({});
        expect(pickLoudness(undefined)).toEqual({});
    });
});

describe('omitInvalidLoudness', () => {
    it('只删非法字段，其余字段不动，不改入参', () => {
        const input = {
            url: 'https://x/a.flac',
            quality: 'super',
            loudness: Number.NaN,
            peak: -0.3,
        };
        const out = omitInvalidLoudness(input);
        expect(out).toEqual({
            url: 'https://x/a.flac',
            quality: 'super',
            peak: -0.3,
        });
        expect('loudness' in out).toBe(false);
        expect(input.loudness).toBeNaN();
    });

    it('两者都非法时都删', () => {
        expect(
            omitInvalidLoudness({ url: 'u', loudness: '-9', peak: Infinity }),
        ).toEqual({ url: 'u' });
    });

    it('没有要删的就返回原对象', () => {
        const ok = { url: 'u', loudness: -70, peak: 6 };
        expect(omitInvalidLoudness(ok)).toBe(ok);
        const none = { url: 'u' };
        expect(omitInvalidLoudness(none)).toBe(none);
    });
});

describe('访问器属性与原型链', () => {
    /** loudness 是 getter：先给合法值、之后给非法值 */
    const flipping = () => {
        let reads = 0;
        return {
            url: 'u',
            peak: -1,
            get loudness() {
                reads += 1;
                return reads === 1 ? -9 : 999;
            },
        };
    };

    it('getter 每次读到的值可能不同：按非法处理，不调用 getter', () => {
        const getter = jest.fn(() => -9);
        const source = { url: 'u', peak: -1 };
        Object.defineProperty(source, 'loudness', {
            get: getter,
            enumerable: true,
        });
        expect(pickLoudness(source)).toEqual({ peak: -1 });
        const out = omitInvalidLoudness(source);
        expect(out).toEqual({ url: 'u', peak: -1 });
        expect(
            Object.getOwnPropertyDescriptor(out, 'loudness'),
        ).toBeUndefined();
        expect(getter).not.toHaveBeenCalled();
        expect(omitInvalidLoudness(flipping())).toEqual({ url: 'u', peak: -1 });
    });

    it('getter 抛错不影响规整', () => {
        const source = {
            url: 'u',
            get peak(): number {
                throw new Error('boom');
            },
        };
        expect(pickLoudness(source)).toEqual({});
        expect(() => omitInvalidLoudness(source)).not.toThrow();
        expect(omitInvalidLoudness(source)).toEqual({ url: 'u' });
    });

    it('原型链上的值不采信，复制后也读不到', () => {
        const source = Object.assign(
            Object.create({ loudness: -9, peak: -1 }) as object,
            { url: 'u' },
        );
        expect(pickLoudness(source)).toEqual({});
        const out = omitInvalidLoudness(source) as Record<string, unknown>;
        expect(out.loudness).toBeUndefined();
        expect(out.peak).toBeUndefined();
        expect(out.url).toBe('u');
    });

    it('键名是 __proto__ 的自有属性照样保留，不改原型', () => {
        const source = JSON.parse(
            '{"url":"u","loudness":5,"__proto__":{"x":1}}',
        ) as object;
        const out = omitInvalidLoudness(source);
        expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
        expect(
            Object.getOwnPropertyDescriptor(out, '__proto__')?.value,
        ).toEqual({ x: 1 });
        expect('loudness' in out).toBe(false);
    });
});
