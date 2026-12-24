/** 单个插件实例：两层包装执行源码，取出元数据和方法 */
import { createEnv } from './env';
import { collectMethods } from './methods';
import { toPlain } from './plain';

import type { EnvControl, HostInfo } from './env';
import type { Method } from './methods';
import type { Net } from './net';
import type { InstanceId, StringMap } from './protocol';
import type { TimerApi } from './timers';

interface PluginScope {
    require: (name: string) => unknown;
    console: object;
    URL: unknown;
    net: Net;
    timers: TimerApi;
    host: HostInfo;
    vars: StringMap;
}

interface PluginInstance {
    id: InstanceId;
    definition: Record<string, unknown>;
    methods: Map<string, Method>;
    meta: Record<string, unknown>;
    setVars: EnvControl['setVars'];
    /** 通知插件「已初始化」（process.ensurePluginInitialized） */
    markInitialized: () => void;
}

/** 宿主会读的静态字段；文件路径、hash 由宿主登记，不从插件取 */
const META_FIELDS = [
    'version',
    'author',
    'description',
    'srcUrl',
    'appVersion',
    'userVariables',
    'supportedSearchType',
    'defaultSearchType',
    'primaryKey',
    'cacheControl',
    'hints',
];
const META_LIMITS = { bytes: 1024 * 1024, depth: 16 };

function readMeta(definition: Record<string, unknown>) {
    const meta: Record<string, unknown> = {};
    for (const field of META_FIELDS) {
        try {
            const plain = toPlain(definition[field], META_LIMITS);
            if ('value' in plain && plain.value !== undefined)
                meta[field] = plain.value;
        } catch {
            // 某个可选字段坏了不影响插件可用；platform 已经单独校验
        }
    }
    return meta;
}

/**
 * 外层函数的形参提供按插件绑定的能力，内层函数是插件源码（严格模式、this 为 undefined）
 * 分两层是为了让插件顶层可以用 const / let 声明与形参同名的变量
 */
function runSource(source: string, bindings: Record<string, unknown>) {
    // eslint-disable-next-line no-new-func
    const outer = Function(
        ...Object.keys(bindings),
        `return function(){'use strict';${source}\n}`,
    );
    const inner = outer(...Object.values(bindings)) as () => void;
    // 取出再调用，this 为 undefined
    inner();
}

/** @throws 语法错误、顶层代码抛错、没有有效 platform */
function loadPlugin(
    id: InstanceId,
    source: string,
    scope: PluginScope,
): PluginInstance {
    const { env, setVars } = createEnv(scope.host, scope.vars);
    let markInitialized = () => undefined as void;
    const ensurePluginInitialized = new Promise<void>(resolve => {
        markInitialized = resolve;
    });
    const module: { exports: unknown; loaded: boolean } = {
        exports: {},
        loaded: false,
    };
    runSource(source, {
        require: scope.require,
        __musicfree_require: scope.require,
        module,
        exports: module.exports,
        console: scope.console,
        env,
        URL: scope.URL,
        process: {
            platform: scope.host.os,
            version: scope.host.appVersion,
            // legacy 契约：这里是 musicfree env，不是字符串表
            env,
            ensurePluginInitialized,
        },
        fetch: scope.net.fetch,
        XMLHttpRequest: scope.net.XMLHttpRequest,
        ...scope.timers,
    });

    module.loaded = true;

    const exported = module.exports as { default?: unknown } | null | undefined;
    const definition = (exported?.default ?? exported) as
        | Record<string, unknown>
        | null
        | undefined;
    const platform = definition?.platform;
    if (!definition || typeof platform !== 'string' || !platform)
        throw new Error('[plugin] 无有效 platform');

    return {
        id,
        definition,
        methods: collectMethods(definition),
        // platform 用校验过的那个，不再读第二次
        meta: { platform, ...readMeta(definition) },
        setVars,
        markInitialized,
    };
}

export { loadPlugin };
export type { PluginInstance };
