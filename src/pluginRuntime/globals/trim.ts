/**
 * 全局裁剪：只留下 JS 语言内置和前导提供的公共 API，其余（引擎、Worker 自带的能力）全部去掉
 * 用允许名单而不是禁止名单：引擎升级多出来的能力默认拿不到
 */

const LANGUAGE_GLOBALS = [
    ...['globalThis', 'undefined', 'NaN', 'Infinity', 'eval', 'isFinite'],
    ...['isNaN', 'parseFloat', 'parseInt', 'decodeURI', 'decodeURIComponent'],
    ...['encodeURI', 'encodeURIComponent', 'escape', 'unescape'],
    ...['Object', 'Function', 'Boolean', 'Symbol', 'Number', 'BigInt', 'Math'],
    ...['Date', 'String', 'RegExp', 'JSON', 'Reflect', 'Proxy', 'Promise'],
    ...['Array', 'Map', 'Set', 'WeakMap', 'WeakSet', 'WeakRef', 'Iterator'],
    ...['FinalizationRegistry', 'ArrayBuffer', 'DataView', 'Intl'],
    ...['Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array'],
    ...['Uint16Array', 'Int32Array', 'Uint32Array', 'BigInt64Array'],
    ...['BigUint64Array', 'Float16Array', 'Float32Array', 'Float64Array'],
    ...['Error', 'AggregateError', 'EvalError', 'RangeError', 'TypeError'],
    ...['ReferenceError', 'SyntaxError', 'URIError', 'SuppressedError'],
    ...['Temporal', 'DisposableStack', 'AsyncDisposableStack'],
];

/** 引擎自带、直接留用的公共 API */
const NATIVE_API_GLOBALS = [
    'TextDecoder',
    'TextEncoder',
    'atob',
    'btoa',
    'queueMicrotask',
    'structuredClone',
];

/** 返回没能去掉、也没能盖住的名字（引擎定义成不可配置的） */
function trimGlobals(target: object): string[] {
    const keep = new Set<PropertyKey>([
        ...LANGUAGE_GLOBALS,
        ...NATIVE_API_GLOBALS,
    ]);
    const leftover: string[] = [];
    // 连原型链一起裁：否则 Object.getPrototypeOf(self).fetch 能拿回原生实现
    for (
        let holder: object | null = target;
        holder && holder !== Object.prototype;
        holder = Object.getPrototypeOf(holder)
    ) {
        for (const key of Reflect.ownKeys(holder)) {
            if (typeof key === 'symbol' || keep.has(key)) continue;
            // 原型上的 constructor 指向 WorkerGlobalScope 等宿主类，同样去掉
            if (Reflect.deleteProperty(holder, key)) continue;
            if (
                !Reflect.defineProperty(holder, key, {
                    value: undefined,
                    writable: false,
                })
            )
                leftover.push(key);
        }
    }
    return leftover;
}

export { trimGlobals };
