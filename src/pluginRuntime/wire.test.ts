import { LIMITS } from './protocol';
import { decode, encode } from './wire';

const binary = Uint8Array.from([1, 2, 3, 4, 5]).buffer;
const result = (value: unknown, binaries: unknown[]) =>
    JSON.stringify({ t: 'result', cid: 1, value, binaries });
const slot = (
    path: string[],
    type: string,
    offset: number,
    length: number,
) => ({
    path,
    type,
    offset,
    length,
});

describe('decode', () => {
    it('二进制按路径放回，类型保留', () => {
        const message = decode(
            result({ a: [null, 1], b: null }, [
                slot(['a', '0'], 'Uint8Array', 0, 3),
                slot(['b'], 'ArrayBuffer', 3, 2),
            ]),
            binary,
        ) as { value: { a: unknown[]; b: ArrayBuffer }; binaries: unknown[] };
        expect(message.value.a).toEqual([Uint8Array.from([1, 2, 3]), 1]);
        expect(new Uint8Array(message.value.b)).toEqual(
            Uint8Array.from([4, 5]),
        );
        expect(message.binaries).toEqual([]);
    });

    it('返回值本身就是二进制', () => {
        expect(
            decode(result(null, [slot([], 'Uint8Array', 0, 5)]), binary),
        ).toMatchObject({ value: Uint8Array.from([1, 2, 3, 4, 5]) });
    });

    const invalid = { t: 'resultInvalid', cid: 1, reason: 'malformed' };

    it.each([
        ['原型链上的键', ['__proto__', 'x']],
        ['继承来的属性', ['constructor']],
        ['已有值的位置', ['a']],
        ['不存在的位置', ['none', 'x']],
    ])('路径指向%s时作废', (_, path) => {
        const slots = [slot(path, 'Uint8Array', 0, 1)];
        expect(decode(result({ a: 1 }, slots), binary)).toEqual(invalid);
        expect(({} as { x?: unknown }).x).toBeUndefined();
    });

    it.each([
        ['越界', [slot(['a'], 'ArrayBuffer', 0, 9)]],
        [
            '重叠',
            [
                slot(['a'], 'ArrayBuffer', 0, 5),
                slot(['b'], 'ArrayBuffer', 0, 5),
            ],
        ],
        ['负数', [slot(['a'], 'ArrayBuffer', 0, -1)]],
        ['缺字段', [{ path: ['a'] }]],
        ['不是数组', null],
    ])('区间%s时作废', (_, slots) => {
        const json = result({ a: null, b: null }, slots as unknown[]);
        expect(decode(json, binary)).toEqual(invalid);
    });

    it.each(['', '{', 'null', '1'])('连消息都不是时返回 null：%s', json => {
        expect(decode(json)).toBeNull();
    });

    it('总量过大时换成 resultInvalid', () => {
        expect(
            decode(
                result(null, []),
                new ArrayBuffer(LIMITS.resultBinaryBytes + 1),
            ),
        ).toEqual({ t: 'resultInvalid', cid: 1, reason: 'size' });
        expect(decode(result('x'.repeat(LIMITS.resultBytes * 2), []))).toEqual({
            t: 'resultInvalid',
            cid: 1,
            reason: 'size',
        });
    });
});

describe('encode', () => {
    it('插件改写 JSON 或 Object.prototype.toJSON 换不掉消息', () => {
        const { stringify } = JSON;
        const pong = { t: 'pong', seq: -1 };
        const target = Object.prototype as { toJSON?: unknown };
        JSON.stringify = () => stringify(pong);
        target.toJSON = () => pong;
        try {
            expect(encode({ t: 'log', level: 'log', args: [] })[0]).toContain(
                '"t":"log"',
            );
        } finally {
            JSON.stringify = stringify;
            delete target.toJSON;
        }
    });
});
