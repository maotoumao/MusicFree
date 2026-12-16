/**
 * 链接导入的下载进度与取消：
 * - 进行态带文件名 / 已下载 / 总量，received 单调递增，写入按约 100 ms 节流（读满那次不节流）
 * - dismissPendingImport 中止下载后进行态回到 null，之后在途的读块也不会把进度写回来
 */
import { atomStore } from '@/utils/atomStore';

import { ImportFlow } from './importFlow';
import { pendingImportAtom } from './store';
import { builtinSupport } from './testFixtures';

import type { EngineLink } from './engine';
import type { PackImporter } from './pack/importer';
import type { PackStore } from './pack/packStore';
import type { PendingImport } from './types';

jest.mock('@dr.pogodin/react-native-fs', () => require('./testFakes').fakeFs);
jest.mock('@/infra/archive', () => require('./testFakes').fakeArchive);
jest.mock('@/infra/paths', () => ({ basePath: '/data' }));
jest.mock('@/infra/fileSystem', () => ({ readUtf8File: jest.fn() }));
jest.mock('@/infra/documentPicker', () => ({ pickFile: jest.fn() }));
jest.mock('expo/fetch', () => ({
    fetch: (url: string, init?: { signal?: AbortSignal }) =>
        mockFetch(url, init),
}));

const URL_A = 'https://example.com/packs/SoundLab.mfeffect';

/** 正文由测试逐块喂：每次 read() 挂起，直到 feed / finish；signal 中止时 reject */
let pendingRead:
    | {
          resolve: (r: { done: boolean; value?: Uint8Array }) => void;
          reject: (e: Error) => void;
      }
    | undefined;
let mockLength: string | null = '300';

const mockFetch = jest.fn(
    async (_url: string, init?: { signal?: AbortSignal }) => ({
        ok: true,
        status: 200,
        headers: {
            get: (name: string) =>
                name === 'content-length' ? mockLength : null,
        },
        body: {
            getReader: () => ({
                read: () =>
                    new Promise((resolve, reject) => {
                        if (init?.signal?.aborted) {
                            reject(new Error('aborted'));
                            return;
                        }
                        pendingRead = { resolve, reject };
                    }),
            }),
        },
    }),
);

async function feed(bytes: number): Promise<void> {
    const read = pendingRead;
    pendingRead = undefined;
    read?.resolve({ done: false, value: new Uint8Array(bytes) });
    await jest.advanceTimersByTimeAsync(0);
}

async function finish(): Promise<void> {
    const read = pendingRead;
    pendingRead = undefined;
    read?.resolve({ done: true });
    await jest.advanceTimersByTimeAsync(0);
}

function makeFlow(importer: PackImporter): ImportFlow {
    const engine = {
        support: builtinSupport({}),
        isDown: false,
        idle: async () => undefined,
    } as unknown as EngineLink;
    return new ImportFlow({
        importer,
        packs: {} as PackStore,
        engine,
        ready: async () => true,
        reloadBuiltins: async () => undefined,
        onPacksChanged: () => undefined,
    });
}

let importer: {
    prepare: jest.Mock;
    removeFile: jest.Mock;
    cancel: jest.Mock;
};
/** 每次写进 pendingImport 的值 */
let writes: (PendingImport | null)[];
let unsubscribe: () => void;

beforeEach(() => {
    jest.useFakeTimers();
    mockFetch.mockClear();
    mockLength = '300';
    pendingRead = undefined;
    atomStore.set(pendingImportAtom, null);
    importer = {
        prepare: jest.fn(async () => ({
            ok: true,
            preview: { token: 'tok' },
        })),
        removeFile: jest.fn(async () => undefined),
        cancel: jest.fn(async () => undefined),
    };
    writes = [];
    unsubscribe = atomStore.sub(pendingImportAtom, () => {
        writes.push(atomStore.get(pendingImportAtom));
    });
});

afterEach(() => {
    unsubscribe();
    jest.useRealTimers();
});

function downloading(): Extract<PendingImport, { status: 'downloading' }>[] {
    return writes.filter(
        (w): w is Extract<PendingImport, { status: 'downloading' }> =>
            w?.status === 'downloading',
    );
}

it('进度带文件名与总量，单调递增，100 ms 内的中间块不重复写', async () => {
    const flow = makeFlow(importer as unknown as PackImporter);
    const importing = flow.importFromLink(URL_A);
    await jest.advanceTimersByTimeAsync(0);
    expect(atomStore.get(pendingImportAtom)).toEqual({
        status: 'downloading',
        id: 1,
        url: URL_A,
        fileName: 'SoundLab.mfeffect',
        received: 0,
        total: 300,
    });

    // 同一时刻连来两块：只写第一块之前的 0，这两块被节流
    await feed(50);
    await feed(50);
    expect(downloading().at(-1)?.received).toBe(0);

    await jest.advanceTimersByTimeAsync(150);
    await feed(100);
    expect(downloading().at(-1)?.received).toBe(200);

    // 读满那块不节流
    await feed(100);
    expect(downloading().at(-1)?.received).toBe(300);

    await finish();
    await importing;
    expect(atomStore.get(pendingImportAtom)).toEqual({
        status: 'ready',
        preview: { token: 'tok' },
    });
    const received = downloading().map(w => w.received);
    expect(received).toEqual([...received].sort((a, b) => a - b));
    expect(downloading().every(w => w.fileName === 'SoundLab.mfeffect')).toBe(
        true,
    );
});

it('服务器没给总大小时 total 缺省', async () => {
    mockLength = null;
    const flow = makeFlow(importer as unknown as PackImporter);
    const importing = flow.importFromLink(URL_A);
    await jest.advanceTimersByTimeAsync(0);
    await feed(10);
    await jest.advanceTimersByTimeAsync(150);
    await feed(10);
    const last = downloading().at(-1);
    expect(last?.received).toBe(20);
    expect(last?.total).toBeUndefined();
    await finish();
    await importing;
});

it('取消下载后回到 null，在途的读块不再写回进度', async () => {
    const flow = makeFlow(importer as unknown as PackImporter);
    const importing = flow.importFromLink(URL_A);
    await jest.advanceTimersByTimeAsync(0);
    await jest.advanceTimersByTimeAsync(150);
    await feed(100);
    expect(downloading().at(-1)?.received).toBe(100);

    // 取消时恰好有一块在途：取消后它才到
    const inFlight = pendingRead;
    pendingRead = undefined;
    await flow.dismissPendingImport();
    expect(atomStore.get(pendingImportAtom)).toBeNull();
    const before = writes.length;

    await jest.advanceTimersByTimeAsync(150);
    inFlight?.resolve({ done: false, value: new Uint8Array(100) });
    await jest.advanceTimersByTimeAsync(0);
    await importing;

    expect(writes.length).toBe(before);
    expect(atomStore.get(pendingImportAtom)).toBeNull();
    expect(importer.prepare).not.toHaveBeenCalled();
    // 下载用的临时文件照样清理
    expect(importer.removeFile).toHaveBeenCalledTimes(1);
});
