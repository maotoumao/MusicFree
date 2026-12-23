/** 插件运行时桥：把 C++ 模块的 JSON + 二进制换成协议里的消息对象；不持状态、不记日志、不重试 */
import { decode } from '@/pluginRuntime/wire';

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
    /** 运行时已销毁；已在途的消息仍可能到，按 rt 丢弃 */
    onFault(
        rt: number,
        kind: PluginRuntimeFault,
        by: InstanceId,
        detail: string,
    ): void;
}

const createBridge = (native: Spec) => ({
    setListener({ onMessage, onFault }: PluginRuntimeListener) {
        native.setListener(
            (rt, pid, igen, json, binary) => {
                const message = decode(json, binary) as PluginMessage | null;
                if (message) onMessage(rt, { pid, igen }, message);
            },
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

export { pluginRuntime };
export type { PluginMessage, PluginRuntimeFault, PluginRuntimeListener };
