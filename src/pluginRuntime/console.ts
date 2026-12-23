/** 插件 console：转发到宿主日志；没有对应级别的方法是空操作 */
import { toPlain } from './plain';
import { LIMITS } from './protocol';

import type { LogLevel } from './protocol';

type LogSink = (level: LogLevel, args: string[]) => void;

/** 对象最多展开这么多，超出只写类型：日志不值得为巨大的对象付出代价 */
const OBJECT_LIMITS = { bytes: 64 * 1024, depth: 8 };
const MAX_ARGS = 32;

function formatObject(arg: object): string {
    const plain = toPlain(arg, OBJECT_LIMITS);
    // 循环引用、太大、太深、getter 抛错；toJSON 返回 undefined 时没有文本
    const text = 'failure' in plain ? undefined : JSON.stringify(plain.value);
    return text ?? '[object]';
}

function formatArg(arg: unknown): string {
    let text: string;
    try {
        if (typeof arg === 'string') text = arg;
        else if (arg instanceof Error) text = String(arg.stack || arg);
        else if (arg && typeof arg === 'object') text = formatObject(arg);
        else text = String(arg);
    } catch {
        text = '[object]';
    }
    return text.length > LIMITS.logChars
        ? text.slice(0, LIMITS.logChars) + '…'
        : text;
}

const SILENT = [
    'assert',
    'clear',
    'count',
    'countReset',
    'dir',
    'dirxml',
    'group',
    'groupCollapsed',
    'groupEnd',
    'table',
    'time',
    'timeEnd',
    'timeLog',
    'trace',
];

const formatArgs = (args: unknown[]) => args.slice(0, MAX_ARGS).map(formatArg);

/** verbose 为 false（正式包）时 log / info / debug 直接丢弃，不格式化 */
function createConsole(
    sink: LogSink,
    verbose: () => boolean,
): Record<string, (...args: unknown[]) => void> {
    const out: Record<string, (...args: unknown[]) => void> = {};
    for (const name of SILENT) out[name] = () => undefined;
    for (const level of ['log', 'info', 'debug'] as const) {
        out[level] = (...args) => {
            if (verbose()) sink(level, formatArgs(args));
        };
    }
    for (const level of ['warn', 'error'] as const)
        out[level] = (...args) => sink(level, formatArgs(args));
    return out;
}

export { createConsole };
export type { LogSink };
