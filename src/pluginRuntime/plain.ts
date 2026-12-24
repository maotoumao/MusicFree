/**
 * 把插件给的值转成纯数据：JSON 语义的深拷贝，ArrayBuffer / TypedArray 另外按路径列出
 * 插件可能返回任何东西（getter 抛错、循环引用、超大或超深的结构），这里统一拦住
 */
import { LIMITS } from './protocol';

import type { BinarySlot, PlainFailure } from './protocol';

interface PlainLimits {
    /** 只防失控，不求精确：字符串按长度计，不逐字算 UTF-8 */
    bytes: number;
    depth: number;
}

const DEFAULT_LIMITS: PlainLimits = {
    bytes: LIMITS.resultBytes,
    depth: LIMITS.resultDepth,
};

/** 每个对象 / 数组、每处二进制按这么多计：JSON 里只有几个字符，内存里却要占上百字节 */
const NODE_COST = 32;
const BINARY_COST = 256;

// 取原型上的原版：插件可以在自己的对象上盖掉 slice、类型标签
const sliceBuffer = ArrayBuffer.prototype.slice;
const viewName = Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(Uint8Array.prototype),
    Symbol.toStringTag,
)!.get!;

/** 拷成独立的标准 ArrayBuffer / TypedArray；Buffer 等子类也归一，宿主侧不认子类 */
function copyBinary(v: ArrayBuffer | ArrayBufferView): BinarySlot['data'] {
    if (v instanceof ArrayBuffer) return sliceBuffer.call(v, 0);
    const { byteOffset, byteLength } = v;
    const buffer = sliceBuffer.call(
        v.buffer,
        byteOffset,
        byteOffset + byteLength,
    );
    const name = (viewName.call(v) as string | undefined) ?? 'DataView';
    const View = (globalThis as Record<string, unknown>)[name] as new (
        b: ArrayBuffer,
    ) => ArrayBufferView;
    return new View(buffer);
}

interface PlainResult {
    /** 函数、Symbol、undefined 得 undefined */
    value: unknown;
    /** 二进制所在位置；value 里对应处是 null */
    binaries: BinarySlot[];
}

/** 转不成纯数据时返回 failure；不会抛错 */
function toPlain(
    input: unknown,
    limits: PlainLimits = DEFAULT_LIMITS,
): PlainResult | { failure: PlainFailure } {
    let bytes = 0;
    const binaries: BinarySlot[] = [];
    const path: string[] = [];
    const ancestors: object[] = [];

    // 用自己的变量记原因，不去检查抛出来的东西：那可能是插件给的对象
    let failure: PlainFailure = 'getter';
    const fail = (reason: PlainFailure): never => {
        failure = reason;
        throw new Error(reason);
    };

    const spend = (n: number) => {
        bytes += n;
        if (bytes > limits.bytes) fail('size');
    };

    // 返回 undefined 表示「JSON 里没有这个值」（函数、Symbol、undefined）
    const visit = (key: string, raw: unknown): unknown => {
        let v = raw;
        if (v !== null && typeof v === 'object') {
            if (v instanceof ArrayBuffer || ArrayBuffer.isView(v)) {
                // 路径也要写进消息
                spend(path.reduce((n, k) => n + k.length + 3, BINARY_COST));
                if (v.byteLength > limits.bytes) fail('size');
                const data = copyBinary(v);
                spend(data.byteLength);
                binaries.push({ path: path.slice(), data });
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
                spend(v.length + 2);
                return v;
            case 'number':
                if (!Number.isFinite(v)) v = null;
                spend(String(v).length);
                return v;
            case 'boolean':
                spend(5);
                return v;
            case 'object':
                break;
            case 'bigint':
                throw new TypeError('BigInt');
            default:
                return undefined;
        }
        spend(v === null ? 4 : NODE_COST);
        if (v === null) return null;

        const node = v as object;
        if (ancestors.includes(node)) fail('cycle');
        if (ancestors.length >= limits.depth) fail('depth');
        ancestors.push(node);
        let out: unknown;
        if (Array.isArray(node)) {
            const list: unknown[] = [];
            for (let i = 0; i < node.length; i++) {
                path.push(String(i));
                const item = visit(String(i), node[i]);
                path.pop();
                spend(item === undefined ? 5 : 1);
                list.push(item === undefined ? null : item);
            }
            out = list;
        } else {
            const record: Record<string, unknown> = {};
            for (const k of Object.keys(node)) {
                path.push(k);
                const child = (node as Record<string, unknown>)[k];
                // 音源的「永久有效」：JSON 没有 Infinity，换成协议里同义的 -1
                const item = visit(
                    k,
                    k === 'maxAge' && child === Infinity ? -1 : child,
                );
                path.pop();
                if (item === undefined) continue;
                spend(k.length + 4);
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
    } catch {
        // 没经过 fail 的都来自插件的 getter / toJSON / Proxy，或 BigInt
        return { failure };
    }
}

export { toPlain };
