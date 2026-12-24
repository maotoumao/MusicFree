/** 消息在通道上的样子：JSON + 一块二进制。两端共用，前导编码、宿主解码 */
import { LIMITS } from './protocol';

import type { RuntimeMessage } from './protocol';

/** 加载时就取下来：插件改写 JSON 不影响消息收发 */
const { parse, stringify } = JSON;

interface EncodedSlot {
    path: string[];
    type: string;
    offset: number;
    length: number;
}

/** 去掉原型：插件往 Object.prototype 上加 toJSON 也换不掉整条消息 */
const toJson = (message: object) => stringify({ __proto__: null, ...message });

/** 二进制拼成一块随 JSON 一起传，JSON 里记路径、类型和区间 */
function encode(message: RuntimeMessage): [string, ArrayBuffer?] {
    if (message.t === 'request' && message.body instanceof ArrayBuffer)
        return [toJson({ ...message, body: null }), message.body];
    if (message.t !== 'result' || !message.binaries.length)
        return [toJson(message)];
    let length = 0;
    const slots = message.binaries.map(({ path, data }) => {
        const slot = {
            path,
            type: Object.prototype.toString.call(data).slice(8, -1),
            offset: length,
            length: data.byteLength,
        };
        length += data.byteLength;
        return slot;
    });
    const binary = new Uint8Array(length);
    message.binaries.forEach(({ data }, i) =>
        binary.set(
            // 转纯数据时已经各自拷贝过，区间就是整个底层 buffer
            new Uint8Array(ArrayBuffer.isView(data) ? data.buffer : data),
            slots[i]!.offset,
        ),
    );
    return [toJson({ ...message, binaries: slots }), binary.buffer];
}

const hasOwn = (target: unknown, key: string): target is object =>
    typeof target === 'object' &&
    target !== null &&
    Object.prototype.hasOwnProperty.call(target, key);

/** 按路径把二进制放回去；路径不可信，只允许改已有的、值为 null 的自有属性 */
function restoreBinaries(
    value: unknown,
    slots: EncodedSlot[],
    binary: ArrayBuffer,
): unknown {
    const root = { value };
    let end = 0;
    for (const { path, type, offset, length } of slots) {
        // 编码时是紧挨着拼的；不核对的话，重叠的区间能撑出许多份拷贝
        if (offset !== end) throw new TypeError(`bad binary offset: ${offset}`);
        end += length;
        // 其余类型（Float32Array 等）宿主用不到，统一给字节；区间越界时这里抛错
        const bytes = new Uint8Array(binary, offset, length);
        const keys = ['value', ...path];
        const last = keys.pop()!;
        let target: unknown = root;
        for (const key of keys)
            target = hasOwn(target, key) ? Reflect.get(target, key) : undefined;
        if (!hasOwn(target, last) || Reflect.get(target, last) !== null)
            throw new TypeError(`bad binary path: ${path.join('.')}`);
        Object.defineProperty(target, last, {
            value: type === 'ArrayBuffer' ? binary.slice(offset, end) : bytes,
            writable: true,
            enumerable: true,
            configurable: true,
        });
    }
    return root.value;
}

/** 不抛错：返回值不成样子时换成 resultInvalid，连消息都不是时返回 null */
function decode(json: string, binary?: ArrayBuffer): RuntimeMessage | null {
    let message: RuntimeMessage | null;
    try {
        message = parse(json);
    } catch {
        return null;
    }
    if (typeof message !== 'object' || !message) return null;
    if (message.t !== 'result') return message;
    const { cid, value, binaries } = message;
    // 前导只是粗算，插件也能绕过，这里再核一次
    if (
        json.length > LIMITS.resultBytes * 2 ||
        (binary && binary.byteLength > LIMITS.resultBinaryBytes)
    )
        return { t: 'resultInvalid', cid, reason: 'size' };
    if (!binary) return message;
    try {
        const slots = binaries as unknown as EncodedSlot[];
        return {
            ...message,
            value: restoreBinaries(value, slots, binary),
            binaries: [],
        };
    } catch {
        return { t: 'resultInvalid', cid, reason: 'malformed' };
    }
}

export { decode, encode };
