/**
 * 测试替身（只给 *.test.ts 用）：内存文件系统（顶替 react-native-fs）+ 内存 zip（顶替 @/infra/archive）
 * + 流式下载（顶替 expo/fetch）
 * 假 zip 的字节 = "PK\x03\x04" + JSON({ 条目名: base64 })，可以像真文件一样复制 / 移动
 */
type Bytes = Uint8Array;

const files = new Map<string, Bytes>();
const dirs = new Set<string>();
/** 深链下载：url → { 状态码, 内容 } */
const remote = new Map<
    string,
    {
        status: number;
        body: Bytes;
        /** 响应头里的 Content-Length：省略 = 实际长度，null = 不给 */
        declared?: number | null;
    }
>();

const ZIP_HEAD = [0x50, 0x4b, 0x03, 0x04];

function toBytes(data: string | Bytes): Bytes {
    return typeof data === 'string'
        ? new Uint8Array(Buffer.from(data, 'utf8'))
        : data;
}

function parentOf(path: string): string {
    return path.slice(0, path.lastIndexOf('/')) || '/';
}

function addDirs(path: string): void {
    for (let p = path; p && p !== '/'; p = parentOf(p)) {
        dirs.add(p);
    }
}

function notFound(path: string): Error {
    return Object.assign(new Error(`ENOENT: ${path}`), { code: 'ENOENT' });
}

function writeFile(path: string, data: string | Bytes): void {
    addDirs(parentOf(path));
    files.set(path, toBytes(data));
}

function readFile(path: string): Bytes {
    const data = files.get(path);
    if (!data) {
        throw notFound(path);
    }
    return data;
}

function reset(): void {
    files.clear();
    dirs.clear();
    remote.clear();
    fetchOptions.chunkBytes = undefined;
    fetchOptions.beforeChunk = undefined;
    fetchLog.bytesRead = 0;
    fetchLog.errorBodyRead = false;
    fetchLog.aborted = 0;
}

interface ReadDirItem {
    name: string;
    path: string;
    isFile(): boolean;
    isDirectory(): boolean;
}

const fakeFs = {
    CachesDirectoryPath: '/cache',
    exists: async (path: string) => files.has(path) || dirs.has(path),
    mkdir: async (path: string) => addDirs(path),
    copyFile: async (from: string, to: string) => writeFile(to, readFile(from)),
    moveFile: async (from: string, to: string) => {
        writeFile(to, readFile(from));
        files.delete(from);
    },
    unlink: async (path: string) => {
        if (!files.has(path) && !dirs.has(path)) {
            throw notFound(path);
        }
        files.delete(path);
        dirs.delete(path);
        for (const key of [...files.keys()]) {
            if (key.startsWith(`${path}/`)) files.delete(key);
        }
        for (const key of [...dirs]) {
            if (key.startsWith(`${path}/`)) dirs.delete(key);
        }
    },
    readDir: async (dir: string): Promise<ReadDirItem[]> => {
        const items: ReadDirItem[] = [];
        const push = (path: string, isFile: boolean) =>
            items.push({
                name: path.slice(dir.length + 1),
                path,
                isFile: () => isFile,
                isDirectory: () => !isFile,
            });
        for (const path of files.keys())
            if (parentOf(path) === dir) push(path, true);
        for (const path of dirs) if (parentOf(path) === dir) push(path, false);
        return items;
    },
    stat: async (path: string) => ({ size: readFile(path).length }),
    read: async (
        path: string,
        length: number,
        position: number,
        encoding: string,
    ) => {
        const slice = readFile(path).subarray(position, position + length);
        return Buffer.from(slice).toString(
            encoding === 'base64' ? 'base64' : 'latin1',
        );
    },
    hash: async (path: string, algorithm: string) =>
        (require('crypto') as typeof import('crypto'))
            .createHash(algorithm)
            .update(readFile(path))
            .digest('hex'),
    writeFile: async (path: string, data: string, encoding: string) =>
        writeFile(
            path,
            encoding === 'base64'
                ? new Uint8Array(Buffer.from(data, 'base64'))
                : data,
        ),
};

/** 分块的流式响应：每块 chunkBytes 字节；aborted 时下一次 read 抛错 */
interface FakeFetchOptions {
    chunkBytes?: number;
    /** 每块之前等待（模拟慢速网络） */
    beforeChunk?: () => Promise<void>;
}

const fetchOptions: FakeFetchOptions = {};
/** 记录 fetch 期间读过多少字节 / 是否读过非 2xx 的正文 */
const fetchLog = { bytesRead: 0, errorBodyRead: false, aborted: 0 };

/** 顶替 expo/fetch：url → remote；body 是 ReadableStream 风格的 getReader() */
async function fakeFetch(
    url: string,
    init?: { signal?: AbortSignal },
): Promise<unknown> {
    const signal = init?.signal;
    const res = remote.get(url);
    if (!res || signal?.aborted) {
        throw new Error('network');
    }
    signal?.addEventListener('abort', () => {
        fetchLog.aborted += 1;
    });
    const ok = res.status >= 200 && res.status < 300;
    const chunk = fetchOptions.chunkBytes ?? 64 * 1024;
    let offset = 0;
    return {
        ok,
        status: res.status,
        headers: {
            get: (name: string) =>
                name.toLowerCase() === 'content-length' && res.declared !== null
                    ? String(res.declared ?? res.body.length)
                    : null,
        },
        body: {
            getReader: () => ({
                read: async () => {
                    await fetchOptions.beforeChunk?.();
                    if (signal?.aborted) {
                        throw new Error('aborted');
                    }
                    if (offset >= res.body.length) {
                        return { done: true, value: undefined };
                    }
                    const value = res.body.subarray(offset, offset + chunk);
                    offset += value.length;
                    fetchLog.bytesRead += value.length;
                    if (!ok) {
                        fetchLog.errorBodyRead = true;
                    }
                    return { done: false, value };
                },
            }),
        },
    };
}

// —— 假 zip ——

function zipBytes(entries: Record<string, string | Bytes>): Bytes {
    const body: Record<string, string> = {};
    for (const [name, data] of Object.entries(entries)) {
        body[name] = Buffer.from(toBytes(data)).toString('base64');
    }
    return new Uint8Array([
        ...ZIP_HEAD,
        ...Buffer.from(JSON.stringify(body), 'utf8'),
    ]);
}

function archiveError(code: string): Error {
    return Object.assign(new Error(code), { code });
}

function openZip(path: string): Map<string, Bytes> {
    const bytes = files.get(path);
    if (!bytes) {
        throw archiveError('E_ARCHIVE_IO');
    }
    if (!ZIP_HEAD.every((b, i) => bytes[i] === b)) {
        throw archiveError('E_ARCHIVE_INVALID');
    }
    try {
        const body = JSON.parse(
            Buffer.from(bytes.subarray(4)).toString('utf8'),
        ) as Record<string, string>;
        return new Map(
            Object.entries(body).map(([k, v]) => [
                k,
                new Uint8Array(Buffer.from(v, 'base64')),
            ]),
        );
    } catch {
        throw archiveError('E_ARCHIVE_INVALID');
    }
}

function entryOf(path: string, name: string, maxBytes: number): Bytes {
    const data = openZip(path).get(name);
    if (!data) {
        throw archiveError('E_ARCHIVE_NOT_FOUND');
    }
    if (data.length > maxBytes) {
        throw archiveError('E_ARCHIVE_LIMIT');
    }
    return data;
}

const fakeArchive = {
    ArchiveErrorCode: {
        Invalid: 'E_ARCHIVE_INVALID',
        Limit: 'E_ARCHIVE_LIMIT',
        NotFound: 'E_ARCHIVE_NOT_FOUND',
        Io: 'E_ARCHIVE_IO',
    },
    isArchiveSupported: () => true,
    listEntries: async (path: string, maxEntries: number) => {
        const zip = openZip(path);
        if (zip.size > maxEntries) {
            throw archiveError('E_ARCHIVE_LIMIT');
        }
        return [...zip].map(([name, data]) => ({
            name,
            size: data.length,
            isDirectory: false,
        }));
    },
    readEntryText: async (path: string, name: string, maxBytes: number) =>
        Buffer.from(entryOf(path, name, maxBytes)).toString('utf8'),
    extractEntry: async (
        path: string,
        name: string,
        destDir: string,
        maxBytes: number,
    ) => {
        const data = entryOf(path, name, maxBytes);
        const dest = `${destDir}/${name.split('/').pop()}`;
        writeFile(dest, data);

        const sha1 = (require('crypto') as typeof import('crypto'))
            .createHash('sha1')
            .update(data)
            .digest('hex');
        return { path: dest, sha1, size: data.length };
    },
    createArchive: async (
        dest: string,
        sources: { name: string; text?: string; path?: string }[],
    ) => {
        const entries: Record<string, Bytes> = {};
        for (const s of sources) {
            entries[s.name] =
                s.text !== undefined ? toBytes(s.text) : readFile(s.path!);
        }
        writeFile(dest, zipBytes(entries));
    },
};

/** 合法的 wav：PCM16 立体声 48 kHz，seconds 秒（静音） */
function wavBytes(seconds = 0.1): Bytes {
    const dataBytes = Math.round(48000 * seconds) * 4;
    const buf = Buffer.alloc(44 + dataBytes);
    buf.write('RIFF', 0, 'latin1');
    buf.writeUInt32LE(36 + dataBytes, 4);
    buf.write('WAVE', 8, 'latin1');
    buf.write('fmt ', 12, 'latin1');
    buf.writeUInt32LE(16, 16);
    buf.writeUInt16LE(1, 20);
    buf.writeUInt16LE(2, 22);
    buf.writeUInt32LE(48000, 24);
    buf.writeUInt32LE(48000 * 4, 28);
    buf.writeUInt16LE(4, 32);
    buf.writeUInt16LE(16, 34);
    buf.write('data', 36, 'latin1');
    buf.writeUInt32LE(dataBytes, 40);
    return new Uint8Array(buf);
}

const memFs = {
    files,
    dirs,
    remote,
    reset,
    writeFile,
    readFile,
    fetchOptions,
    fetchLog,
};

export { fakeArchive, fakeFetch, fakeFs, memFs, wavBytes, zipBytes };
