/**
 * 歌词行分块（纯计算）：每 LYRIC_CHUNK_SIZE 行包进一个容器
 *
 * 所有行都真实挂载、真实测量；分块只是不让几千行挤在同一个父节点下——那样每次提交
 * （包括动画逐帧的提交）都要把全部子节点过一遍。分块后一次提交只碰「块的列表 + 变了的那一块」
 *
 * 传给每一块的值都按块裁剪成能直接比较的形态（数字、字符串、不相交就是 null），
 * 当前行变化时只有内容真变了的块重渲染
 */
import type { ClockedWindow } from './lyricTiming';

/**
 * 每块的行数
 *
 * 一次提交的开销约为「块数 + 块内行数」= n / 块大小 + 块大小，块大小取 √n 时最小。
 * 行数上限是 3000（√3000 ≈ 55），取 64：3000 行时 47 块 × 64 行；几百行的常见歌词也只有几块
 */
const LYRIC_CHUNK_SIZE = 64;

const NO_LINES: ReadonlySet<number> = new Set();

function chunkCount(lineCount: number): number {
    return Math.ceil(lineCount / LYRIC_CHUNK_SIZE);
}

/** 第 index 行在哪一块 */
function chunkOf(index: number): number {
    return Math.floor(index / LYRIC_CHUNK_SIZE);
}

/** 第 chunk 块首行的行号 */
function chunkStart(chunk: number): number {
    return chunk * LYRIC_CHUNK_SIZE;
}

/** 行号落在这一块里就原样返回，否则 -1 */
function indexInChunk(index: number, chunk: number): number {
    return index >= 0 && chunkOf(index) === chunk ? index : -1;
}

/** 时钟窗口与这一块有交集就原样返回，否则 null */
function windowInChunk(
    window: ClockedWindow | null,
    chunk: number,
): ClockedWindow | null {
    if (window === null || window.lines.length === 0) {
        return null;
    }
    const first = chunkOf(window.from);
    const last = chunkOf(window.from + window.lines.length - 1);
    return chunk >= first && chunk <= last ? window : null;
}

/**
 * 把动画行按块分组，每块一个字符串（行号升序、逗号分隔）；没有动画行的块不在结果里
 * 用字符串是为了让块的 props 按值比较：动画行没变的块拿到的是相等的值
 * @param animated 动画行行号，升序
 */
function animatedKeysByChunk(animated: readonly number[]): Map<number, string> {
    const keys = new Map<number, string>();
    for (const index of animated) {
        const chunk = chunkOf(index);
        const key = keys.get(chunk);
        keys.set(chunk, key === undefined ? `${index}` : `${key},${index}`);
    }
    return keys;
}

/** animatedKeysByChunk 的逆运算：一块的动画行行号 */
function parseAnimatedKey(key: string): ReadonlySet<number> {
    return key === '' ? NO_LINES : new Set(key.split(',').map(Number));
}

export {
    chunkCount,
    chunkOf,
    chunkStart,
    indexInChunk,
    animatedKeysByChunk,
    LYRIC_CHUNK_SIZE,
    parseAnimatedKey,
    windowInChunk,
};
