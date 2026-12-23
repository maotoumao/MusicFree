/** 插件运行时桥：把 C++ 模块的 JSON + 二进制换成协议里的消息对象；不持状态、不记日志、不重试 */
import { LIMITS } from '@/pluginRuntime/protocol';

import nativePluginRuntime, {
    type PluginRuntimeFault,
    type PluginRuntimeLimits,
    type Spec,
} from './specs/pluginRuntime';

import type {
    HostMessage,
    InstanceId,
    RuntimeMessage,
} from '@/pluginRuntime/protocol';

/** 网络消息由原生执行器直接处理，到不了这里 */
type PluginMessage = Exclude<
    RuntimeMessage,
    { t: 'request' | 'abort' | 'responseAck' }
>;

interface PluginRuntimeListener {
    /** 消息内容来自插件一侧，字段都要当不可信的用 */
    onMessage(rt: number, from: InstanceId, message: PluginMessage): void;
    /** 运行时已销毁，不会再有消息 */
    onFault(
        rt: number,
        kind: PluginRuntimeFault,
        by: InstanceId,
        detail: string,
    ): void;
}

interface EncodedSlot {
    path: string[];
    type: string;
    offset: number;
    length: number;
}

const VIEWS: Record<
    string,
    (buffer: ArrayBuffer, offset: number, length: number) => unknown
> = {
    ArrayBuffer: (b, offset, length) => b.slice(offset, offset + length),
    Uint8Array: (b, offset, length) => new Uint8Array(b, offset, length),
};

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
    for (const { path, type, offset, length } of slots) {
        const keys = ['value', ...path];
        const last = keys.pop()!;
        let target: unknown = root;
        for (const key of keys)
            target = hasOwn(target, key) ? Reflect.get(target, key) : undefined;
        if (!hasOwn(target, last) || Reflect.get(target, last) !== null)
            throw new TypeError(`bad binary path: ${path.join('.')}`);
        // 其余类型（Float32Array 等）宿主用不到，统一给字节
        const create = VIEWS[type] ?? VIEWS.Uint8Array!;
        Object.defineProperty(target, last, {
            value: create(binary, offset, length),
            writable: true,
            enumerable: true,
            configurable: true,
        });
    }
    return root.value;
}

/** 消息不成样子时抛错，由调用方决定怎么处理 */
function decodeMessage(json: string, binary?: ArrayBuffer): PluginMessage {
    const message = JSON.parse(json) as PluginMessage;
    if (message.t !== 'result') return message;
    // 前导只是粗算，插件也能绕过，这里再核一次
    if (json.length + (binary?.byteLength ?? 0) > LIMITS.resultBytes * 2)
        return { t: 'resultInvalid', cid: message.cid, reason: 'size' };
    if (!binary) return message;
    const slots = message.binaries as unknown as EncodedSlot[];
    return {
        ...message,
        value: restoreBinaries(message.value, slots, binary),
        binaries: [],
    };
}

const createBridge = (native: Spec) => ({
    setListener({ onMessage, onFault }: PluginRuntimeListener) {
        native.setListener(
            (rt, pid, igen, json, binary) =>
                onMessage(rt, { pid, igen }, decodeMessage(json, binary)),
            (rt, kind, pid, igen, detail) =>
                onFault(rt, kind, { pid, igen }, detail),
        );
    },
    open: (rt: number, limits: PluginRuntimeLimits = {}) =>
        native.open(rt, limits),
    post(rt: number, message: HostMessage) {
        const { pid, igen } = 'pid' in message ? message : { pid: 0, igen: 0 };
        native.post(
            rt,
            pid,
            igen,
            JSON.stringify(message),
            message.t === 'load',
        );
    },
    close: (rt: number) => native.close(rt),
    grantNetwork: (rt: number, { pid, igen }: InstanceId, pluginId: string) =>
        native.grantNetwork(rt, pid, igen, pluginId),
    revokeNetwork: (rt: number, { pid, igen }: InstanceId) =>
        native.revokeNetwork(rt, pid, igen),
    clearCookies: (pluginId: string) => native.clearCookies(pluginId),
    heapBytes: () => native.heapBytes(),
});

/** 平台没有实现时为 null */
const pluginRuntime = nativePluginRuntime
    ? createBridge(nativePluginRuntime)
    : null;

export { decodeMessage, pluginRuntime };
export type { PluginMessage, PluginRuntimeFault, PluginRuntimeListener };
