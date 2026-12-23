/** 请求体与 Cookie 策略：axios / fetch / XHR 共用 */
import { Blob, bytesOf, FormData } from '../globals/blob';
import { URLSearchParams } from '../globals/url';

import type { RequestSpec, StringMap } from '../protocol';

/** 拷贝一份：桌面端发送时会转移底层 buffer，不能动插件手里的 */
const copyBytes = (bytes: Uint8Array) => bytes.slice().buffer as ArrayBuffer;

/** 与浏览器一致：引号和换行转义，文件名保留原文 */
const escapeName = (name: string) =>
    name.replace(/\r\n|\r|\n/g, '%0D%0A').replace(/"/g, '%22');

function encodeForm(form: FormData) {
    const boundary = `----MusicFreeBoundary${Math.random()
        .toString(16)
        .slice(2)}${Date.now().toString(16)}`;
    const parts: (string | Blob)[] = [];
    for (const [name, value] of form) {
        const head = `--${boundary}\r\nContent-Disposition: form-data; name="${escapeName(
            name,
        )}"`;
        if (typeof value === 'string')
            parts.push(`${head}\r\n\r\n${value}\r\n`);
        else
            parts.push(
                `${head}; filename="${escapeName(
                    value.name,
                )}"\r\nContent-Type: ${
                    value.type || 'application/octet-stream'
                }\r\n\r\n`,
                value,
                '\r\n',
            );
    }
    parts.push(`--${boundary}--\r\n`);
    return {
        body: copyBytes(bytesOf(new Blob(parts))),
        contentType: `multipart/form-data; boundary=${boundary}`,
    };
}

function encodeBody(data: unknown): RequestSpec['body'] {
    if (data === undefined || data === null) return null;
    if (data instanceof Blob) return copyBytes(bytesOf(data));
    if (data instanceof ArrayBuffer) return data.slice(0);
    if (ArrayBuffer.isView(data))
        return copyBytes(
            new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
        );
    return String(data);
}

/** 调用方没写 Content-Type 时用；表单的带分隔符，编码时才知道 */
function defaultContentType(data: unknown): string | undefined {
    if (data === undefined || data === null || data instanceof FormData)
        return undefined;
    if (data instanceof Blob) return data.type || undefined;
    if (data instanceof ArrayBuffer || ArrayBuffer.isView(data))
        return undefined;
    return data instanceof URLSearchParams
        ? 'application/x-www-form-urlencoded;charset=UTF-8'
        : 'text/plain;charset=UTF-8';
}

const findHeader = (headers: StringMap, name: string) =>
    Object.keys(headers).find(key => key.toLowerCase() === name);

/** 填上缺省的 Content-Type，返回可直接发送的头和体 */
function encodeRequest(
    headers: StringMap,
    data: unknown,
): Pick<RequestSpec, 'headers' | 'body'> {
    const own = findHeader(headers, 'content-type');
    if (data instanceof FormData) {
        // 一律用这里的：分隔符只有这里知道，axios 还会先填一个不对的缺省值
        const { body, contentType } = encodeForm(data);
        return {
            body,
            headers: { ...headers, [own ?? 'content-type']: contentType },
        };
    }
    const contentType = own === undefined && defaultContentType(data);
    return {
        body: encodeBody(data),
        headers: contentType
            ? { ...headers, 'content-type': contentType }
            : headers,
    };
}

/** 手写了 Cookie 又没指定要不要带 jar 时，本次不用 jar，保证手写的原样发出 */
const resolveCredentials = (
    explicit: boolean | undefined,
    headers: StringMap,
): boolean => explicit ?? findHeader(headers, 'cookie') === undefined;

export { defaultContentType, encodeRequest, resolveCredentials };
