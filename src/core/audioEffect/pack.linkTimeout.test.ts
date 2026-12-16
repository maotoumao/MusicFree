/**
 * 深链导入的 60 s 总时长上限（连接 + 下载）：假 fetch 永不自行结束、只响应 abort，
 * 59 s 时仍在下载，到 60 s 被上限中止，导入状态变为 failed / network
 */
import { atomStore } from '@/utils/atomStore';

import { ImportFlow } from './importFlow';
import { pendingImportAtom } from './store';
import { builtinSupport } from './testFixtures';

import type { EngineLink } from './engine';
import type { PackImporter } from './pack/importer';
import type { PackStore } from './pack/packStore';

jest.mock('@dr.pogodin/react-native-fs', () => require('./testFakes').fakeFs);
jest.mock('@/infra/archive', () => require('./testFakes').fakeArchive);
jest.mock('@/infra/paths', () => ({ basePath: '/data' }));
jest.mock('@/infra/fileSystem', () => ({ readUtf8File: jest.fn() }));
jest.mock('@/infra/documentPicker', () => ({ pickFile: jest.fn() }));
jest.mock('expo/fetch', () => ({
    fetch: (url: string, init?: { signal?: AbortSignal }) =>
        mockFetch(url, init),
}));

const URL_A = 'https://example.com/a.mfeffect';

/** 卡在哪一步：connect = 响应头一直不来；read = 响应头到了、正文一直不来 */
let mockStall: 'connect' | 'read' = 'read';

/** 等到 signal 中止才 reject；否则永远挂着 */
function untilAbort(signal: AbortSignal | undefined): Promise<never> {
    return new Promise((_, reject) => {
        const fail = () => reject(new Error('aborted'));
        if (signal?.aborted) {
            fail();
        }
        signal?.addEventListener('abort', fail);
    });
}

const mockFetch = jest.fn(
    async (_url: string, init?: { signal?: AbortSignal }) => {
        const signal = init?.signal;
        if (mockStall === 'connect') {
            return untilAbort(signal);
        }
        return {
            ok: true,
            status: 200,
            headers: { get: () => null },
            body: { getReader: () => ({ read: () => untilAbort(signal) }) },
        };
    },
);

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

beforeEach(() => {
    jest.useFakeTimers();
    mockFetch.mockClear();
    atomStore.set(pendingImportAtom, null);
    importer = {
        prepare: jest.fn(),
        removeFile: jest.fn(async () => undefined),
        cancel: jest.fn(async () => undefined),
    };
});

afterEach(() => {
    jest.useRealTimers();
});

describe.each(['connect', 'read'] as const)('深链下载卡在 %s', stall => {
    beforeEach(() => {
        mockStall = stall;
    });

    it('59 s 时仍在下载，60 s 到上限后失败（network）', async () => {
        const flow = makeFlow(importer as unknown as PackImporter);
        const importing = flow.importFromLink(URL_A);
        await jest.advanceTimersByTimeAsync(0);
        expect(mockFetch).toHaveBeenCalledTimes(1);
        expect(atomStore.get(pendingImportAtom)).toEqual({
            status: 'downloading',
            id: 1,
            url: URL_A,
            fileName: 'a.mfeffect',
            received: 0,
        });

        await jest.advanceTimersByTimeAsync(59_000);
        expect(atomStore.get(pendingImportAtom)).toEqual({
            status: 'downloading',
            id: 1,
            url: URL_A,
            fileName: 'a.mfeffect',
            received: 0,
        });

        await jest.advanceTimersByTimeAsync(1_000);
        await importing;
        expect(atomStore.get(pendingImportAtom)).toEqual({
            status: 'failed',
            error: 'network',
        });
        expect(importer.prepare).not.toHaveBeenCalled();
        // 下载用的临时文件照样清理
        expect(importer.removeFile).toHaveBeenCalledTimes(1);
    });
});
