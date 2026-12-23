/**
 * 把插件给的值转成纯数据：JSON 语义的深拷贝，ArrayBuffer / TypedArray 另外按路径列出
 * 插件可能返回任何东西（getter 抛错、循环引用、超大或超深的结构），这里统一拦住
 */
import { jsonStringBytes } from './jsonBytes';
import { LIMITS } from './protocol';

import type { BinarySlot, PlainFailure } from './protocol';

class PlainError extends Error {
    constructor(readonly reason: PlainFailure) {
        super(reason);
    }
}

interface PlainLimits {
    bytes: number;
    depth: number;
}

const DEFAULT_LIMITS: PlainLimits = {
    bytes: LIMITS.resultBytes,
    depth: LIMITS.resultDepth,
};

interface PlainResult {
    /** 函数、Symbol、undefined 得 undefined */
    value: unknown;
    /** 二进制所在位置；value 里对应处是 null */
    binaries: BinarySlot[];
}

/** @throws PlainError 转不成纯数据时抛，reason 说明原因 */
function toPlain(
    input: unknown,
    limits: PlainLimits = DEFAULT_LIMITS,
): PlainResult {
    let bytes = 0;
    const binaries: BinarySlot[] = [];
    const path: string[] = [];
    const ancestors: object[] = [];

    const spend = (n: number) => {
        bytes += n;
        if (bytes > limits.bytes) throw new PlainError('size');
    };

    const copyBinary = (
        v: ArrayBuffer | ArrayBufferView,
    ): BinarySlot['data'] => {
        spend(v.byteLength);
        if (v instanceof ArrayBuffer) return v.slice(0);
        const buffer = v.buffer.slice(
            v.byteOffset,
            v.byteOffset + v.byteLength,
        );
        // Buffer 等子类统一成标准 TypedArray，宿主侧不认子类
        const tag = Object.prototype.toString.call(v).slice(8, -1);
        const Ctor = (globalThis as Record<string, unknown>)[tag] as new (
            b: ArrayBufferLike,
        ) => ArrayBufferView;
        return new Ctor(buffer);
    };

    // 返回 undefined 表示「JSON 里没有这个值」（函数、Symbol、undefined）
    const visit = (key: string, raw: unknown): unknown => {
        let v = raw;
        if (v !== null && typeof v === 'object') {
            if (v instanceof ArrayBuffer || ArrayBuffer.isView(v)) {
                binaries.push({ path: path.slice(), data: copyBinary(v) });
                return null;
            }
            const toJSON = (v as { toJSON?: unknown }).toJSON;
            if (typeof toJSON === 'function') v = toJSON.call(v, key);
        }
        if (v instanceof Number) v = Number(v);
        else if (v instanceof String) v = String(v);
        else if (v instanceof Boolean) v = v.valueOf();

        switch (typeof v) {
            case 'string':
                spend(jsonStringBytes(v));
                return v;
            case 'number':
                spend(8);
                return Number.isFinite(v) ? v : null;
            case 'boolean':
                spend(4);
                return v;
            case 'object':
                break;
            case 'bigint':
                throw new TypeError('BigInt');
            default:
                return undefined;
        }
        spend(4);
        if (v === null) return null;

        const node = v as object;
        if (ancestors.includes(node)) throw new PlainError('cycle');
        if (ancestors.length >= limits.depth) throw new PlainError('depth');
        ancestors.push(node);
        let out: unknown;
        if (Array.isArray(node)) {
            const list: unknown[] = [];
            for (let i = 0; i < node.length; i++) {
                path.push(String(i));
                const item = visit(String(i), node[i]);
                path.pop();
                if (item === undefined) spend(4);
                list.push(item === undefined ? null : item);
            }
            out = list;
        } else {
            const record: Record<string, unknown> = {};
            for (const k of Object.keys(node)) {
                path.push(k);
                const item = visit(k, (node as Record<string, unknown>)[k]);
                path.pop();
                if (item === undefined) continue;
                spend(jsonStringBytes(k) + 2);
                // 直接赋值 __proto__ 会改原型，其余键走快路径
                if (k === '__proto__') {
                    Object.defineProperty(record, k, {
                        value: item,
                        writable: true,
                        enumerable: true,
                        configurable: true,
                    });
                } else record[k] = item;
            }
            out = record;
        }
        ancestors.pop();
        return out;
    };

    try {
        return { value: visit('', input), binaries };
    } catch (e) {
        // 自己抛的原样；其余都来自插件的 getter / toJSON / Proxy，或 BigInt
        throw e instanceof PlainError ? e : new PlainError('getter');
    }
}

export { PlainError, toPlain };
