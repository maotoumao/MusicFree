import { LIMITS } from '@/pluginRuntime/protocol';

import { decodeMessage } from './pluginRuntime';

jest.mock('./specs/pluginRuntime', () => ({ __esModule: true, default: null }));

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

describe('decodeMessage', () => {
    it('二进制按路径放回，类型保留', () => {
        const message = decodeMessage(
            result({ a: [null, 1], b: null }, [
                slot(['a', '0'], 'Uint8Array', 1, 2),
                slot(['b'], 'ArrayBuffer', 3, 2),
            ]),
            binary,
        ) as { value: { a: unknown[]; b: ArrayBuffer }; binaries: unknown[] };
        expect(message.value.a).toEqual([Uint8Array.from([2, 3]), 1]);
        expect(new Uint8Array(message.value.b)).toEqual(
            Uint8Array.from([4, 5]),
        );
        expect(message.binaries).toEqual([]);
    });

    it('返回值本身就是二进制', () => {
        expect(
            decodeMessage(result(null, [slot([], 'Uint8Array', 0, 5)]), binary),
        ).toMatchObject({ value: Uint8Array.from([1, 2, 3, 4, 5]) });
    });

    it.each([
        ['原型链上的键', ['__proto__', 'x']],
        ['继承来的属性', ['constructor']],
        ['已有值的位置', ['a']],
        ['不存在的位置', ['none', 'x']],
    ])('拒绝指向%s的路径', (_, path) => {
        expect(() =>
            decodeMessage(
                result({ a: 1 }, [slot(path, 'Uint8Array', 0, 1)]),
                binary,
            ),
        ).toThrow('bad binary path');
        expect(({} as { x?: unknown }).x).toBeUndefined();
    });

    it('越界的区间抛错', () => {
        expect(() =>
            decodeMessage(
                result({ a: null }, [slot(['a'], 'Uint8Array', 3, 9)]),
                binary,
            ),
        ).toThrow('Invalid typed array length');
    });

    it('总量过大时换成 resultInvalid', () => {
        expect(
            decodeMessage(
                result(null, []),
                new ArrayBuffer(LIMITS.resultBytes * 2),
            ),
        ).toEqual({ t: 'resultInvalid', cid: 1, reason: 'size' });
    });
});
