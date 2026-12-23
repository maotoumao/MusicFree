/** 桥接版 fetch / Headers / Request / Response，按 React Native（whatwg-fetch）的行为 */
import { Blob, FormData } from '../globals/blob';
import { DOMException } from '../globals/events';
import { URLSearchParams } from '../globals/url';

import { encodeRequest, resolveCredentials } from './body';

import type { SendRequest } from './client';
import type { AbortSignal } from '../globals/events';
import type { StringMap } from '../protocol';

type HeadersInit =
    | Headers
    | Iterable<[string, unknown]>
    | Record<string, unknown>;

class Headers {
    #values = new Map<string, string>();

    constructor(init?: HeadersInit | null) {
        if (!init) return;
        const entries =
            Symbol.iterator in init
                ? (init as Iterable<[string, unknown]>)
                : Object.entries(init);
        for (const [name, value] of entries) this.append(name, value);
    }
    append(name: string, value: unknown) {
        const old = this.get(name);
        this.set(name, old === null ? value : `${old}, ${value}`);
    }
    set(name: string, value: unknown) {
        this.#values.set(String(name).toLowerCase(), String(value));
    }
    get(name: string): string | null {
        return this.#values.get(String(name).toLowerCase()) ?? null;
    }
    has(name: string): boolean {
        return this.get(name) !== null;
    }
    delete(name: string) {
        this.#values.delete(String(name).toLowerCase());
    }
    forEach(
        fn: (value: string, name: string, headers: Headers) => void,
        thisArg?: unknown,
    ) {
        for (const [name, value] of this) fn.call(thisArg, value, name, this);
    }
    entries() {
        return this.#values.entries();
    }
    keys() {
        return this.#values.keys();
    }
    values() {
        return this.#values.values();
    }
    [Symbol.iterator]() {
        return this.entries();
    }
}

/** Request 与 Response 共用的内容读取；内容只能读一次 */
class Body {
    #content: unknown;
    bodyUsed = false;

    constructor(content: unknown) {
        this.#content = content;
    }
    protected peek(): unknown {
        if (this.bodyUsed) throw new TypeError('Already read');
        return this.#content;
    }
    async blob(): Promise<Blob> {
        const content = this.peek();
        this.bodyUsed = true;
        if (content instanceof Blob) return content;
        const { headers, body } = encodeRequest({}, content);
        return new Blob(body === null ? [] : [body], {
            type: headers['content-type'],
        });
    }
    async arrayBuffer() {
        return (await this.blob()).arrayBuffer();
    }
    async text() {
        const content = this.peek();
        if (typeof content !== 'string') return (await this.blob()).text();
        this.bodyUsed = true;
        return content;
    }
    async json() {
        return JSON.parse(await this.text());
    }
    async formData() {
        const form = new FormData();
        for (const [name, value] of new URLSearchParams(await this.text()))
            form.append(name, value);
        return form;
    }
}

interface RequestInit {
    method?: string;
    headers?: HeadersInit;
    body?: unknown;
    credentials?: string;
    signal?: AbortSignal | null;
}

class Request extends Body {
    readonly url: string;
    readonly method: string;
    readonly headers: Headers;
    /** 没指定时为 undefined：是否带 Cookie 要看有没有手写 */
    readonly credentials?: string;
    readonly signal?: AbortSignal | null;

    constructor(input: unknown, init: RequestInit = {}) {
        const base = input instanceof Request ? input : undefined;
        super(init.body ?? base?.peek());
        this.url = base?.url ?? String(input);
        this.method = String(
            init.method ?? base?.method ?? 'GET',
        ).toUpperCase();
        this.headers = new Headers(init.headers ?? base?.headers);
        this.credentials = init.credentials ?? base?.credentials;
        this.signal = init.signal ?? base?.signal;
        const content = this.peek();
        if (
            (this.method === 'GET' || this.method === 'HEAD') &&
            content !== undefined &&
            content !== null
        )
            throw new TypeError('Body not allowed for GET or HEAD requests');
    }
    /** 取出要发送的内容 */
    take(): unknown {
        const content = this.peek();
        this.bodyUsed = true;
        return content;
    }
    clone() {
        return new Request(this);
    }
}

interface ResponseInit {
    status?: number;
    statusText?: string;
    headers?: HeadersInit;
    url?: string;
}

class Response extends Body {
    readonly type = 'default';
    readonly redirected = false;
    readonly status: number;
    readonly ok: boolean;
    readonly statusText: string;
    readonly headers: Headers;
    readonly url: string;
    #stream?: ReadableStream<Uint8Array>;

    constructor(content?: unknown, init: ResponseInit = {}) {
        super(content);
        this.status = init.status ?? 200;
        this.ok = this.status >= 200 && this.status < 300;
        this.statusText = init.statusText ?? '';
        this.headers = new Headers(init.headers);
        this.url = init.url ?? '';
    }
    get body(): ReadableStream<Uint8Array> | null {
        const content = this.peek();
        if (content === undefined || content === null) return null;
        const { body } = encodeRequest({}, content);
        return (this.#stream ??= new Blob([body!]).stream());
    }
    clone() {
        return new Response(this.peek(), this);
    }
    static error() {
        return new Response(null, { status: 0 });
    }
    static redirect(url: string, status = 302) {
        return new Response(null, { status, headers: { location: url } });
    }
    static json(data: unknown, init: ResponseInit = {}) {
        const headers = new Headers(init.headers);
        if (!headers.has('content-type'))
            headers.set('content-type', 'application/json');
        return new Response(JSON.stringify(data), { ...init, headers });
    }
}

const createAbortError = () => new DOMException('Aborted', 'AbortError');

const createFetch =
    (send: SendRequest) =>
    (input: unknown, init?: RequestInit): Promise<Response> =>
        new Promise((resolve, reject) => {
            const request = new Request(input, init);
            const { signal, credentials } = request;
            if (signal?.aborted) {
                reject(createAbortError());
                return;
            }
            const own: StringMap = Object.fromEntries(request.headers);
            const { headers, body } = encodeRequest(own, request.take());
            const onAbort = () => {
                abort();
                reject(createAbortError());
            };
            const settle = (fn: () => void) => {
                signal?.removeEventListener('abort', onAbort);
                fn();
            };
            const abort = send(
                {
                    kind: 'fetch',
                    method: request.method,
                    url: request.url,
                    headers,
                    body,
                    timeout: 0,
                    withCredentials: resolveCredentials(
                        credentials === undefined
                            ? undefined
                            : credentials !== 'omit',
                        own,
                    ),
                    responseType: 'binary',
                },
                {
                    onResponse: ({
                        status,
                        statusText,
                        headers: raw,
                        body: data,
                        finalUrl,
                    }) =>
                        settle(() =>
                            resolve(
                                new Response(data, {
                                    status,
                                    statusText,
                                    // 多条 set-cookie 连成一串
                                    headers: Object.entries(raw).map(
                                        ([name, value]): [string, unknown] => [
                                            name,
                                            Array.isArray(value)
                                                ? value.join(', ')
                                                : value,
                                        ],
                                    ),
                                    url: finalUrl,
                                }),
                            ),
                        ),
                    onError: () =>
                        settle(() =>
                            reject(new TypeError('Network request failed')),
                        ),
                },
            );
            signal?.addEventListener('abort', onAbort);
        });

export { createFetch, Headers, Request, Response };
