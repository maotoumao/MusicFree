/**
 * 链接导入的代次与总量：
 * - 取消 A 的清理还在进行时 B 顶替进来：A 的清理结束后不把 B 的进行态抹成 null
 * - A 的进度面板取消迟到（指名 A 的下载 id）、B 已接手：B 还没发请求 / 已在下载两种顺序下，B 都不受影响
 * - 读完正文、写盘期间被取消：写完后不再解析整包，临时文件照样清理
 * - 压缩传输（content-encoding 非 identity）时 content-length 不是解压后的大小：按总量未知
 */
import { atomStore } from '@/utils/atomStore';

import { ImportFlow } from './importFlow';
import { pendingImportAtom } from './store';
import { builtinSupport } from './testFixtures';

import type { EngineLink } from './engine';
import type { PackImporter } from './pack/importer';
import type { PackStore } from './pack/packStore';
import type { PendingImport } from './types';

jest.mock('@dr.pogodin/react-native-fs', () => ({
    ...require('./testFakes').fakeFs,
    writeFile: (...args: unknown[]) => mockWriteFile(...args),
}));
jest.mock('@/infra/archive', () => require('./testFakes').fakeArchive);
jest.mock('@/infra/paths', () => ({ basePath: '/data' }));
jest.mock('@/infra/fileSystem', () => ({ readUtf8File: jest.fn() }));
jest.mock('@/infra/documentPicker', () => ({ pickFile: jest.fn() }));
jest.mock('expo/fetch', () => ({
    fetch: (url: string, init?: { signal?: AbortSignal }) =>
        mockFetch(url, init),
}));

const URL_A = 'https://example.com/packs/A.mfeffect';
const URL_B = 'https://example.com/packs/B.mfeffect';

interface Deferred<T> {
    promise: Promise<T>;
    resolve: (value: T) => void;
}

function deferred<T = void>(): Deferred<T> {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(r => {
        resolve = r;
    });
    return { promise, resolve };
}

/** 每个请求的响应头与正文；正文一次读完 */
let mockHeaders: Record<string, string>;
let mockBody: number;
/** 正文读完后是否挂起读（模拟下载中） */
let mockHang: boolean;
/** false = 一块都不给、直接挂起（进行态只有开始那次写入） */
let mockFirstChunk: boolean;
const mockWriteFile = jest.fn(async (..._args: unknown[]) => undefined);

const mockFetch = jest.fn(
    async (_url: string, init?: { signal?: AbortSignal }) => {
        let sent = false;
        return {
            ok: true,
            status: 200,
            headers: { get: (name: string) => mockHeaders[name] ?? null },
            body: {
                getReader: () => ({
                    read: () =>
                        new Promise((resolve, reject) => {
                            if (init?.signal?.aborted) {
                                reject(new Error('aborted'));
                                return;
                            }
                            if (!sent && mockFirstChunk) {
                                sent = true;
                                resolve({
                                    done: false,
                                    value: new Uint8Array(mockBody),
                                });
                            } else if (mockHang || !sent) {
                                init?.signal?.addEventListener('abort', () =>
                                    reject(new Error('aborted')),
                                );
                            } else {
                                resolve({ done: true });
                            }
                        }),
                }),
            },
        };
    },
);

let importer: {
    prepare: jest.Mock;
    removeFile: jest.Mock;
    cancel: jest.Mock;
};

function makeFlow(
    ready: () => Promise<boolean> = async () => true,
): ImportFlow {
    const engine = {
        support: builtinSupport({}),
        isDown: false,
        idle: async () => undefined,
    } as unknown as EngineLink;
    return new ImportFlow({
        importer: importer as unknown as PackImporter,
        packs: {} as PackStore,
        engine,
        ready,
        reloadBuiltins: async () => undefined,
        onPacksChanged: () => undefined,
    });
}

function pending(): PendingImport | null {
    return atomStore.get(pendingImportAtom);
}

beforeEach(() => {
    mockHeaders = { 'content-length': '100' };
    mockBody = 100;
    mockHang = false;
    mockFirstChunk = true;
    mockFetch.mockClear();
    mockWriteFile.mockReset();
    mockWriteFile.mockImplementation(async () => undefined);
    atomStore.set(pendingImportAtom, null);
    let n = 0;
    importer = {
        prepare: jest.fn(async () => ({
            ok: true,
            preview: { token: `tok${++n}` },
        })),
        removeFile: jest.fn(async () => undefined),
        cancel: jest.fn(async () => undefined),
    };
});

it('取消 A 的清理还没完时 B 顶替进来：清理完不抹掉 B 的进行态', async () => {
    const flow = makeFlow();
    await flow.importFromLink(URL_A);
    expect(pending()?.status).toBe('ready');

    // A 的确认面板被关掉：清理它的临时包要一会儿
    const slowCancel = deferred();
    importer.cancel.mockImplementationOnce(() => slowCancel.promise);
    const dismissing = flow.dismissPendingImport();

    // 清理期间 B 进来、开始下载（还没收到数据：之后没有进度写入能把状态写回来）
    mockFirstChunk = false;
    const importingB = flow.importFromLink(URL_B);
    await new Promise(r => setTimeout(r, 0));
    expect(pending()).toMatchObject({ status: 'downloading', url: URL_B });

    slowCancel.resolve();
    await dismissing;
    expect(pending()).toMatchObject({ status: 'downloading', url: URL_B });

    await flow.dismissPendingImport();
    await importingB;
    expect(pending()).toBeNull();
});

describe('A 的进度面板取消迟到，B 已接手', () => {
    /** A 开始下载（挂起），返回它的下载 id */
    async function startA(flow: ImportFlow): Promise<{
        id: number;
        importing: Promise<void>;
    }> {
        mockHang = true;
        const importing = flow.importFromLink(URL_A);
        await new Promise(r => setTimeout(r, 0));
        const p = pending();
        if (p?.status !== 'downloading') {
            throw new Error('A 没进入下载');
        }
        return { id: p.id, importing };
    }

    it('B 还在过闸、没发请求：取消 A 不作废 B', async () => {
        let gate: Deferred<boolean> | undefined;
        const flow = makeFlow(() => gate?.promise ?? Promise.resolve(true));
        const a = await startA(flow);

        gate = deferred<boolean>();
        const importingB = flow.importFromLink(URL_B);
        await flow.dismissPendingImport(a.id);
        gate.resolve(true);
        await new Promise(r => setTimeout(r, 0));

        expect(mockFetch).toHaveBeenLastCalledWith(URL_B, expect.anything());
        const p = pending();
        expect(p).toMatchObject({ status: 'downloading', url: URL_B });
        expect(p?.status === 'downloading' && p.id).not.toBe(a.id);

        await flow.dismissPendingImport();
        await Promise.all([a.importing, importingB]);
        expect(pending()).toBeNull();
    });

    it('B 已在下载：取消 A 不中止 B；指名 B 才取消它', async () => {
        const flow = makeFlow();
        const a = await startA(flow);
        const importingB = flow.importFromLink(URL_B);
        await new Promise(r => setTimeout(r, 0));
        const b = pending();
        expect(b).toMatchObject({ status: 'downloading', url: URL_B });
        const signalB = mockFetch.mock.calls.at(-1)?.[1]?.signal;

        await flow.dismissPendingImport(a.id);
        expect(signalB?.aborted).toBe(false);
        expect(pending()).toBe(b);

        await flow.dismissPendingImport(
            b?.status === 'downloading' ? b.id : -1,
        );
        expect(signalB?.aborted).toBe(true);
        await Promise.all([a.importing, importingB]);
        expect(pending()).toBeNull();
    });
});

it('写盘期间被取消：写完后不解析整包，临时文件照样清理', async () => {
    const write = deferred<undefined>();
    mockWriteFile.mockImplementationOnce(() => write.promise);
    const flow = makeFlow();
    const importing = flow.importFromLink(URL_A);
    await new Promise(r => setTimeout(r, 0));
    expect(mockWriteFile).toHaveBeenCalledTimes(1);

    await flow.dismissPendingImport();
    write.resolve(undefined);
    await importing;

    expect(importer.prepare).not.toHaveBeenCalled();
    expect(importer.removeFile).toHaveBeenCalledTimes(1);
    expect(pending()).toBeNull();
});

describe('总量', () => {
    async function lastTotal(): Promise<number | undefined> {
        const totals: (number | undefined)[] = [];
        const unsubscribe = atomStore.sub(pendingImportAtom, () => {
            const p = pending();
            if (p?.status === 'downloading') {
                totals.push(p.total);
            }
        });
        mockHang = true;
        mockBody = 300;
        const flow = makeFlow();
        const importing = flow.importFromLink(URL_A);
        await new Promise(r => setTimeout(r, 0));
        unsubscribe();
        await flow.dismissPendingImport();
        await importing;
        return totals.at(-1);
    }

    it('压缩传输：content-length 是压缩后的长度，按总量未知', async () => {
        mockHeaders = { 'content-length': '100', 'content-encoding': 'gzip' };
        expect(await lastTotal()).toBeUndefined();
    });

    it('identity 编码照常用 content-length', async () => {
        mockHeaders = {
            'content-length': '400',
            'content-encoding': 'identity',
        };
        expect(await lastTotal()).toBe(400);
    });
});
