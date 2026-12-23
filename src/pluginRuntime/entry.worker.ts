/** 桌面入口：Dedicated Worker；大库拆成单独脚本，首次 require 时才加载 */
import { createHermesLikeEncoding } from './globals/encoding';
import { trimGlobals } from './globals/trim';
import { RUNTIME_ID } from './protocol';
import { createRuntime } from './runtime';

import type { Net } from './net';
import type { HostMessage, HostPort, RuntimeMessage } from './protocol';
import type { AxiosStatic } from 'axios';

interface WorkerScope {
    postMessage(data: unknown, transfer: ArrayBufferLike[]): void;
    importScripts(url: string): void;
    onmessage: ((event: { data: HostMessage }) => void) | null;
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
const timerHandles = new Map<number, number>();

/** 二进制转移过去，不再拷贝；转纯数据、编码请求体时都已各自拷贝过 */
function transferables(message: RuntimeMessage): ArrayBufferLike[] {
    if (message.t === 'result')
        return message.binaries.map(({ data }) =>
            ArrayBuffer.isView(data) ? data.buffer : data,
        );
    return message.t === 'request' && message.body instanceof ArrayBuffer
        ? [message.body]
        : [];
}

const port: HostPort = {
    reportsSlice: true,
    post: ({ pid, igen }, message) =>
        post({ pid, igen, message }, transferables(message)),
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
scope.onmessage = ({ data }) => runtime.onMessage(data);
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
