/** Buffer 5.x（与 React Native 生态同版本）没有 base64url，补上；解码时它的 base64 本来就认 - 和 _ */
import { Buffer } from 'buffer/';

const isBase64Url = (encoding: unknown) =>
    typeof encoding === 'string' && encoding.toLowerCase() === 'base64url';

type AnyFunction = (this: unknown, ...args: unknown[]) => unknown;

/** 包一层：参数里的 base64url 换成 base64 */
function acceptBase64Url(target: object, name: string) {
    const methods = target as Record<string, AnyFunction>;
    const original = methods[name]!;
    methods[name] = function (...args) {
        return original.apply(
            this,
            args.map((arg, i) => (i > 0 && isBase64Url(arg) ? 'base64' : arg)),
        );
    };
}

const { toString } = Buffer.prototype;
Buffer.prototype.toString = function (encoding?: string, ...range: number[]) {
    if (!isBase64Url(encoding)) return toString.call(this, encoding, ...range);
    return toString
        .call(this, 'base64', ...range)
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/[=]+$/, '');
};
acceptBase64Url(Buffer, 'from');
acceptBase64Url(Buffer.prototype, 'write');

// base64 的长度按补齐 = 算，base64url 省掉了 =，要自己算
const { byteLength, isEncoding } = Buffer;
Buffer.byteLength = ((value: string, encoding?: string) =>
    isBase64Url(encoding)
        ? Buffer.from(value, encoding).length
        : byteLength(value, encoding as 'utf8')) as typeof Buffer.byteLength;
Buffer.isEncoding = ((encoding: string) =>
    isBase64Url(encoding) || isEncoding(encoding)) as typeof Buffer.isEncoding;

export { Buffer };
