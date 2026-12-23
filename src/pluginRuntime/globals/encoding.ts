/**
 * atob / btoa / TextDecoder 的行为以 Hermes 自带的为准（安卓现状）
 * V8 自带的更宽松或报错不同，桌面用这里的包装收紧到一致
 */
import { Buffer } from './buffer';

/** Hermes 不支持、V8 支持的编码（规范名） */
const UNSUPPORTED_ENCODINGS = new Set([
    'gbk',
    'gb18030',
    'big5',
    'euc-jp',
    'iso-2022-jp',
    'shift_jis',
    'euc-kr',
    'x-user-defined',
    'replacement',
]);

function createHermesLikeEncoding(NativeDecoder: typeof TextDecoder) {
    class HermesLikeTextDecoder extends NativeDecoder {
        constructor(label = 'utf-8', options?: TextDecoderOptions) {
            const reject = () => {
                throw new RangeError(`Unknown encoding: ${label}`);
            };
            try {
                super(label, options);
            } catch {
                return reject();
            }
            if (UNSUPPORTED_ENCODINGS.has(this.encoding)) reject();
        }
    }
    Object.defineProperty(HermesLikeTextDecoder, 'name', {
        value: 'TextDecoder',
    });

    return {
        TextDecoder: HermesLikeTextDecoder,
        atob(input: unknown): string {
            const text = String(input).replace(/[\t\n\f\r ]+/g, '');
            const body = text.length % 4 ? text : text.replace(/[=]{1,2}$/, '');
            if (body.length % 4 === 1)
                throw new Error('Not a valid base64 encoded string length');
            if (/[^A-Za-z0-9+/]/.test(body))
                throw new Error(
                    'Found invalid character when decoding base64 string',
                );
            return Buffer.from(body, 'base64').toString('latin1');
        },
        btoa(input: unknown): string {
            const text = String(input);
            for (let i = 0; i < text.length; i++)
                if (text.charCodeAt(i) > 0xff)
                    throw new Error(
                        'Found invalid character when converting to base64',
                    );
            return Buffer.from(text, 'latin1').toString('base64');
        },
    };
}

export { createHermesLikeEncoding };
