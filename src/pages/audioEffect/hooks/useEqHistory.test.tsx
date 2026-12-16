/**
 * 均衡器撤销历史：
 * - 改动前后一样不入栈；拖动开始记快照、松手入栈、取消不入栈
 * - 最多 50 步，超出丢最早的
 * - 页面失焦清空历史与拖动中的快照（页内切 tab 不失焦）
 */
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useEqHistory } from './useEqHistory';

import type { EqState } from '@/core/audioEffect';

/** 替身 core：状态就是一条曲线，快照 / 恢复按值来回 */
const mockEq: { state: EqState } = { state: { gains: [0] } };
const mockRestore = jest.fn((snapshot: EqState) => {
    mockEq.state = snapshot;
});
let mockBlur: (() => void) | undefined;

jest.mock('@/core/audioEffect', () => ({
    audioEffect: {
        getEqSnapshot: () => ({ gains: [...mockEq.state.gains] }),
        restoreEq: (snapshot: EqState) => mockRestore(snapshot),
    },
}));
jest.mock('@react-navigation/native', () => {
    const { useEffect } = jest.requireActual('react');
    return {
        useFocusEffect: (effect: () => () => void) => {
            useEffect(() => {
                const cleanup = effect();
                mockBlur = cleanup;
                return cleanup;
            }, [effect]);
        },
    };
});

let history!: ReturnType<typeof useEqHistory>;
let renderer!: ReactTestRenderer;

function Probe() {
    history = useEqHistory();
    return null;
}

function setGain(db: number) {
    mockEq.state = { gains: [db] };
}

beforeEach(() => {
    mockEq.state = { gains: [0] };
    mockRestore.mockClear();
    act(() => {
        renderer = create(<Probe />);
    });
});

afterEach(() => {
    act(() => renderer.unmount());
});

it('record：改了才入栈，撤销恢复改动前', () => {
    act(() => history.record(() => setGain(3)));
    expect(history.canUndo).toBe(true);
    act(() => history.undo());
    expect(mockRestore).toHaveBeenLastCalledWith({ gains: [0] });
    expect(history.canUndo).toBe(false);
});

it('record：前后相同（如点已选中的预设）不入栈', () => {
    act(() => history.record(() => setGain(0)));
    expect(history.canUndo).toBe(false);
});

it('拖动：松手才入栈；没变化不入栈；取消不入栈', () => {
    act(() => history.beginGesture());
    setGain(2);
    act(() => history.endGesture());
    expect(history.canUndo).toBe(true);

    act(() => history.undo());
    expect(mockRestore).toHaveBeenLastCalledWith({ gains: [0] });

    act(() => history.beginGesture());
    act(() => history.endGesture());
    expect(history.canUndo).toBe(false);

    act(() => history.beginGesture());
    setGain(5);
    act(() => history.cancelGesture());
    act(() => history.endGesture());
    expect(history.canUndo).toBe(false);
});

it('最多 50 步：超出时丢掉最早的', () => {
    for (let db = 1; db <= 55; db++) {
        act(() => history.record(() => setGain(db)));
    }
    for (let i = 0; i < 50; i++) {
        act(() => history.undo());
    }
    expect(history.canUndo).toBe(false);
    expect(mockRestore).toHaveBeenCalledTimes(50);
    // 最早留下的一步是第 5 次改动之后的状态
    expect(mockRestore).toHaveBeenLastCalledWith({ gains: [5] });
});

it('页面失焦：清空历史，拖动中的快照也作废', () => {
    act(() => history.record(() => setGain(3)));
    act(() => history.beginGesture());
    act(() => mockBlur?.());
    expect(history.canUndo).toBe(false);

    setGain(6);
    act(() => history.endGesture());
    expect(history.canUndo).toBe(false);
    act(() => history.undo());
    expect(mockRestore).not.toHaveBeenCalled();
});
