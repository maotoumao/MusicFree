/** 手机入口：C++ 在新建的 Hermes 运行时里先装 __mfNative，再执行这份字节码，取走 __mfPreludeExport */
import { trimGlobals } from './globals/trim';
import { RUNTIME_ID } from './protocol';
import { createRuntime } from './runtime';
import { encode } from './wire';

import type { HostMessage, HostPort, RuntimeMessage } from './protocol';

interface NativeHost {
    /** pid / igen 是独立参数，插件改写消息体也冒充不了别的实例 */
    send(pid: number, igen: number, json: string, binary?: ArrayBuffer): void;
    /** 网络消息直接交给原生执行器，不经 App 主运行时 */
    sendNetwork(
        pid: number,
        igen: number,
        json: string,
        body?: ArrayBuffer,
    ): void;
    setTimer(timerId: number, ms: number, pid: number, igen: number): void;
    clearTimer(timerId: number): void;
    fillRandom(buffer: ArrayBufferLike, offset: number, length: number): void;
    nowMs(): number;
}

const scope = globalThis as unknown as {
    __mfNative: NativeHost;
    __mfPreludeExport: object;
};
const native = scope.__mfNative;
/** 插件改写 JSON 不影响接收宿主消息 */
const { parse } = JSON;
trimGlobals(globalThis);

const NETWORK = new Set<RuntimeMessage['t']>([
    'request',
    'abort',
    'responseAck',
]);

const port: HostPort = {
    reportsSlice: false,
    post: ({ pid, igen }, message) =>
        NETWORK.has(message.t)
            ? native.sendNetwork(pid, igen, ...encode(message))
            : native.send(pid, igen, ...encode(message)),
    setTimer: (id, ms, { pid, igen }) => native.setTimer(id, ms, pid, igen),
    clearTimer: id => native.clearTimer(id),
    fillRandom: bytes =>
        native.fillRandom(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    now: () => native.nowMs(),
};

// esbuild 的 CommonJS 包装是惰性的：没 require 到的库不求值
const runtime = createRuntime(port, {
    shared: {
        cheerio: () => require('cheerio'),
        'crypto-js': () => require('crypto-js'),
        dayjs: () => require('dayjs'),
        'big-integer': () => require('big-integer'),
        qs: () => require('qs'),
        he: () => require('he'),
    },
    axios: Xhr => require('mf:axios-factory')(Xhr),
    webdav: fetch => require('mf:webdav-factory')(fetch),
    streams: () => require('./globals/textStreams').allStreams,
});

scope.__mfPreludeExport = {
    /** 响应体单独传：长文本不必再经一次 JSON 转义和解析 */
    onMessage: (json: string, body?: string | ArrayBuffer) => {
        const message = parse(json) as HostMessage;
        if (message.t === 'response') message.body = body ?? '';
        runtime.onMessage(message);
    },
    onTimer: runtime.onTimer,
};
port.post(RUNTIME_ID, { t: 'ready' });
