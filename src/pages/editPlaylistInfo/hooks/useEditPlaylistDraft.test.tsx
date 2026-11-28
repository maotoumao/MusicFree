/**
 * 保存是「先写后离页」：写失败留在本页、草稿完好；写入中防重入
 * 名称 / 简介写成而封面失败时提示要区分，页面只剩封面待保存
 */
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { showToast } from '@/components/overlay';
import { playlist } from '@/core/playlist';

import { useEditPlaylistDraft } from './useEditPlaylistDraft';

import type { EditPlaylistDraft } from './useEditPlaylistDraft';

const mockNavigation = {
    dispatch: jest.fn(),
};
/** 离页由 useLeaveSelfWhen 负责（另有真实路由器用例），这里只核「是否请求离页」 */
const mockLeave = { ready: false };

jest.mock('@react-navigation/native', () => ({
    useNavigation: () => mockNavigation,
    usePreventRemove: jest.fn(),
}));
jest.mock('@/hooks/useLeaveSelfWhen', () => ({
    useLeaveSelfWhen: (ready: boolean) => {
        mockLeave.ready = ready;
    },
}));
jest.mock('@/components/overlay', () => ({ showToast: jest.fn() }));
jest.mock('@/core/playlist', () => ({
    playlist: {
        updateLocalPlaylist: jest.fn(),
        setLocalPlaylistArtwork: jest.fn(),
    },
    useLoadedPlaylistDetail: () => ({
        id: 'p1',
        kind: 'user',
        title: '旧名',
        description: '',
        hasCustomArtwork: false,
    }),
    usePlaylistStatus: () => 'ready',
}));
jest.mock('@/i18n', () => ({ t: (key: string) => key }));
jest.mock('@/infra/documentPicker', () => ({ pickFile: jest.fn() }));
jest.mock('@/widgets/overlays/ConfirmDialog', () => ({
    showConfirmDialog: jest.fn(),
}));

const mockUpdate = jest.mocked(playlist.updateLocalPlaylist);
const mockArtwork = jest.mocked(playlist.setLocalPlaylistArtwork);

let draft!: EditPlaylistDraft;

function Probe() {
    draft = useEditPlaylistDraft('p1');
    return null;
}

function deferred() {
    let resolve!: () => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<void>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

let renderer: ReactTestRenderer | undefined;

afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
});

async function flush() {
    await act(async () => {
        await Promise.resolve();
    });
}

beforeEach(() => {
    jest.clearAllMocks();
    mockLeave.ready = false;
    act(() => {
        renderer = create(<Probe />);
    });
    act(() => draft.setTitle('新名'));
});

it('写入成功后才离页', async () => {
    const write = deferred();
    mockUpdate.mockReturnValue(write.promise);
    act(() => draft.save());
    expect(mockLeave.ready).toBe(false);
    expect(draft.canSave).toBe(false);
    await act(async () => write.resolve());
    expect(mockLeave.ready).toBe(true);
});

it('写入中重复点保存只写一次', async () => {
    const write = deferred();
    mockUpdate.mockReturnValue(write.promise);
    act(() => draft.save());
    act(() => draft.save());
    await act(async () => write.resolve());
    expect(mockUpdate).toHaveBeenCalledTimes(1);
});

it('写入失败留在本页、草稿完好且可重试', async () => {
    mockUpdate.mockRejectedValue(new Error('io'));
    act(() => draft.save());
    await flush();
    expect(mockLeave.ready).toBe(false);
    expect(showToast).toHaveBeenCalledWith('editPlaylistInfo.saveFailed', {
        type: 'error',
    });
    expect(draft.title).toBe('新名');
    expect(draft.canSave).toBe(true);
});

it('名称写成、封面失败：如实提示，只剩封面待保存', async () => {
    mockUpdate.mockResolvedValue();
    mockArtwork.mockRejectedValue(new Error('io'));
    const { pickFile } = jest.requireMock('@/infra/documentPicker');
    pickFile.mockResolvedValue({ uri: 'file:///a.jpg' });
    act(() => draft.changeArtwork());
    await flush();
    expect(draft.artworkState).toBe('pendingImage');

    act(() => draft.save());
    await flush();
    await flush();
    expect(mockLeave.ready).toBe(false);
    expect(showToast).toHaveBeenCalledWith(
        'editPlaylistInfo.artworkSaveFailed',
        { type: 'error' },
    );
    expect(draft.canSave).toBe(true);

    // 重试只补写封面，不重写已保存的名称
    mockArtwork.mockResolvedValue();
    act(() => draft.save());
    await flush();
    expect(mockUpdate).toHaveBeenCalledTimes(1);
    expect(mockArtwork).toHaveBeenCalledTimes(2);
    expect(mockLeave.ready).toBe(true);
});

it('写入期间草稿锁定：输入被忽略、迟到的封面选择结果被丢弃', async () => {
    const write = deferred();
    mockUpdate.mockReturnValue(write.promise);
    let resolvePick!: (value: { uri: string }) => void;
    const { pickFile } = jest.requireMock('@/infra/documentPicker');
    pickFile.mockReturnValue(
        new Promise(resolve => {
            resolvePick = resolve;
        }),
    );
    act(() => draft.changeArtwork());
    act(() => draft.save());
    expect(draft.saving).toBe(true);
    act(() => draft.setTitle('又改了'));
    await act(async () => resolvePick({ uri: 'file:///late.jpg' }));
    expect(draft.title).toBe('新名');
    expect(draft.artworkState).toBe('auto');
    await act(async () => write.resolve());
    expect(mockArtwork).not.toHaveBeenCalled();
});

it('写入成功后保持写入锁：不可二次提交、草稿入口仍锁住，直到离页', async () => {
    mockUpdate.mockResolvedValue();
    act(() => draft.save());
    await flush();
    expect(mockLeave.ready).toBe(true);
    expect(draft.saving).toBe(true);
    expect(draft.canSave).toBe(false);
    act(() => draft.save());
    act(() => draft.setTitle('离页前又改'));
    await flush();
    expect(mockUpdate).toHaveBeenCalledTimes(1);
    expect(draft.title).toBe('新名');
});
