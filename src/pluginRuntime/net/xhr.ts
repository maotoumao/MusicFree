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

const invalidState = (message: string) =>
    new DOMException(message, 'InvalidStateError');

function createXMLHttpRequest(send: SendRequest) {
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

        #overrides: XhrOverrides;
        #method = 'GET';
        #url = '';
        #headers: StringMap = {};
        #credentials: boolean | undefined;
        #response?: ResponseMessage;
        #abort?: () => void;

        constructor(overrides: XhrOverrides = {}) {
            super();
            this.#overrides = overrides;
        }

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
                    try {
                        return JSON.parse(this.responseText);
                    } catch {
                        return null;
                    }
                case 'blob':
                    return body === undefined
                        ? null
                        : new Blob([body], {
                              type:
                                  this.getResponseHeader('content-type') ?? '',
                          });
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
            this.failure = undefined;
            this.#setReadyState(1);
        }
        setRequestHeader(name: string, value: unknown) {
            if (this.readyState !== 1)
                throw invalidState('Request has not been opened');
            this.#headers[String(name).toLowerCase()] = String(value);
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
            if (this.#abort)
                throw invalidState('Request has already been sent');
            const { headers, body } = encodeRequest(this.#headers, data);
            const binary =
                this.responseType === 'arraybuffer' ||
                this.responseType === 'blob';
            this.#abort = send(
                {
                    kind: 'xhr',
                    method: this.#method,
                    url: this.#url,
                    headers,
                    body,
                    timeout: Number(this.timeout) || 0,
                    withCredentials: resolveCredentials(
                        this.#credentials,
                        this.#headers,
                    ),
                    responseType: binary ? 'binary' : 'text',
                    ...this.#overrides,
                },
                {
                    onResponse: response => {
                        this.#abort = undefined;
                        this.#response = response;
                        this.#setReadyState(2);
                        this.#setReadyState(3);
                        this.#setReadyState(4);
                        this.#finish('load');
                    },
                    onError: failure => {
                        this.#abort = undefined;
                        this.failure = failure;
                        this.#setReadyState(4);
                        this.#finish('error', failure.message);
                    },
                },
            );
        }
        abort() {
            if (!this.#abort) return;
            this.#abort();
            this.#abort = undefined;
            this.#setReadyState(4);
            this.#finish('abort');
            this.readyState = 0;
        }

        #setReadyState(state: number) {
            this.readyState = state;
            this.dispatchEvent(new Event('readystatechange'));
        }
        #finish(type: 'load' | 'error' | 'abort', message?: string) {
            const event = new Event(type);
            // axios 会把 event.message 当作错误信息
            if (message !== undefined) Object.assign(event, { message });
            this.dispatchEvent(event);
            this.dispatchEvent(new Event('loadend'));
        }
    };
}

type XhrClass = ReturnType<typeof createXMLHttpRequest>;

export { createXMLHttpRequest };
export type { XhrClass };
