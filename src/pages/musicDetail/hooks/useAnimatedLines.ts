/**
 * 歌词页此刻的动画行（定义见 lib/animatedLines）：当前行附近几行 + 淡出还没走完的行
 *
 * 当前行一变，原来的当前行要在同一次渲染里就进淡出名单——晚一次提交它就先被换成静态行、
 * 淡出没了。所以名单在渲染期间由 props 推出来（setState during render），不放进 effect
 */
import { useEffect, useMemo, useRef, useState } from 'react';

import { duration } from '@/design';

import {
    advanceFadeState,
    animatedLineIndices,
    finishFading,
    startFadeState,
} from '../lib/animatedLines';

import type { LyricLine } from '@/types';

/**
 * 一行失去当前行身份后，继续挂带动画的组件多久
 *
 * 淡出本身是 duration.base（LyricLineView 的 HIGHLIGHT_TIMING 用的同一个值）。余量给足：
 * 淡出跑在 UI 线程，起点比这边的定时器晚（赋值要过一次线程、下一帧才开始），掉帧时更晚；
 * 换早了那一行会从半亮直接跳成普通色，换晚了没有任何可见差别，只是多挂一会儿
 */
const FADE_OUT_LINGER_MS = duration.base + 750;

/**
 * @param lines 当前歌词；原地换了一份时淡出名单留着，只丢掉新歌词里没有的行号
 * @param activeIndex 当前行行号，没有是 -1
 * @returns 动画行行号，升序；内容没变时引用不变
 */
function useAnimatedLines(
    lines: readonly LyricLine[],
    activeIndex: number,
): readonly number[] {
    const [stored, setStored] = useState(() =>
        startFadeState(lines, activeIndex),
    );
    // 没变时返回原对象；变了就地改用新值并存起来，React 会在提交前按新 state 重跑这次渲染
    const state = advanceFadeState(stored, lines, activeIndex);
    if (state !== stored) {
        setStored(state);
    }
    const { fading } = state;

    // 每一次淡出一个定时器，按编号对应：名单里新出现的开始计时，已不在名单里的撤掉
    const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
    useEffect(() => {
        const pending = timers.current;
        const wanted = new Set(fading.map(line => line.seq));
        for (const [seq, timer] of pending) {
            if (!wanted.has(seq)) {
                clearTimeout(timer);
                pending.delete(seq);
            }
        }
        for (const { seq } of fading) {
            if (!pending.has(seq)) {
                pending.set(
                    seq,
                    setTimeout(() => {
                        pending.delete(seq);
                        setStored(current => finishFading(current, seq));
                    }, FADE_OUT_LINGER_MS),
                );
            }
        }
    }, [fading]);
    useEffect(() => {
        const pending = timers.current;
        return () => {
            for (const timer of pending.values()) {
                clearTimeout(timer);
            }
            pending.clear();
        };
    }, []);

    const lineCount = lines.length;
    return useMemo(
        () => animatedLineIndices(activeIndex, fading, lineCount),
        [activeIndex, fading, lineCount],
    );
}

export { FADE_OUT_LINGER_MS, useAnimatedLines };
