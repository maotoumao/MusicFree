/**
 * 歌词时钟的启停：只有「窗口里有逐字行 + 正在播放 + 页面可见」才逐帧推进；
 * 不带结构化信息的歌词连播放进度都不订阅
 */
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useLyricClock, type LyricClockMode } from './useLyricClock';

const mockSetActive = jest.fn();
const mockUnsubscribe = jest.fn();
const mockSubscribeProgress = jest.fn(
    (_cb: (progress: { position: number }) => void) => mockUnsubscribe,
);
const mockEnv = {
    playbackState: 'playing',
    focused: true,
    position: 12,
    offset: 0.5,
};

jest.mock('react-native-reanimated', () => {
    const { useRef } = jest.requireActual('react');
    return {
        useSharedValue: (initial: unknown) =>
            useRef({ value: initial }).current,
        useAnimatedReaction: () => {},
        useFrameCallback: () =>
            useRef({ setActive: mockSetActive, isActive: false }).current,
    };
});
jest.mock('@react-navigation/native', () => ({
    useIsFocused: () => mockEnv.focused,
}));
jest.mock('@/core/lyric', () => ({
    useLyricOffset: () => ({ effective: mockEnv.offset, user: 0 }),
}));
jest.mock('@/core/player', () => ({
    PlaybackState: { Playing: 'playing' },
    player: {
        getProgress: () => ({ position: mockEnv.position }),
        subscribeProgress: (cb: (progress: { position: number }) => void) =>
            mockSubscribeProgress(cb),
    },
    usePlaybackRate: () => 1,
    usePlaybackState: () => mockEnv.playbackState,
}));

let renderer!: ReactTestRenderer;
let clock!: { value: number };

function Probe({ mode, visible }: { mode: LyricClockMode; visible: boolean }) {
    clock = useLyricClock(mode, visible);
    return null;
}

function mount(mode: LyricClockMode, visible = true) {
    act(() => {
        renderer = create(<Probe mode={mode} visible={visible} />);
    });
}

function update(mode: LyricClockMode, visible = true) {
    act(() => renderer.update(<Probe mode={mode} visible={visible} />));
}

/** 帧回调此刻是否在跑：看最后一次 setActive */
function running(): boolean {
    return mockSetActive.mock.calls.at(-1)?.[0] === true;
}

beforeEach(() => {
    mockSetActive.mockClear();
    mockSubscribeProgress.mockClear();
    mockUnsubscribe.mockClear();
    mockEnv.playbackState = 'playing';
    mockEnv.focused = true;
    mockEnv.position = 12;
    mockEnv.offset = 0.5;
});

afterEach(() => {
    act(() => renderer.unmount());
});

it('初值 = 挂载时的播放位置 − 有效偏移', () => {
    mount('off');
    expect(clock.value).toBe(11.5);
});

it('off（不带结构化信息的歌词）：不订阅进度、不起帧回调', () => {
    mount('off');
    expect(mockSubscribeProgress).not.toHaveBeenCalled();
    expect(running()).toBe(false);
});

it('coarse（窗口里没有逐字行）：订阅进度，但不起帧回调', () => {
    mount('coarse');
    expect(mockSubscribeProgress).toHaveBeenCalledTimes(1);
    expect(running()).toBe(false);
});

it('smooth：播放中且可见才逐帧推进', () => {
    mount('smooth');
    expect(running()).toBe(true);
});

it('暂停 / 缓冲：停掉帧回调，恢复播放后再起', () => {
    mount('smooth');
    for (const state of ['paused', 'buffering', 'loading']) {
        mockEnv.playbackState = state;
        update('smooth');
        expect(running()).toBe(false);
    }
    mockEnv.playbackState = 'playing';
    update('smooth');
    expect(running()).toBe(true);
});

it('翻到封面页 / 被别的页面盖住：停掉帧回调', () => {
    mount('smooth');
    update('smooth', false);
    expect(running()).toBe(false);
    update('smooth', true);
    expect(running()).toBe(true);
    mockEnv.focused = false;
    update('smooth', true);
    expect(running()).toBe(false);
});

it('当前行附近不再有逐字行（smooth → coarse）：停掉帧回调，进度订阅保留', () => {
    mount('smooth');
    update('coarse');
    expect(running()).toBe(false);
    expect(mockUnsubscribe).not.toHaveBeenCalled();
    update('off');
    expect(mockUnsubscribe).toHaveBeenCalledTimes(1);
});

it('卸载：退订进度', () => {
    mount('smooth');
    act(() => renderer.unmount());
    expect(mockUnsubscribe).toHaveBeenCalledTimes(1);
    // afterEach 还会再卸一次：重新挂一个空的给它
    mount('off');
});
