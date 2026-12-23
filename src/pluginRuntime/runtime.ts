/** 插件运行时：处理宿主消息，管理本坑位里的插件实例 */
import { createConsole } from './console';
import { installGlobals, URL } from './globals';
import { createNet } from './net';
import { PlainError, toPlain } from './plain';
import { createPluginAxios } from './pluginAxios';
import { loadPlugin } from './pluginInstance';
import { LIMITS, RUNTIME_ID } from './protocol';
import { createRequire, createSharedLibs } from './requireTable';
import { createStorage } from './storage';
import { createTimers } from './timers';

import type { HostInfo } from './env';
import type { InstanceNet } from './net';
import type { PluginInstance } from './pluginInstance';
import type {
    HostMessage,
    HostPort,
    InstanceId,
    RuntimeMessage,
    WireError,
} from './protocol';
import type { SharedLibs } from './requireTable';
import type { AxiosStatic } from 'axios';

/** 各端提供的库加载方式：手机打在同一份字节码里，桌面首次用到时 importScripts */
interface RuntimeLibs {
    shared: SharedLibs;
    axios: () => AxiosStatic;
    /** 每个插件求值一次：库在求值时就绑定了 fetch */
    webdav: (net: InstanceNet) => unknown;
    streams: () => Record<string, unknown>;
}

interface PluginRuntime {
    onMessage(message: HostMessage): void;
    onTimer(timerId: number): void;
}

type LoadMessage = Extract<HostMessage, { t: 'load' }>;
type CallMessage = Extract<HostMessage, { t: 'call' }>;

const same = (a: InstanceId, b: InstanceId) =>
    a.pid === b.pid && a.igen === b.igen;

/** 插件给的错误文本可能非常长 */
const clip = (value: unknown) => String(value).slice(0, LIMITS.logChars);

/** 插件可能抛任何东西，读它的字段也可能再抛 */
function describeError(e: unknown): WireError {
    try {
        if (e && typeof e === 'object') {
            const { name, message, code, stack } = e as Partial<WireError>;
            return {
                name: clip(name || 'Error'),
                message: clip(message ?? ''),
                ...(code === undefined ? {} : { code: clip(code) }),
                ...(stack === undefined ? {} : { stack: clip(stack) }),
            };
        }
        return { name: 'Error', message: clip(e) };
    } catch {
        return { name: 'Error', message: 'unknown plugin error' };
    }
}

function createRuntime(port: HostPort, libs: RuntimeLibs): PluginRuntime {
    const host: HostInfo = {
        appVersion: '',
        os: '',
        lang: '',
        capabilities: {},
    };
    let verbose = false;
    const instances = new Map<number, PluginInstance>();
    const sharedLibs = createSharedLibs(libs.shared);
    const timers = createTimers(port);

    // 当前片段的发起者：坑位级全局（间接 eval 里的 setTimeout、console 等）按它归属
    let current = RUNTIME_ID;
    const enter = (owner: InstanceId, fn: () => void) => {
        if (port.reportsSlice && !same(owner, current))
            port.post(owner, { t: 'slice' });
        current = owner;
        try {
            fn();
        } catch (e) {
            const { message, stack } = describeError(e);
            log(owner, 'error', [stack ?? message]);
        }
    };
    const log = (
        owner: InstanceId,
        level: Extract<RuntimeMessage, { t: 'log' }>['level'],
        args: string[],
    ) => port.post(owner, { t: 'log', level, args });

    installGlobals(globalThis, {
        port,
        timers: timers.createApi(() => current),
        console: createConsole(
            (level, args) => log(current, level, args),
            () => verbose,
        ),
        loadStreams: libs.streams,
    });

    const load = ({ code, vars, storage, session, pid, igen }: LoadMessage) => {
        const id: InstanceId = Object.freeze({ pid, igen });
        unload(pid);
        port.post(id, { t: 'loadStart' });
        const net = createNet();
        const pluginConsole = createConsole(
            (level, args) => log(id, level, args),
            () => verbose,
        );
        try {
            const instance = loadPlugin(id, code, {
                require: createRequire(sharedLibs, {
                    axios: () => createPluginAxios(libs.axios(), net.adapter),
                    webdav: () => libs.webdav(net),
                    storage: createStorage(storage, session, {
                        set: (scope, key, value) =>
                            port.post(id, {
                                t: 'storage',
                                scope,
                                op: 'set',
                                key,
                                value,
                            }),
                        remove: (scope, key) =>
                            port.post(id, {
                                t: 'storage',
                                scope,
                                op: 'remove',
                                key,
                            }),
                        overflow: (scope, key) =>
                            pluginConsole.error?.(
                                `storage(${scope}) 超过上限，写入未生效: ${key}`,
                            ),
                    }),
                }),
                console: pluginConsole,
                URL,
                net,
                timers: timers.createApi(() => id),
                host,
                vars,
            });
            instances.set(pid, instance);
            port.post(id, {
                t: 'loaded',
                meta: instance.meta,
                supportedMethods: [...instance.methods.keys()],
            });
            instance.markInitialized();
        } catch (e) {
            timers.dispose(id);
            const { name, message } = describeError(e);
            port.post(id, { t: 'loadError', kind: 'source', name, message });
        }
    };

    const unload = (pid: number) => {
        const instance = instances.get(pid);
        if (!instance) return;
        instances.delete(pid);
        timers.dispose(instance.id);
    };

    const call = (instance: PluginInstance, message: CallMessage) => {
        const { cid, method: name, args } = message;
        const { id, methods, definition } = instance;
        const method = methods.get(name);
        if (!method) {
            port.post(id, {
                t: 'error',
                cid,
                name: 'Error',
                message: `插件没有实现 ${name}`,
                code: 'UNSUPPORTED_METHOD',
            });
            return;
        }
        // 同步抛错也走同一条拒绝路径
        new Promise(resolve => resolve(method.apply(definition, args)))
            .then(value =>
                port.post(id, { t: 'result', cid, ...toPlain(value) }),
            )
            .catch(e =>
                port.post(
                    id,
                    e instanceof PlainError
                        ? { t: 'resultInvalid', cid, reason: e.reason }
                        : { t: 'error', cid, ...describeError(e) },
                ),
            );
    };

    /** 宿主发给旧实例的消息直接丢弃 */
    const find = (id: InstanceId) => {
        const instance = instances.get(id.pid);
        return instance && same(instance.id, id) ? instance : undefined;
    };

    return {
        onMessage(message) {
            switch (message.t) {
                case 'init':
                    host.appVersion = message.appVersion;
                    host.os = message.os;
                    host.lang = message.lang;
                    host.capabilities = Object.freeze({
                        ...message.capabilities,
                    });
                    verbose = message.verbose;
                    break;
                case 'env':
                    host.lang = message.lang;
                    break;
                case 'ping':
                    port.post(RUNTIME_ID, { t: 'pong', seq: message.seq });
                    break;
                case 'load':
                    enter({ pid: message.pid, igen: message.igen }, () =>
                        load(message),
                    );
                    break;
                case 'unload':
                    if (find(message)) unload(message.pid);
                    break;
                case 'vars':
                    find(message)?.setVars(message.vars);
                    break;
                case 'call': {
                    const instance = find(message);
                    if (instance)
                        enter(instance.id, () => call(instance, message));
                    break;
                }
            }
        },
        onTimer(timerId) {
            const timer = timers.take(timerId);
            if (timer) enter(timer.owner, timer.run);
        },
    };
}

export { createRuntime };
export type { PluginRuntime, RuntimeLibs };
