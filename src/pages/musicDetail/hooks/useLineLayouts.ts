/**
 * 歌词各行在滚动内容里的坐标簿：居中滚动与拖拽定位都读它
 *
 * 行包在块里（见 lib/lyricChunks），行的 onLayout 报的是块内坐标，块的 onLayout 报块自己的位置，
 * 这里合成内容坐标：行的 y = 块的 y + 行在块内的 y。两种回调谁先到都行；
 * 块的位置还不知道时不写那一行（宁可没有，也不给出错的坐标）。
 * 全部放在 ref 里，布局回调不触发重渲染
 */
import { useCallback, useRef } from 'react';

import { bottomsAscending, findLineAt, type LineBox } from '../lib/lineAt';
import { chunkOf, chunkStart, LYRIC_CHUNK_SIZE } from '../lib/lyricChunks';

interface LineLayouts {
    /** 第 index 行的内容坐标；还没量到返回 undefined */
    lineBox: (index: number) => LineBox | undefined;
    /** 内容坐标 y 落在哪一行（语义见 lib/lineAt 的 findLineAt） */
    lineAt: (y: number) => number;
    /** 行的 onLayout：y 是块内坐标 */
    onLineLayout: (index: number, y: number, height: number) => void;
    /** 块的 onLayout：y 是块在滚动内容里的位置 */
    onChunkLayout: (chunk: number, y: number) => void;
}

/** @param lineCount 当前歌词的行数 */
function useLineLayouts(lineCount: number): LineLayouts {
    // 内容坐标（合成结果）、块内坐标、各块的位置
    const boxes = useRef<LineBox[]>([]);
    const boxesInChunk = useRef<LineBox[]>([]);
    const chunkYs = useRef<number[]>([]);
    // 行底是否单调：坐标有变就作废、定位时重算一次（拖动中的定位不再逐次 O(n) 校验）
    const ascending = useRef<{ count: number; value: boolean } | null>(null);

    const onLineLayout = useCallback(
        (index: number, y: number, height: number) => {
            const known = boxesInChunk.current[index];
            // 行在几种渲染之间换组件会重报一次同样的值：不必作废
            if (known && known.y === y && known.height === height) {
                return;
            }
            boxesInChunk.current[index] = { y, height };
            const chunkY = chunkYs.current[chunkOf(index)];
            if (chunkY !== undefined) {
                boxes.current[index] = { y: chunkY + y, height };
                ascending.current = null;
            }
        },
        [],
    );

    const onChunkLayout = useCallback((chunk: number, y: number) => {
        if (chunkYs.current[chunk] === y) {
            return;
        }
        chunkYs.current[chunk] = y;
        // 块挪了位置：块内各行跟着重算，最多 LYRIC_CHUNK_SIZE 行
        const from = chunkStart(chunk);
        for (let i = from; i < from + LYRIC_CHUNK_SIZE; i += 1) {
            const inChunk = boxesInChunk.current[i];
            if (inChunk) {
                boxes.current[i] = { y: y + inChunk.y, height: inChunk.height };
            }
        }
        ascending.current = null;
    }, []);

    const lineBox = useCallback((index: number) => boxes.current[index], []);

    // 拖动中约每 32ms 一次：行底单调时按已测行坐标二分 O(log n)，重新测量中坐标新旧混合时退回线性
    const lineAt = useCallback(
        (y: number): number => {
            if (ascending.current?.count !== lineCount) {
                ascending.current = {
                    count: lineCount,
                    value: bottomsAscending(boxes.current, lineCount),
                };
            }
            return findLineAt(
                boxes.current,
                lineCount,
                y,
                ascending.current.value,
            );
        },
        [lineCount],
    );

    return { lineBox, lineAt, onLineLayout, onChunkLayout };
}

export { useLineLayouts };
