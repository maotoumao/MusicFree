/** 桥接版 fetch / Headers / Request / Response，按 React Native（whatwg-fetch）的行为 */
import { Blob, FormData } from '../globals/blob';
import { AbortController, DOMException } from '../globals/events';
import { URLSearchParams } from '../globals/url';

import { defaultContentType, encodeRequest, resolveCredentials } from './body';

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

/** 标记内容是宿主刚交来的、没有别人拿着：读 arrayBuffer 时不用再拷一份 */
let adopt: <T extends Body>(body: T) => T;

/** Request 与 Response 共用的内容读取；内容只能读一次。与安卓一样没有 body 流 */
class Body {
    #content: unknown;
    #owned = false;
    bodyUsed = false;
    readonly headers: Headers;

    static {
        adopt = body => {
            body.#owned = true;
            return body;
        };
    }

    constructor(content: unknown, headers?: HeadersInit | null) {
        this.#content = content;
        this.headers = new Headers(headers);
        const type = defaultContentType(content);
        if (type && !this.headers.has('content-type'))
            this.headers.set('content-type', type);
    }
    protected peek(): unknown {
        if (this.bodyUsed) throw new TypeError('Already read');
        return this.#content;
    }
    /** 交给另一个对象共用 */
    protected share(): unknown {
        this.#owned = false;
        return this.peek();
    }
    /** 取出内容，之后不能再读 */
    take(): unknown {
        const content = this.peek();
        this.bodyUsed = true;
        return content;
    }
    async blob(): Promise<Blob> {
        const content = this.take();
        if (content instanceof Blob) return content;
        const type = this.headers.get('content-type') ?? '';
        if (content instanceof ArrayBuffer)
            return new Blob([content], { type });
        const { headers, body } = encodeRequest({}, content);
        return new Blob(body === null ? [] : [body], {
            type: headers['content-type'] ?? type,
        });
    }
    async arrayBuffer() {
        const owned = this.#owned && this.peek();
        if (owned instanceof ArrayBuffer) return this.take() as ArrayBuffer;
        return (await this.blob()).arrayBuffer();
    }
    async text(): Promise<string> {
        const content = this.peek();
        if (typeof content === 'string') return this.take() as string;
        if (content instanceof ArrayBuffer)
            return new TextDecoder().decode(this.take() as ArrayBuffer);
        return (await this.blob()).text();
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
    readonly signal: AbortSignal;
    #credentials?: string;

    /** 由另一个 Request 构造会取走它的内容；要都能用就先 clone */
    constructor(input: unknown, init: RequestInit = {}) {
        const base = input instanceof Request ? input : undefined;
        super(
            init.body ??
                (base && base.peek() != null ? base.take() : undefined),
            init.headers ?? base?.headers,
        );
        this.url = base?.url ?? String(input);
        this.method = String(
            init.method ?? base?.method ?? 'GET',
        ).toUpperCase();
        this.#credentials = init.credentials ?? (base && base.#credentials);
        this.signal =
            init.signal ?? base?.signal ?? new AbortController().signal;
        const content = this.peek();
        if (
            (this.method === 'GET' || this.method === 'HEAD') &&
            content !== undefined &&
            content !== null
        )
            throw new TypeError('Body not allowed for GET or HEAD requests');
    }
    get credentials(): string {
        return this.#credentials ?? 'same-origin';
    }
    clone() {
        return new Request(this, { body: this.share() });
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
    readonly url: string;

    constructor(content?: unknown, init: ResponseInit = {}) {
        super(content, init.headers);
        this.status = init.status ?? 200;
        this.ok = this.status >= 200 && this.status < 300;
        this.statusText = init.statusText ?? '';
        this.url = init.url ?? '';
    }
    clone() {
        return new Response(this.share(), this);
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

/** 只有这两个值明确说了要不要带 Cookie，其余看有没有手写 */
const CREDENTIALS: Record<string, boolean> = { include: true, omit: false };

const createAbortError = () => new DOMException('Aborted', 'AbortError');

/** 多条 set-cookie 连成一串 */
const joinHeaders = (raw: Record<string, string | string[]>) =>
    Object.entries(raw).map(([name, value]): [string, unknown] => [
        name,
        Array.isArray(value) ? value.join(', ') : value,
    ]);

const createFetch =
    (send: SendRequest) =>
    (input: unknown, init?: RequestInit): Promise<Response> =>
        new Promise((resolve, reject) => {
            const request = new Request(input, init);
            const { signal, credentials } = request;
            if (signal.aborted) {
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
                fn();
                signal.removeEventListener('abort', onAbort);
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
                        CREDENTIALS[credentials],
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
                                adopt(
                                    new Response(data, {
                                        status,
                                        statusText,
                                        headers: joinHeaders(raw),
                                        url: finalUrl,
                                    }),
                                ),
                            ),
                        ),
                    onError: () =>
                        settle(() =>
                            reject(new TypeError('Network request failed')),
                        ),
                },
            );
            signal.addEventListener('abort', onAbort);
        });

export { createFetch, Headers, Request, Response };
