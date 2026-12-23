/** 桌面入口：Dedicated Worker；大库拆成单独脚本，首次 require 时才加载 */
import {
    createHermesLikeEncoding,
    createTextDecoding,
} from './globals/encoding';
import { trimGlobals } from './globals/trim';
import { RUNTIME_ID } from './protocol';
import { createRuntime } from './runtime';
import { encode } from './wire';

import type { Net } from './net';
import type { HostMessage, HostPort } from './protocol';
import type { AxiosStatic } from 'axios';

interface IncomingData {
    json: string;
    /** 响应体；charset 有值（可以是空串）时按文本解码，在这条线程上做，不占宿主 */
    body?: ArrayBuffer;
    charset?: string;
}

interface WorkerScope {
    postMessage(data: unknown, transfer: ArrayBufferLike[]): void;
    importScripts(url: string): void;
    onmessage: ((event: { data: IncomingData }) => void) | null;
    setTimeout(fn: () => void, ms: number): number;
    clearTimeout(id: number): void;
    crypto: { getRandomValues(bytes: Uint8Array): void };
    performance: { now(): number };
    /** 库脚本把导出放在这里，取走后删掉 */
    __mfLib?: unknown;
}

const scope = globalThis as unknown as WorkerScope;
// 裁剪之前先把前导自己要用的能力取出来
const post = scope.postMessage.bind(scope);
const importScript = scope.importScripts.bind(scope);
const startTimer = scope.setTimeout.bind(scope);
const stopTimer = scope.clearTimeout.bind(scope);
const { crypto, performance } = scope;
/** 插件改写 JSON 不影响接收宿主消息 */
const { parse } = JSON;
const timerHandles = new Map<number, number>();

const port: HostPort = {
    reportsSlice: true,
    post: ({ pid, igen }, message) => {
        const [json, binary] = encode(message);
        // 二进制都是各自拷贝过的，转移过去即可
        post({ pid, igen, json, binary }, binary ? [binary] : []);
    },
    setTimer: (id, ms) => {
        const handle = startTimer(() => {
            timerHandles.delete(id);
            runtime.onTimer(id);
        }, ms);
        timerHandles.set(id, handle);
    },
    clearTimer: id => {
        stopTimer(timerHandles.get(id)!);
        timerHandles.delete(id);
    },
    fillRandom: bytes => crypto.getRandomValues(bytes),
    now: () => performance.now(),
};

function loadLib<T>(name: string): T {
    importScript(`lib-${name}.js`);
    const lib = scope.__mfLib as T;
    delete scope.__mfLib;
    return lib;
}

// onmessage 是 WorkerGlobalScope 上的存取器，裁剪会去掉它：先挂好监听
scope.onmessage = ({ data: { json, body, charset } }) => {
    const message = parse(json) as HostMessage;
    if (message.t === 'response')
        message.body =
            charset === undefined ? body! : decodeText(body!, charset);
    runtime.onMessage(message);
};
const decodeText = createTextDecoding(TextDecoder);
const encoding = createHermesLikeEncoding(TextDecoder);
trimGlobals(globalThis);
for (const [name, value] of Object.entries(encoding))
    Object.defineProperty(globalThis, name, {
        value,
        writable: true,
        configurable: true,
    });

let createWebdav: ((fetch: Net['fetch']) => unknown) | undefined;
const runtime = createRuntime(port, {
    shared: Object.fromEntries(
        ['cheerio', 'crypto-js', 'dayjs', 'big-integer', 'qs', 'he'].map(
            name => [name, () => loadLib(name)],
        ),
    ),
    axios: Xhr => loadLib<(Xhr: unknown) => AxiosStatic>('axios')(Xhr),
    webdav: fetch => (createWebdav ??= loadLib('webdav'))!(fetch),
    streams: () => loadLib('streams'),
});
port.post(RUNTIME_ID, { t: 'ready' });
