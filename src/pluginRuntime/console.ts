/** 插件 console：转发到宿主日志；没有对应级别的方法是空操作 */
import { LIMITS } from './protocol';

import type { LogLevel } from './protocol';

type LogSink = (level: LogLevel, args: string[]) => void;

function formatArg(arg: unknown): string {
    let text: string;
    try {
        if (typeof arg === 'string') text = arg;
        else if (arg instanceof Error) text = String(arg.stack || arg);
        else text = JSON.stringify(arg) ?? String(arg);
    } catch {
        // 循环引用、getter 抛错、BigInt
        text = Object.prototype.toString.call(arg);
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

/** verbose 为 false（正式包）时 log / info / debug 直接丢弃，不格式化 */
function createConsole(
    sink: LogSink,
    verbose: () => boolean,
): Record<string, (...args: unknown[]) => void> {
    const out: Record<string, (...args: unknown[]) => void> = {};
    for (const name of SILENT) out[name] = () => undefined;
    for (const level of ['log', 'info', 'debug'] as const) {
        out[level] = (...args) => {
            if (verbose()) sink(level, args.map(formatArg));
        };
    }
    for (const level of ['warn', 'error'] as const)
        out[level] = (...args) => sink(level, args.map(formatArg));
    return out;
}

export { createConsole };
export type { LogSink };
