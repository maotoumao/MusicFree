/**
 * 链接导入的界面编排：
 * - 用户取消下载进度面板 → dismissPendingImport(面板打开时的下载 id)；之后清场，不弹确认
 * - 没经过清场就换了一次下载：换下旧面板（不算取消），为新下载另开一个，取消它指名新的 id
 * - 下载完成（ready）→ 以 'done' 关掉进度面板（不算取消），再弹确认
 */
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useEffectLinkImport } from './useEffectLinkImport';

import type { PendingImport } from '@/core/audioEffect';

type Result = 'cancel' | 'done' | undefined;

interface FakeHandle extends Promise<Result> {
    close: jest.Mock;
}

let mockPending: PendingImport | null = null;
const mockHandles: FakeHandle[] = [];
const mockDismiss = jest.fn(async (_id?: number) => undefined);
const mockReview = jest.fn((_preview: unknown) => ({
    close: jest.fn(),
    done: new Promise<void>(() => {}),
}));
const mockToast = jest.fn();

jest.mock('@/core/audioEffect', () => ({
    audioEffect: {
        dismissPendingImport: (id?: number) => mockDismiss(id),
    },
    useEngineStatus: () => 'ready',
    usePendingImport: () => mockPending,
}));
jest.mock('@/components/overlay', () => ({
    showToast: (...args: unknown[]) => mockToast(...args),
}));
jest.mock('@/widgets/overlays/EffectDownloadPanel', () => ({
    showEffectDownloadPanel: () => {
        let resolve!: (r: Result) => void;
        const promise = new Promise<Result>(r => {
            resolve = r;
        });
        const handle = Object.assign(promise, {
            close: jest.fn((r?: Result) => resolve(r)),
        });
        mockHandles.push(handle);
        return handle;
    },
}));
jest.mock('@/widgets/overlays/effectImport', () => ({
    importErrorMessage: () => 'error',
    reviewEffectImport: (preview: unknown) => mockReview(preview),
}));

const DOWNLOADING: PendingImport = {
    status: 'downloading',
    id: 1,
    url: 'https://example.com/a.mfeffect',
    fileName: 'a.mfeffect',
    received: 0,
};

let renderer!: ReactTestRenderer;

function Probe() {
    useEffectLinkImport();
    return null;
}

/** core 写了新的进行态：重渲染让 effect 处理 */
async function setPending(next: PendingImport | null) {
    mockPending = next;
    await act(async () => {
        renderer.update(<Probe />);
    });
}

beforeEach(async () => {
    mockPending = null;
    mockHandles.length = 0;
    jest.clearAllMocks();
    await act(async () => {
        renderer = create(<Probe />);
    });
});

afterEach(() => {
    act(() => renderer.unmount());
});

it('取消下载：调 dismiss，清场后不弹确认', async () => {
    await setPending(DOWNLOADING);
    expect(mockHandles).toHaveLength(1);

    // 用户点了取消下载
    await act(async () => {
        mockHandles[0]!.close('cancel');
    });
    expect(mockDismiss).toHaveBeenCalledTimes(1);
    expect(mockDismiss).toHaveBeenLastCalledWith(1);

    await setPending(null);
    expect(mockReview).not.toHaveBeenCalled();
    // 返回键关面板（undefined）同样按取消
    await setPending({
        ...DOWNLOADING,
        id: 2,
        url: 'https://example.com/b.mfeffect',
    });
    await act(async () => {
        mockHandles[1]!.close(undefined);
    });
    expect(mockDismiss).toHaveBeenCalledTimes(2);
    expect(mockDismiss).toHaveBeenLastCalledWith(2);
});

it('没经过清场就换了一次下载：换面板，取消新面板指名新的下载', async () => {
    await setPending(DOWNLOADING);
    await setPending({
        ...DOWNLOADING,
        id: 2,
        url: 'https://example.com/b.mfeffect',
    });
    expect(mockHandles).toHaveLength(2);
    expect(mockHandles[0]!.close).toHaveBeenCalledWith('done');

    await act(async () => {
        mockHandles[1]!.close('cancel');
    });
    expect(mockDismiss).toHaveBeenCalledTimes(1);
    expect(mockDismiss).toHaveBeenLastCalledWith(2);
});

it('下载完成：以 done 关进度面板、不当取消，再弹确认', async () => {
    await setPending(DOWNLOADING);
    await setPending({ ...DOWNLOADING, received: 50, total: 100 });
    // 进度更新不重开面板
    expect(mockHandles).toHaveLength(1);

    const preview = { token: 'tok' };
    await setPending({ status: 'ready', preview } as unknown as PendingImport);
    expect(mockHandles[0]!.close).toHaveBeenCalledWith('done');
    expect(mockDismiss).not.toHaveBeenCalled();
    expect(mockReview).toHaveBeenCalledWith(preview);
});
