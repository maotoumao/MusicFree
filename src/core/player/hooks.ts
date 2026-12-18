/**
 * 播放器反应式读取层（React hooks）：只读，写操作统一走命令式 Player（IPlayer）
 * 每个 hook 订阅一个 store atom，按状态细粒度更新，避免无关变化引起重渲染
 */
import { atom, useAtomValue } from 'jotai';
import { useMemo } from 'react';

import { adjacentInQueue, type AdjacentMusic } from './queue';
import {
    currentMusicAtom,
    playbackRateAtom,
    playbackStateAtom,
    preferredQualityAtom,
    progressAtom,
    queueAtom,
    repeatModeAtom,
} from './store';

import type { RepeatMode } from './types';
import type { PlaybackState, Progress } from '@/native/audioEngine';
import type { MediaRef, MusicItem, QualityKey } from '@/types';

const durationAtom = atom(get => get(progressAtom).duration);
// 派生原始值：值不变就不通知，切歌 / 队列增删不扇出到只关心有无的订阅者
const hasCurrentMusicAtom = atom(get => get(currentMusicAtom) !== null);
const canSkipInQueueAtom = atom(get => get(queueAtom).length > 1);

/** 当前歌曲（null 表示未播放、已停止或队列已清空） */
export function useCurrentMusic(): MusicItem | null {
    return useAtomValue(currentMusicAtom);
}

/** 是否有当前曲：只在有无翻转时重渲（底部留白这类只看有无的场景用它，别订阅整个当前曲） */
function useHasCurrentMusic(): boolean {
    return useAtomValue(hasCurrentMusicAtom);
}

/**
 * 该曲是否就是当前曲：按身份派生布尔，只在本行的判定翻转时重渲
 * 列表每行用它代替 useCurrentMusic，切歌只重渲新旧两行
 */
function useIsCurrentMusic(ref: MediaRef): boolean {
    const { platform, id } = ref;
    const isCurrentAtom = useMemo(
        () =>
            atom(get => {
                const current = get(currentMusicAtom);
                return current?.platform === platform && current?.id === id;
            }),
        [platform, id],
    );
    return useAtomValue(isCurrentAtom);
}

/** 队列是否多于一首（上一首 / 下一首有意义）：只在该判定翻转时重渲 */
function useCanSkipInQueue(): boolean {
    return useAtomValue(canSkipInQueueAtom);
}

/** 播放队列快照（只读；修改走 IPlayer 的队列命令） */
export function useQueue(): readonly MusicItem[] {
    return useAtomValue(queueAtom);
}

export function useRepeatMode(): RepeatMode {
    return useAtomValue(repeatModeAtom);
}

export function usePreferredQuality(): QualityKey {
    return useAtomValue(preferredQualityAtom);
}

export function usePlaybackState(): PlaybackState {
    return useAtomValue(playbackStateAtom);
}

/** 播放进度（position、duration、buffered，单位为秒）；由引擎按 onProgress 间隔更新 */
export function useProgress(): Progress {
    return useAtomValue(progressAtom);
}

/**
 * pivot 在队列里的上一首 / 下一首（与 skipToPrevious / skipToNext 的落点一致），供 UI 预览
 * pivot 由调用方给：播放条切歌在途时以「将切到的那首」为准，而不是还没跟上的当前曲
 */
function useAdjacentMusic(pivot: MediaRef | null): AdjacentMusic {
    const queue = useAtomValue(queueAtom);
    return useMemo(() => adjacentInQueue(queue, pivot), [queue, pivot]);
}

function useDuration(): number {
    return useAtomValue(durationAtom);
}

export function usePlaybackRate(): number {
    return useAtomValue(playbackRateAtom);
}

export {
    useAdjacentMusic,
    useCanSkipInQueue,
    useDuration,
    useHasCurrentMusic,
    useIsCurrentMusic,
};
