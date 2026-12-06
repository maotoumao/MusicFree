/**
 * 歌词时钟：歌词时间轴上的当前位置（秒，已扣有效偏移），放在 shared value 里给 UI 线程上的样式读
 *
 * 逐字高亮要逐帧的位置，而播放器约 500ms 才报一次。这里把上报值送到 UI 线程，
 * 在帧回调里按倍速外推（算法见 lib/playbackClock）；全程只写 shared value，不触发 React 重渲染
 *
 * 三档：
 * - off：歌词不带结构化信息，什么都不订阅
 * - coarse：有时钟驱动的行但没有逐字行，位置只随播放器上报更新，不起帧回调
 * - smooth：窗口里有逐字行，播放中且页面可见时才逐帧推进；暂停、切到封面页、
 *   被别的页面盖住、切到后台都会停掉帧回调，退回 coarse 的更新方式
 */
import { useIsFocused } from '@react-navigation/native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import {
    useAnimatedReaction,
    useFrameCallback,
    useSharedValue,
    type FrameInfo,
    type SharedValue,
} from 'react-native-reanimated';

import { useLyricOffset } from '@/core/lyric';
import {
    PlaybackState,
    player,
    usePlaybackRate,
    usePlaybackState,
} from '@/core/player';

import { advanceClock } from '../lib/playbackClock';

type LyricClockMode = 'off' | 'coarse' | 'smooth';

/** 应用是否在前台（iOS 分屏失焦的 inactive 仍可见，算前台） */
function useAppForeground(): boolean {
    const [foreground, setForeground] = useState(
        () => AppState.currentState !== 'background',
    );
    useEffect(() => {
        const subscription = AppState.addEventListener('change', state => {
            setForeground(state !== 'background');
        });
        return () => subscription.remove();
    }, []);
    return foreground;
}

/**
 * @param mode 见文件头
 * @param visible 歌词画布此刻是否在屏幕上（翻页版停在封面页时为 false）
 * @returns 歌词时间轴上的当前位置（秒）；off 时停在挂载那一刻的位置
 */
function useLyricClock(
    mode: LyricClockMode,
    visible: boolean,
): SharedValue<number> {
    const { effective: offset } = useLyricOffset();
    const rate = usePlaybackRate();
    const playing = usePlaybackState() === PlaybackState.Playing;
    const focused = useIsFocused();
    const foreground = useAppForeground();

    // 初值取挂载那一刻的播放位置：歌词页按歌曲 remount，切歌后从新曲的位置起
    const [initial] = useState(() => player.getProgress().position);
    /** 输出：歌词时间轴上的位置 */
    const time = useSharedValue(initial - offset);
    /** 播放器最近一次上报；seq 每次上报加一，UI 线程据此分辨是不是新的 */
    const reported = useSharedValue({ position: initial, seq: 0 });
    const rateValue = useSharedValue(rate);
    const offsetValue = useSharedValue(offset);
    /** 帧回调是否在跑（与 setActive 同步） */
    const running = useSharedValue(false);
    // 以下三个只在 UI 线程读写：外推的状态，以及已经用掉的上报序号
    const position = useSharedValue(initial);
    const pending = useSharedValue(0);
    const seenSeq = useSharedValue(0);

    useEffect(() => {
        rateValue.value = rate;
    }, [rate, rateValue]);
    useEffect(() => {
        offsetValue.value = offset;
    }, [offset, offsetValue]);

    // 序号记在 JS 这边：从 JS 线程读 shared value 要同步等 UI 线程
    const seq = useRef(0);
    const subscribed = mode !== 'off';
    useEffect(() => {
        if (!subscribed) {
            return;
        }
        const report = (value: number) => {
            if (!Number.isFinite(value)) {
                return;
            }
            seq.current += 1;
            reported.value = { position: value, seq: seq.current };
        };
        // 订阅不回放当前值：先补一次，歌词晚于页面取回时也从正确的位置起
        report(player.getProgress().position);
        return player.subscribeProgress(progress => report(progress.position));
    }, [subscribed, reported]);

    // 帧回调没在跑时：新的上报（暂停时拖进度条）或偏移变了，直接落到输出上
    useAnimatedReaction(
        () => ({
            latest: reported.value,
            offset: offsetValue.value,
            running: running.value,
        }),
        current => {
            if (current.running) {
                return;
            }
            if (current.latest.seq !== seenSeq.value) {
                seenSeq.value = current.latest.seq;
                position.value = current.latest.position;
                pending.value = 0;
            }
            time.value = position.value - current.offset;
        },
    );

    // useCallback 固定引用：useFrameCallback 在回调引用变化时会重新注册，不能每次渲染都换
    const onFrame = useCallback(
        (frame: FrameInfo) => {
            'worklet';
            const latest = reported.value;
            const fresh = latest.seq !== seenSeq.value;
            seenSeq.value = latest.seq;
            const next = advanceClock(
                { position: position.value, pending: pending.value },
                latest.position,
                fresh,
                (frame.timeSincePreviousFrame ?? 0) / 1000,
                rateValue.value,
            );
            position.value = next.position;
            pending.value = next.pending;
            time.value = next.position - offsetValue.value;
        },
        [offsetValue, pending, position, rateValue, reported, seenSeq, time],
    );
    const frameCallback = useFrameCallback(onFrame, false);

    const shouldRun =
        mode === 'smooth' && playing && visible && focused && foreground;
    useEffect(() => {
        running.value = shouldRun;
        frameCallback.setActive(shouldRun);
    }, [shouldRun, running, frameCallback]);

    return time;
}

export { useLyricClock };
export type { LyricClockMode };
