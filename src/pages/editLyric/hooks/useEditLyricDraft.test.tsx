/**
 * 保存 / 恢复默认是「先写后离页」：写失败留在本页、草稿完好；写入中防重入、挡返回
 */
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { showToast } from '@/components/overlay';
import { lyric } from '@/core/lyric';
import { showConfirmDialog } from '@/widgets/overlays/ConfirmDialog';

import { useEditLyricDraft } from './useEditLyricDraft';

import type { EditLyricDraft } from './useEditLyricDraft';
import type { MusicItem } from '@/types';

type PreventRemoveHandler = (event: { data: { action: unknown } }) => void;

const mockNavigation = {
    dispatch: jest.fn(),
};
/** 离页由 useLeaveSelfWhen 负责（另有真实路由器用例），这里只核「是否请求离页」 */
const mockLeave = { ready: false };
const mockPreventRemove: { active?: boolean; handler?: PreventRemoveHandler } =
    {};

jest.mock('@react-navigation/native', () => ({
    useNavigation: () => mockNavigation,
    usePreventRemove: (active: boolean, handler: PreventRemoveHandler) => {
        mockPreventRemove.active = active;
        mockPreventRemove.handler = handler;
    },
}));
jest.mock('@/hooks/useLeaveSelfWhen', () => ({
    useLeaveSelfWhen: (ready: boolean) => {
        mockLeave.ready = ready;
    },
}));
jest.mock('@/components/overlay', () => ({ showToast: jest.fn() }));
jest.mock('@/core/lyric', () => ({
    LYRIC_MAX_LENGTH: 100_000,
    lyric: {
        getEffectiveLyric: jest.fn(),
        setCustomLyric: jest.fn(),
        resetLyric: jest.fn(),
    },
}));
jest.mock('@/i18n', () => ({ t: (key: string) => key }));
jest.mock('@/infra/documentPicker', () => ({ pickTextFile: jest.fn() }));
jest.mock('@/widgets/overlays/ConfirmDialog', () => ({
    showConfirmDialog: jest.fn(),
}));

const target = { platform: 'p', id: '1', title: 't' } as MusicItem;
const mockSet = jest.mocked(lyric.setCustomLyric);
const mockReset = jest.mocked(lyric.resetLyric);

let draft!: EditLyricDraft;

function Probe() {
    draft = useEditLyricDraft(target);
    return null;
}

function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>(res => {
        resolve = res;
    });
    return { promise, resolve };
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

beforeEach(async () => {
    jest.clearAllMocks();
    mockLeave.ready = false;
    jest.mocked(lyric.getEffectiveLyric).mockResolvedValue({
        text: { rawLrc: '旧词', translation: '' },
        origin: { kind: 'custom' },
    } as unknown as Awaited<ReturnType<typeof lyric.getEffectiveLyric>>);
    act(() => {
        renderer = create(<Probe />);
    });
    await flush();
    expect(draft.ready).toBe(true);
    act(() => draft.onChangeLyric('新词'));
});

it('写入成功后才离页；写入中重复保存只写一次', async () => {
    const write = deferred();
    mockSet.mockReturnValue(write.promise);
    act(() => draft.save());
    act(() => draft.save());
    expect(mockLeave.ready).toBe(false);
    expect(draft.canSave).toBe(false);
    await act(async () => write.resolve());
    expect(mockSet).toHaveBeenCalledTimes(1);
    expect(mockLeave.ready).toBe(true);
});

it('写入中按返回被吞，不弹放弃确认', () => {
    mockSet.mockReturnValue(new Promise(() => {}));
    act(() => draft.save());
    mockPreventRemove.handler?.({ data: { action: 'back' } });
    expect(showConfirmDialog).not.toHaveBeenCalled();
    expect(mockNavigation.dispatch).not.toHaveBeenCalled();
});

it('写入失败留在本页、可重试', async () => {
    mockSet.mockRejectedValue(new Error('io'));
    act(() => draft.save());
    await flush();
    expect(mockLeave.ready).toBe(false);
    expect(showToast).toHaveBeenCalledWith('editLyric.saveFailed', {
        type: 'error',
    });
    expect(draft.canSave).toBe(true);
});

it('恢复默认失败同样留在本页', async () => {
    jest.mocked(showConfirmDialog).mockResolvedValue(true);
    mockReset.mockRejectedValue(new Error('io'));
    act(() => draft.restoreDefault());
    await flush();
    await flush();
    expect(mockReset).toHaveBeenCalledTimes(1);
    expect(mockLeave.ready).toBe(false);
    expect(showToast).toHaveBeenCalledWith('editLyric.saveFailed', {
        type: 'error',
    });
});

it('写入期间草稿锁定：输入与导入被忽略', async () => {
    const write = deferred();
    mockSet.mockReturnValue(write.promise);
    act(() => draft.save());
    expect(draft.saving).toBe(true);
    act(() => draft.onChangeLyric('写入中又改'));
    act(() => draft.importFromFile());
    act(() => draft.addTranslation());
    const { pickTextFile } = jest.requireMock('@/infra/documentPicker');
    expect(pickTextFile).not.toHaveBeenCalled();
    expect(draft.hasTranslation).toBe(false);
    await act(async () => write.resolve());
    expect(mockSet).toHaveBeenCalledWith(target, {
        rawLrc: '新词',
        translation: '',
    });
});

it('写入成功后保持写入锁：不可二次提交、草稿入口仍锁住，直到离页', async () => {
    mockSet.mockResolvedValue();
    act(() => draft.save());
    await flush();
    expect(mockLeave.ready).toBe(true);
    expect(draft.saving).toBe(true);
    expect(draft.canSave).toBe(false);
    act(() => draft.save());
    act(() => draft.onChangeLyric('离页前又改'));
    await flush();
    expect(mockSet).toHaveBeenCalledTimes(1);
});

it('干净草稿恢复默认：写入期间返回被拦', async () => {
    act(() => draft.onChangeLyric('旧词'));
    expect(mockPreventRemove.active).toBe(false);
    jest.mocked(showConfirmDialog).mockResolvedValue(true);
    mockReset.mockReturnValue(new Promise(() => {}));
    act(() => draft.restoreDefault());
    await flush();
    expect(mockReset).toHaveBeenCalledTimes(1);
    expect(mockPreventRemove.active).toBe(true);
    mockPreventRemove.handler?.({ data: { action: 'back' } });
    expect(mockNavigation.dispatch).not.toHaveBeenCalled();
    expect(showConfirmDialog).toHaveBeenCalledTimes(1);
});
