/** 装配坑位级全局对象（契约附录 A1）；按插件绑定的版本由两层包装的外层形参提供 */
import { default as cloneFallback } from '@ungap/structured-clone';
import { Buffer } from 'buffer/';
import { URL, URLSearchParams } from 'whatwg-url-without-unicode';

import { Blob, File, FileReader, FormData } from './blob';
import {
    AbortController,
    AbortSignal,
    CustomEvent,
    DOMException,
    Event,
    EventTarget,
} from './events';

import type { HostPort } from '../protocol';
import type { TimerApi } from '../timers';

const STREAM_NAMES = [
    'ByteLengthQueuingStrategy',
    'CountQueuingStrategy',
    'ReadableByteStreamController',
    'ReadableStream',
    'ReadableStreamBYOBReader',
    'ReadableStreamBYOBRequest',
    'ReadableStreamDefaultController',
    'ReadableStreamDefaultReader',
    'TransformStream',
    'TransformStreamDefaultController',
    'WritableStream',
    'WritableStreamDefaultController',
    'WritableStreamDefaultWriter',
    'TextDecoderStream',
    'TextEncoderStream',
];

/** 一帧的时长；没有画面，动画帧只是定时器 */
const FRAME_MS = 16;

/** Buffer 5.x 没有 base64url，补上编码和解码两个方向 */
function addBase64Url() {
    const { toString } = Buffer.prototype;
    const { from, isEncoding } = Buffer;
    const isBase64Url = (encoding: unknown) =>
        typeof encoding === 'string' && encoding.toLowerCase() === 'base64url';
    Buffer.prototype.toString = function (encoding, ...range) {
        if (!isBase64Url(encoding))
            return toString.call(this, encoding, ...range);
        return toString
            .call(this, 'base64', ...range)
            .replace(/\+/g, '-')
            .replace(/\//g, '_')
            .replace(/[=]+$/, '');
    };
    // buffer 的 base64 解码本来就认 - 和 _
    Buffer.from = ((value: unknown, encoding: unknown, ...rest: unknown[]) =>
        (from as (...args: unknown[]) => Buffer).call(
            Buffer,
            value,
            isBase64Url(encoding) ? 'base64' : encoding,
            ...rest,
        )) as typeof Buffer.from;
    Buffer.isEncoding = ((encoding: string) =>
        isBase64Url(encoding) ||
        isEncoding(encoding)) as typeof Buffer.isEncoding;
}

interface GlobalParts {
    port: HostPort;
    timers: TimerApi;
    console: object;
    /** 首次访问才求值：体积大、少有插件用 */
    loadStreams: () => Record<string, unknown>;
}

function installGlobals(target: object, parts: GlobalParts) {
    const { port, timers } = parts;
    const define = (name: string, value: unknown) =>
        Object.defineProperty(target, name, {
            value,
            writable: true,
            configurable: true,
            enumerable: false,
        });

    define('window', target);
    define('self', target);
    for (const [name, value] of Object.entries(timers)) define(name, value);
    define('requestAnimationFrame', (fn: (time: number) => void) =>
        timers.setTimeout(() => fn(port.now()), FRAME_MS),
    );
    define('cancelAnimationFrame', timers.clearTimeout);
    define('requestIdleCallback', (fn: (deadline: object) => void) =>
        timers.setTimeout(
            () => fn({ didTimeout: false, timeRemaining: () => FRAME_MS }),
            0,
        ),
    );
    define('cancelIdleCallback', timers.clearTimeout);
    if (typeof queueMicrotask !== 'function')
        define('queueMicrotask', (fn: () => void) => {
            Promise.resolve().then(fn);
        });

    define('console', parts.console);
    define('process', { env: {} });
    define('navigator', Object.freeze({ product: 'ReactNative' }));
    const origin = port.now();
    define('performance', {
        now: () => port.now() - origin,
        timeOrigin: Date.now(),
    });
    define('crypto', {
        getRandomValues<T extends ArrayBufferView>(view: T): T {
            if (!ArrayBuffer.isView(view))
                throw new TypeError('Expected an ArrayBufferView');
            if (view.byteLength > 65536)
                throw new DOMException(
                    'getRandomValues: more than 65536 bytes',
                    'QuotaExceededError',
                );
            port.fillRandom(
                new Uint8Array(view.buffer, view.byteOffset, view.byteLength),
            );
            return view;
        },
    });

    addBase64Url();
    const classes = {
        ...{ AbortController, AbortSignal, CustomEvent, DOMException },
        ...{ Event, EventTarget, Blob, File, FileReader, FormData },
        ...{ URL, URLSearchParams, Buffer },
    };
    for (const [name, value] of Object.entries(classes)) define(name, value);
    if (typeof structuredClone !== 'function')
        define('structuredClone', cloneFallback);

    // 只求值一次：各个类要互相认得
    let streams: Record<string, unknown> | undefined;
    for (const name of STREAM_NAMES)
        Object.defineProperty(target, name, {
            get: () => {
                streams ??= parts.loadStreams();
                const value = streams[name];
                define(name, value);
                return value;
            },
            set: (value: unknown) => define(name, value),
            configurable: true,
            enumerable: false,
        });
}

export { installGlobals, URL };
