/** 插件运行时：处理宿主消息，管理本坑位里的插件实例 */
import { createConsole } from './console';
import { installGlobals } from './globals';
import { URL } from './globals/url';
import {
    createAxiosBridge,
    createNet,
    createNetClient,
    Headers,
    Request,
    Response,
} from './net';
import { toPlain } from './plain';
import { createPluginAxios } from './pluginAxios';
import { loadPlugin } from './pluginInstance';
import { LIMITS, RUNTIME_ID } from './protocol';
import { createRequire, createSharedLibs } from './requireTable';
import { createStorage } from './storage';
import { createTimers } from './timers';

import type { HostInfo } from './env';
import type { AxiosBridge, Net } from './net';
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
    /** 用给定的 XMLHttpRequest 求值 */
    axios: (XMLHttpRequest: unknown) => AxiosStatic;
    /** 每个插件求值一次：库在求值时就绑定了 fetch */
    webdav: (fetch: Net['fetch']) => unknown;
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

const UNKNOWN_ERROR = 'unknown plugin error';

/** 插件可能抛任何东西：字段逐个读，读某个再抛也不影响其余的；文本可能非常长，截断 */
function describeError(e: unknown): WireError {
    const text = (read: () => unknown) => {
        try {
            const value = read();
            return value === undefined || value === null
                ? undefined
                : String(value).slice(0, LIMITS.logChars);
        } catch {
            return undefined;
        }
    };
    if (!e || typeof e !== 'object')
        return {
            name: 'Error',
            message: text(() => String(e)) ?? UNKNOWN_ERROR,
        };

    const error = e as Partial<WireError>;
    const code = text(() => error.code);
    const stack = text(() => error.stack);
    return {
        name: text(() => error.name) || 'Error',
        message: text(() => error.message) ?? UNKNOWN_ERROR,
        ...(code === undefined ? {} : { code }),
        ...(stack === undefined ? {} : { stack }),
    };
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
    let logWindow = 0;
    let logCount = 0;
    /** 限频：死循环里打日志时，宿主来不及处理的消息会先把 App 的内存占满 */
    const log = (
        owner: InstanceId,
        level: Extract<RuntimeMessage, { t: 'log' }>['level'],
        args: string[],
    ) => {
        const now = port.now();
        if (now - logWindow >= 1000) {
            logWindow = now;
            logCount = 0;
        }
        if (++logCount <= LIMITS.logsPerSecond)
            port.post(owner, { t: 'log', level, args });
    };

    const timers = createTimers(port, enter);
    const client = createNetClient(port, enter);
    let axiosBridge: AxiosBridge | undefined;
    const getAxiosBridge = () =>
        (axiosBridge ??= createAxiosBridge(libs.axios));

    const slotNet = createNet(client.createSender(() => current));
    installGlobals(globalThis, {
        port,
        timers: timers.createApi(() => current),
        net: {
            fetch: slotNet.fetch,
            XMLHttpRequest: slotNet.XMLHttpRequest,
            Headers,
            Request,
            Response,
        },
        console: createConsole(
            (level, args) => log(current, level, args),
            () => verbose,
        ),
        loadStreams: libs.streams,
    });

    const load = (
        id: InstanceId,
        { code, vars, storage, session }: LoadMessage,
    ) => {
        unload(id.pid);
        port.post(id, { t: 'loadStart' });
        const net = createNet(client.createSender(() => id));
        const pluginConsole = createConsole(
            (level, args) => log(id, level, args),
            () => verbose,
        );
        try {
            const instance = loadPlugin(id, code, {
                require: createRequire(sharedLibs, {
                    axios: () => {
                        const bridge = getAxiosBridge();
                        return createPluginAxios(
                            bridge.axios,
                            net.createAxiosAdapter(bridge),
                        );
                    },
                    webdav: () => libs.webdav(net.fetch),
                    storage: () =>
                        createStorage(storage, session, {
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
            instances.set(id.pid, instance);
            port.post(id, {
                t: 'loaded',
                meta: instance.meta,
                supportedMethods: [...instance.methods.keys()],
            });
            instance.markInitialized();
        } catch (e) {
            timers.dispose(id);
            client.dispose(id);
            const { name, message } = describeError(e);
            port.post(id, { t: 'loadError', kind: 'source', name, message });
        }
    };

    const unload = (pid: number) => {
        const instance = instances.get(pid);
        if (!instance) return;
        instances.delete(pid);
        timers.dispose(instance.id);
        client.dispose(instance.id);
    };

    const call = (instance: PluginInstance, message: CallMessage) => {
        const { cid, method: name, args } = message;
        const { id, methods, definition } = instance;
        const settle = (reply: RuntimeMessage) => {
            try {
                port.post(id, reply);
            } catch {
                // 发不出去也要给个回应，否则这次调用一直悬着
                port.post(id, { t: 'resultInvalid', cid, reason: 'getter' });
            }
        };
        const method = methods.get(name);
        if (!method) {
            settle({
                t: 'error',
                cid,
                name: 'Error',
                message: `插件没有实现 ${name}`,
                code: 'UNSUPPORTED_METHOD',
            });
            return;
        }
        // 同步抛错也走同一条拒绝路径
        new Promise(resolve => resolve(method.apply(definition, args))).then(
            value => {
                const plain = toPlain(value);
                settle(
                    'failure' in plain
                        ? { t: 'resultInvalid', cid, reason: plain.failure }
                        : { t: 'result', cid, ...plain },
                );
            },
            e => settle({ t: 'error', cid, ...describeError(e) }),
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
                case 'load': {
                    // 整个实例只用这一个身份对象：定时器按引用归属
                    const id = Object.freeze({
                        pid: message.pid,
                        igen: message.igen,
                    });
                    enter(id, () => load(id, message));
                    break;
                }
                case 'response':
                case 'requestError':
                    client.receive(message);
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
