/** 运行时池报出去的错误 */
import type { RuntimeMessage } from '../protocol';

/**
 * SOURCE_ERROR 是源码本身的问题，重试也一样；其余都与源码无关，不能当成插件损坏
 * 插件方法自己抛的错不在这里，原样传给调用方
 */
type PluginRuntimeErrorCode =
    | 'SOURCE_ERROR'
    | 'SOURCE_UNAVAILABLE'
    | 'LOAD_TIMEOUT'
    | 'WATCHDOG'
    | 'RUNTIME_RESTARTED'
    | 'RUNTIME_FAULT'
    | 'PLUGIN_SUSPENDED'
    | 'RESULT_INVALID';

class PluginRuntimeError extends Error {
    readonly code: PluginRuntimeErrorCode;

    constructor(code: PluginRuntimeErrorCode, message: string) {
        super(message);
        this.name = 'PluginRuntimeError';
        this.code = code;
    }
}

const restarted = (reason = '插件运行时已重启') =>
    new PluginRuntimeError('RUNTIME_RESTARTED', reason);

/** 插件方法抛的错：名称、文案、code 照旧，内容都由插件控制 */
function methodError({
    name,
    message,
    code,
    stack,
}: Extract<RuntimeMessage, { t: 'error' }>): Error {
    const error = new Error(String(message));
    error.name = String(name);
    if (stack !== undefined) error.stack = String(stack);
    return code === undefined ? error : Object.assign(error, { code });
}

const loadTimeout = () =>
    new PluginRuntimeError('LOAD_TIMEOUT', '插件加载超时');

const stuck = () =>
    new PluginRuntimeError('WATCHDOG', '插件长时间没有响应，已中断');

export { loadTimeout, methodError, PluginRuntimeError, restarted, stuck };
export type { PluginRuntimeErrorCode };
