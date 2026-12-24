/** Blob / File / FileReader / FormData：纯内存实现，不支持 blob: URL 和本地文件路径 */
import { Buffer } from './buffer';
import { DOMException, Event, EventTarget } from './events';

type BlobPart = string | ArrayBuffer | ArrayBufferView | Blob;

const contents = new WeakMap<Blob, Uint8Array>();
const bytesOf = (blob: Blob) => contents.get(blob)!;

function toBytes(part: BlobPart): Uint8Array {
    if (part instanceof Blob) return bytesOf(part);
    if (part instanceof ArrayBuffer) return new Uint8Array(part);
    if (ArrayBuffer.isView(part))
        return new Uint8Array(part.buffer, part.byteOffset, part.byteLength);
    return new TextEncoder().encode(String(part));
}

class Blob {
    readonly type: string;

    constructor(
        parts: Iterable<BlobPart> = [],
        options: { type?: string } = {},
    ) {
        const chunks = Array.from(parts, toBytes);
        const bytes = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
        let offset = 0;
        for (const chunk of chunks) {
            bytes.set(chunk, offset);
            offset += chunk.length;
        }
        contents.set(this, bytes);
        this.type = String(options.type ?? '').toLowerCase();
    }
    get size(): number {
        return bytesOf(this).length;
    }
    slice(start?: number, end?: number, type?: string): Blob {
        return new Blob([bytesOf(this).slice(start, end)], { type });
    }
    async arrayBuffer(): Promise<ArrayBuffer> {
        return bytesOf(this).slice().buffer as ArrayBuffer;
    }
    async bytes(): Promise<Uint8Array> {
        return bytesOf(this).slice();
    }
    async text(): Promise<string> {
        return new TextDecoder().decode(bytesOf(this));
    }
    stream(): ReadableStream<Uint8Array> {
        const bytes = bytesOf(this).slice();
        return new ReadableStream({
            start(controller) {
                if (bytes.length) controller.enqueue(bytes);
                controller.close();
            },
        });
    }
}

class File extends Blob {
    readonly name: string;
    readonly lastModified: number;

    constructor(
        parts: Iterable<BlobPart>,
        name: string,
        options: { type?: string; lastModified?: number } = {},
    ) {
        super(parts, options);
        this.name = String(name);
        this.lastModified = options.lastModified ?? Date.now();
    }
}

class FileReader extends EventTarget {
    static readonly EMPTY = 0;
    static readonly LOADING = 1;
    static readonly DONE = 2;

    readyState = 0;
    result: string | ArrayBuffer | null = null;
    error: Error | null = null;
    #task = 0;

    #read(blob: Blob, convert: (bytes: Uint8Array) => string | ArrayBuffer) {
        if (this.readyState === 1)
            throw new DOMException('FileReader is busy', 'InvalidStateError');
        this.readyState = 1;
        this.result = null;
        this.error = null;
        const task = ++this.#task;
        setTimeout(() => {
            if (task !== this.#task) return;
            this.dispatchEvent(new Event('loadstart'));
            // loadstart 的监听器里可能已经取消或重新读取
            if (task !== this.#task) return;
            try {
                this.result = convert(bytesOf(blob));
            } catch (e) {
                this.error = e as Error;
            }
            this.readyState = 2;
            this.dispatchEvent(new Event(this.error ? 'error' : 'load'));
            this.dispatchEvent(new Event('loadend'));
        }, 0);
    }
    readAsArrayBuffer(blob: Blob) {
        this.#read(blob, bytes => bytes.slice().buffer as ArrayBuffer);
    }
    readAsText(blob: Blob, encoding?: string) {
        this.#read(blob, bytes => new TextDecoder(encoding).decode(bytes));
    }
    readAsDataURL(blob: Blob) {
        this.#read(
            blob,
            bytes =>
                `data:${blob.type || 'application/octet-stream'};base64,` +
                Buffer.from(bytes).toString('base64'),
        );
    }
    abort() {
        if (this.readyState !== 1) return;
        this.#task++;
        this.readyState = 2;
        this.dispatchEvent(new Event('abort'));
        this.dispatchEvent(new Event('loadend'));
    }
}

type FormValue = string | File;

class FormData {
    #entries: [string, FormValue][] = [];

    append(name: string, value: unknown, filename?: string) {
        this.#entries.push([String(name), toFormValue(value, filename)]);
    }
    set(name: string, value: unknown, filename?: string) {
        this.delete(name);
        this.append(name, value, filename);
    }
    delete(name: string) {
        this.#entries = this.#entries.filter(([key]) => key !== String(name));
    }
    get(name: string): FormValue | null {
        return this.getAll(name)[0] ?? null;
    }
    getAll(name: string): FormValue[] {
        return this.#entries
            .filter(([key]) => key === String(name))
            .map(([, value]) => value);
    }
    has(name: string): boolean {
        return this.getAll(name).length > 0;
    }
    forEach(
        fn: (value: FormValue, name: string, form: FormData) => void,
        thisArg?: unknown,
    ) {
        for (const [name, value] of this) fn.call(thisArg, value, name, this);
    }
    entries() {
        return this.#entries.slice()[Symbol.iterator]();
    }
    keys() {
        return this.#entries.map(([name]) => name)[Symbol.iterator]();
    }
    values() {
        return this.#entries.map(([, value]) => value)[Symbol.iterator]();
    }
    [Symbol.iterator]() {
        return this.entries();
    }
}

function toFormValue(value: unknown, filename?: string): FormValue {
    if (!(value instanceof Blob)) {
        // React Native 的 { uri } 是读本地文件；不拒绝的话会悄悄传成 [object Object]
        if (value && typeof value === 'object' && 'uri' in value)
            throw new TypeError('FormData 不支持 { uri } 形式的本地文件');
        return String(value);
    }
    if (value instanceof File && filename === undefined) return value;
    return new File([value], filename ?? 'blob', { type: value.type });
}

for (const [name, Class] of Object.entries({
    Blob,
    File,
    FileReader,
    FormData,
}))
    Object.defineProperty(Class.prototype, Symbol.toStringTag, {
        value: name,
        configurable: true,
    });

export { Blob, bytesOf, File, FileReader, FormData };
