/** 桥接版 XMLHttpRequest：按 React Native 的行为，只有异步；axios 也走它 */
import { Blob } from '../globals/blob';
import { DOMException, Event, EventTarget } from '../globals/events';

import { encodeRequest, resolveCredentials } from './body';

import type { FailureMessage, ResponseMessage, SendRequest } from './client';
import type { RequestSpec, StringMap } from '../protocol';

type XhrResponseType = '' | 'text' | 'json' | 'arraybuffer' | 'blob';

/** axios 通过 XHR 接口传不过来的请求参数 */
type XhrOverrides = Partial<
    Pick<RequestSpec, 'kind' | 'maxRedirects' | 'maxContentLength' | 'family'>
>;

const joinValues = (value: string | string[]) =>
    Array.isArray(value) ? value.join(', ') : value;

function parseJson(text: string): unknown {
    try {
        return JSON.parse(text);
    } catch {
        return null;
    }
}

const invalidState = (message: string) =>
    new DOMException(message, 'InvalidStateError');

/** 只在收发完成时给一次进度：中途的进度没有插件用，不值得为它增加消息 */
function createProgress(body: unknown, declared?: string | null): Event {
    const size =
        typeof body === 'string'
            ? body.length
            : (body as ArrayBuffer).byteLength;
    const total = Number(declared) || size;
    return Object.assign(new Event('progress'), {
        lengthComputable: true,
        loaded: total,
        total,
    });
}

interface XhrKit {
    XMLHttpRequest: XhrClass;
    /** 带上附加参数造一个；参数不走构造函数，插件传什么都不影响请求 */
    createXhr(overrides: XhrOverrides): InstanceType<XhrClass>;
}

function createXhrKit(send: SendRequest): XhrKit {
    const XMLHttpRequest = createXMLHttpRequest(send, () => overrides);
    let overrides: XhrOverrides = {};
    return {
        XMLHttpRequest,
        createXhr(own) {
            overrides = own;
            try {
                return new XMLHttpRequest();
            } finally {
                overrides = {};
            }
        },
    };
}

function createXMLHttpRequest(
    send: SendRequest,
    takeOverrides: () => XhrOverrides,
) {
    return class XMLHttpRequest extends EventTarget {
        static readonly UNSENT = 0;
        static readonly OPENED = 1;
        static readonly HEADERS_RECEIVED = 2;
        static readonly LOADING = 3;
        static readonly DONE = 4;
        readonly UNSENT = 0;
        readonly OPENED = 1;
        readonly HEADERS_RECEIVED = 2;
        readonly LOADING = 3;
        readonly DONE = 4;

        // axios 靠 'onloadend' in request 判断有没有这个事件，要先占位
        onreadystatechange: unknown = null;
        onloadstart: unknown = null;
        onprogress: unknown = null;
        onload: unknown = null;
        onerror: unknown = null;
        onabort: unknown = null;
        ontimeout: unknown = null;
        onloadend: unknown = null;

        readonly upload = new EventTarget();
        readyState = 0;
        timeout = 0;
        responseType: XhrResponseType = '';
        /** 失败原因，axios 桥接据此补错误码 */
        failure?: FailureMessage;

        #overrides = takeOverrides();
        #method = 'GET';
        #url = '';
        #headers: StringMap = {};
        #credentials: boolean | undefined;
        #response?: ResponseMessage;
        /** json / blob 只转一次，反复读得到同一个 */
        #converted?: unknown;
        /** 有值表示请求进行中；每次 send 都是新的，用来认出「已被取消或重开」 */
        #cancel?: () => void;

        get withCredentials(): boolean {
            return this.#credentials ?? true;
        }
        set withCredentials(value: boolean) {
            this.#credentials = !!value;
        }
        get status(): number {
            return this.#response?.status ?? 0;
        }
        get statusText(): string {
            return this.#response?.statusText ?? '';
        }
        get responseURL(): string {
            return this.#response?.finalUrl ?? '';
        }
        /** Node 版 axios 的取法：res.request.res.responseUrl */
        get res(): { responseUrl: string } {
            return { responseUrl: this.responseURL };
        }
        get responseText(): string {
            const body = this.#response?.body;
            return typeof body === 'string' ? body : '';
        }
        get response(): unknown {
            const body = this.#response?.body;
            switch (this.responseType) {
                case '':
                case 'text':
                    return this.responseText;
                case 'json':
                    return (this.#converted ??= parseJson(this.responseText));
                case 'blob':
                    if (body === undefined) return null;
                    return (this.#converted ??= new Blob([body], {
                        type: this.getResponseHeader('content-type') ?? '',
                    }));
                default:
                    return body ?? null;
            }
        }

        open(method: string, url: string, async = true) {
            if (!async)
                throw new Error('Synchronous http requests are not supported');
            this.abort();
            this.#method = String(method).toUpperCase();
            this.#url = String(url);
            this.#headers = {};
            this.#response = undefined;
            this.#converted = undefined;
            this.failure = undefined;
            this.#setReadyState(1);
        }
        setRequestHeader(name: string, value: unknown) {
            if (this.readyState !== 1)
                throw invalidState('Request has not been opened');
            const key = String(name).toLowerCase();
            const old = this.#headers[key];
            this.#headers[key] =
                old === undefined ? String(value) : `${old}, ${String(value)}`;
        }
        getResponseHeader(name: string): string | null {
            const value = this.#response?.headers[String(name).toLowerCase()];
            return value === undefined ? null : joinValues(value);
        }
        /** set-cookie 每条一行，其余同名的由宿主合并好 */
        getAllResponseHeaders(): string | null {
            if (!this.#response) return null;
            return Object.entries(this.#response.headers)
                .flatMap(([name, value]) =>
                    (Array.isArray(value) ? value : [value]).map(
                        item => `${name}: ${item}\r\n`,
                    ),
                )
                .join('');
        }
        overrideMimeType() {}

        send(data?: unknown) {
            if (this.readyState !== 1)
                throw invalidState('Request has not been opened');
            if (this.#cancel)
                throw invalidState('Request has already been sent');
            const { headers, body } = encodeRequest(this.#headers, data);
            const binary =
                this.responseType === 'arraybuffer' ||
                this.responseType === 'blob';
            const timeout = Number(this.timeout);
            const cancel = send(
                {
                    kind: 'xhr',
                    method: this.#method,
                    url: this.#url,
                    headers,
                    body,
                    timeout: timeout > 0 && timeout < Infinity ? timeout : 0,
                    withCredentials: resolveCredentials(
                        this.#credentials,
                        this.#headers,
                    ),
                    responseType: binary ? 'binary' : 'text',
                    ...this.#overrides,
                },
                {
                    onResponse: response => {
                        this.#response = response;
                        // 监听器里可能取消或重开，每一步之后都要确认还是这次请求
                        const live = () => this.#cancel === cancel;
                        if (body !== null)
                            this.upload.dispatchEvent(createProgress(body));
                        if (live()) this.#setReadyState(2);
                        if (live()) this.#setReadyState(3);
                        if (live())
                            this.dispatchEvent(
                                createProgress(
                                    response.body,
                                    this.getResponseHeader('content-length'),
                                ),
                            );
                        if (live()) this.#finish('load');
                    },
                    onError: failure => {
                        this.failure = failure;
                        this.#finish('error', failure.message);
                    },
                },
            );
            this.#cancel = cancel;
        }
        abort() {
            if (!this.#cancel) return;
            this.#cancel();
            this.#response = undefined;
            this.#finish('abort');
            if (!this.#cancel && this.readyState === 4) this.readyState = 0;
        }

        #setReadyState(state: number) {
            this.readyState = state;
            this.dispatchEvent(new Event('readystatechange'));
        }
        #finish(type: 'load' | 'error' | 'abort', message?: string) {
            this.#cancel = undefined;
            this.#setReadyState(4);
            // 监听器里直接重开了下一次请求
            if (this.readyState !== 4) return;
            const event = new Event(type);
            // axios 会把 event.message 当作错误信息
            if (message !== undefined) Object.assign(event, { message });
            this.dispatchEvent(event);
            this.dispatchEvent(new Event('loadend'));
        }
    };
}

type XhrClass = ReturnType<typeof createXMLHttpRequest>;

export { createXhrKit };
export type { XhrClass, XhrKit };
