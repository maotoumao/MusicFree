/**
 * 歌词的全部行：每行都真实挂载、真实测量（滚动定位用的是量出来的坐标，不估算行高），
 * 只是分块挂、并且只给此刻会变的行挂带动画的组件
 *
 * 每行用哪种渲染（三种都在 LyricLineView）：
 * 时钟窗口里的行 → ClockedLyricLine；否则是动画行（lib/animatedLines）→ PlainLyricLine；其余 → StaticLyricLine
 *
 * 当前行变化时，本组件只重建块的列表（几十个），真正重渲染的只有内容变了的那一两块
 */
import { memo, useEffect, useMemo, useRef } from 'react';
import { View } from 'react-native';

import { useAnimatedLines } from '../hooks/useAnimatedLines';
import {
    chunkCount,
    chunkStart,
    indexInChunk,
    animatedKeysByChunk,
    LYRIC_CHUNK_SIZE,
    parseAnimatedKey,
    windowInChunk,
} from '../lib/lyricChunks';

import {
    ClockedLyricLine,
    PlainLyricLine,
    StaticLyricLine,
} from './LyricLineView';

import type { LyricTextSizes } from '../lib/lyricFontSize';
import type { ClockedWindow } from '../lib/lyricTiming';
import type { LyricLine } from '@/types';
import type { SharedValue } from 'react-native-reanimated';

interface LyricLinesProps {
    lines: readonly LyricLine[];
    /** 当前行行号，没有是 -1 */
    activeIndex: number;
    /** 交给歌词时钟驱动的那几行；不带结构化信息的歌词是 null */
    clockedWindow: ClockedWindow | null;
    clock: SharedValue<number>;
    showTranslation: boolean;
    showRomanization: boolean;
    /** 主行的普通色与高亮色 */
    dimColor: string;
    activeColor: string;
    /** 背景人声的普通色与高亮色 */
    backgroundDimColor: string;
    backgroundActiveColor: string;
    sizes: LyricTextSizes;
    /** 行的布局：y 是块内坐标 */
    onLineLayout: (index: number, y: number, height: number) => void;
    /** 块的布局：y 是块在滚动内容里的位置 */
    onChunkLayout: (chunk: number, y: number) => void;
}

/** 字段含义同 LyricLinesProps，只是按块裁剪过：不属于本块的不传，没变的块 memo 才能命中 */
interface LyricChunkProps extends LyricLinesProps {
    /** 块号 */
    chunk: number;
    /** 本块里的动画行，见 lib/lyricChunks 的 animatedKeysByChunk；没有是空串 */
    animated: string;
}

const LyricChunk = memo(function LyricChunkBase({
    chunk,
    animated,
    lines,
    activeIndex,
    clockedWindow,
    clock,
    showTranslation,
    showRomanization,
    dimColor,
    activeColor,
    backgroundDimColor,
    backgroundActiveColor,
    sizes,
    onLineLayout,
    onChunkLayout,
}: LyricChunkProps) {
    const animatedLines = useMemo(() => parseAnimatedKey(animated), [animated]);
    /*
     * 本块是否已经提交过。之后才换成 PlainLyricLine 的行原本是静态行，要从 0 淡入（fadeIn）；
     * 随本块第一次渲染挂载的行直接处于目标状态——打开页面时当前行已经是高亮的。
     * 放在块里而不是由上层传：上层传的话首次提交后所有块的 props 都跟着变一次
     */
    const committed = useRef(false);
    useEffect(() => {
        committed.current = true;
    }, []);

    const from = chunkStart(chunk);
    /*
     * collapsable={false}：没有样式的 View 会被拍平（不生成原生视图，子节点直接挂到上一层），
     * 那样比对子节点时仍是几千行摊在一起。块不带任何样式，几何与不分块时一致：
     * 块首的背景行有负的上外距，块高照常相减；溢出默认可见，行的放大与上移不会被块裁掉
     */
    return (
        <View
            collapsable={false}
            onLayout={e => onChunkLayout(chunk, e.nativeEvent.layout.y)}
        >
            {lines.slice(from, from + LYRIC_CHUNK_SIZE).map((line, offset) => {
                const i = from + offset;
                const background = line.isBackground === true;
                const common = {
                    index: i,
                    line,
                    showTranslation,
                    showRomanization,
                    active: i === activeIndex,
                    dimColor: background ? backgroundDimColor : dimColor,
                    activeColor: background
                        ? backgroundActiveColor
                        : activeColor,
                    textSize: background ? sizes.background : sizes.main,
                    romanizationSize: background
                        ? sizes.backgroundRomanization
                        : sizes.romanization,
                    attached: background && i > 0,
                    onLayout: onLineLayout,
                };
                const clocked = clockedWindow?.lines[i - clockedWindow.from];
                if (clocked) {
                    return (
                        <ClockedLyricLine
                            key={i}
                            {...common}
                            clock={clock}
                            start={clocked.start}
                            liveEnd={clocked.liveEnd}
                            textEnd={clocked.textEnd}
                            karaoke={clocked.karaoke}
                        />
                    );
                }
                return animatedLines.has(i) ? (
                    <PlainLyricLine
                        key={i}
                        {...common}
                        fadeIn={committed.current}
                    />
                ) : (
                    <StaticLyricLine key={i} {...common} />
                );
            })}
        </View>
    );
});

const LyricLines = memo(function LyricLinesBase({
    activeIndex,
    clockedWindow,
    ...shared
}: LyricLinesProps) {
    const { lines } = shared;
    const animated = useAnimatedLines(lines, activeIndex);
    const animatedKeys = useMemo(
        () => animatedKeysByChunk(animated),
        [animated],
    );
    return Array.from({ length: chunkCount(lines.length) }, (_, chunk) => (
        <LyricChunk
            key={chunk}
            {...shared}
            chunk={chunk}
            animated={animatedKeys.get(chunk) ?? ''}
            activeIndex={indexInChunk(activeIndex, chunk)}
            clockedWindow={windowInChunk(clockedWindow, chunk)}
        />
    ));
});

export { LyricLines };
