/**
 * 行坐标 = 块的位置 + 行在块内的位置；两种布局回调谁先到结果都一样
 */
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { LYRIC_CHUNK_SIZE } from '../lib/lyricChunks';

import { useLineLayouts } from './useLineLayouts';

const SIZE = LYRIC_CHUNK_SIZE;

let renderer!: ReactTestRenderer;
let book!: ReturnType<typeof useLineLayouts>;

function Probe({ lineCount }: { lineCount: number }) {
    book = useLineLayouts(lineCount);
    return null;
}

function mount(lineCount: number) {
    act(() => {
        renderer = create(<Probe lineCount={lineCount} />);
    });
}

afterEach(() => {
    act(() => renderer.unmount());
});

it('块先到、行后到：行的坐标 = 块 y + 块内 y', () => {
    mount(SIZE * 2);
    book.onChunkLayout(1, 5000);
    book.onLineLayout(SIZE + 2, 96, 48);
    expect(book.lineBox(SIZE + 2)).toEqual({ y: 5096, height: 48 });
});

it('行先到、块后到：块的位置知道之前不给坐标，之后补上', () => {
    mount(SIZE * 2);
    book.onLineLayout(SIZE + 2, 96, 48);
    expect(book.lineBox(SIZE + 2)).toBeUndefined();
    book.onChunkLayout(1, 5000);
    expect(book.lineBox(SIZE + 2)).toEqual({ y: 5096, height: 48 });
});

it('块挪了位置（前面的行变高）：块内各行跟着重算，别的块不动', () => {
    mount(SIZE * 2);
    book.onChunkLayout(0, 300);
    book.onChunkLayout(1, 3372);
    book.onLineLayout(0, 0, 48);
    book.onLineLayout(SIZE, 0, 48);
    book.onLineLayout(SIZE + 1, 48, 72);
    book.onChunkLayout(1, 4000);
    expect(book.lineBox(0)).toEqual({ y: 300, height: 48 });
    expect(book.lineBox(SIZE)).toEqual({ y: 4000, height: 48 });
    expect(book.lineBox(SIZE + 1)).toEqual({ y: 4048, height: 72 });
});

it('行在块内的位置变了（切译文）：按已知的块位置重新合成', () => {
    mount(SIZE);
    book.onChunkLayout(0, 300);
    book.onLineLayout(1, 48, 48);
    book.onLineLayout(1, 72, 72);
    expect(book.lineBox(1)).toEqual({ y: 372, height: 72 });
});

it('块首的背景行块内 y 为负（负的上外距）：照常相加', () => {
    mount(SIZE * 2);
    book.onChunkLayout(1, 3372);
    book.onLineLayout(SIZE, -8, 36);
    expect(book.lineBox(SIZE)).toEqual({ y: 3364, height: 36 });
});

it('lineAt：按合成后的内容坐标定位，跨块也对', () => {
    mount(SIZE * 2);
    // 两块各 SIZE 行、每行高 40，上方留 300 的空白
    book.onChunkLayout(0, 300);
    book.onChunkLayout(1, 300 + SIZE * 40);
    for (let i = 0; i < SIZE * 2; i += 1) {
        book.onLineLayout(i, (i % SIZE) * 40, 40);
    }
    expect(book.lineAt(0)).toBe(0);
    expect(book.lineAt(300 + 40 * 5 + 1)).toBe(5);
    expect(book.lineAt(300 + 40 * (SIZE + 3) + 1)).toBe(SIZE + 3);
    expect(book.lineAt(1e9)).toBe(SIZE * 2 - 1);
});

it('lineAt：坐标更新后不沿用旧的单调性结论', () => {
    mount(3);
    book.onChunkLayout(0, 0);
    book.onLineLayout(0, 0, 40);
    book.onLineLayout(1, 40, 40);
    book.onLineLayout(2, 80, 40);
    expect(book.lineAt(100)).toBe(2);
    // 重新测量中：第 0 行已经是新高度、后两行还是旧坐标（行底不再单调）
    book.onLineLayout(0, 0, 200);
    expect(book.lineAt(100)).toBe(0);
    book.onLineLayout(1, 200, 40);
    book.onLineLayout(2, 240, 40);
    expect(book.lineAt(210)).toBe(1);
});

it('lineAt：块挪了位置也作废旧的单调性结论', () => {
    mount(SIZE * 5);
    for (let chunk = 0; chunk < 5; chunk += 1) {
        book.onChunkLayout(chunk, chunk * SIZE * 10);
    }
    for (let i = 0; i < SIZE * 5; i += 1) {
        book.onLineLayout(i, (i % SIZE) * 10, 10);
    }
    expect(book.lineAt(SIZE * 10 + 65)).toBe(SIZE + 6);
    // 重新测量中：第 1 块已经报了新位置、后面的块还没跟上（行底不再单调，二分会找错）
    book.onChunkLayout(1, 5000);
    expect(book.lineAt(3500)).toBe(SIZE);
});

it('lineAt：行数变了按新的行数找', () => {
    mount(3);
    book.onChunkLayout(0, 0);
    for (let i = 0; i < 3; i += 1) {
        book.onLineLayout(i, i * 40, 40);
    }
    expect(book.lineAt(1e9)).toBe(2);
    act(() => renderer.update(<Probe lineCount={2} />));
    expect(book.lineAt(1e9)).toBe(1);
});

it('回调引用稳定：重渲染不换（行组件的 memo 靠它）', () => {
    mount(10);
    const first = book;
    act(() => renderer.update(<Probe lineCount={10} />));
    expect(book.onLineLayout).toBe(first.onLineLayout);
    expect(book.onChunkLayout).toBe(first.onChunkLayout);
    expect(book.lineBox).toBe(first.lineBox);
    expect(book.lineAt).toBe(first.lineAt);
});

it('3000 行逐行上报：每次都是常数开销（不随行数变慢）', () => {
    mount(3000);
    const started = Date.now();
    for (let chunk = 0; chunk * SIZE < 3000; chunk += 1) {
        book.onChunkLayout(chunk, chunk * SIZE * 40);
    }
    for (let round = 0; round < 20; round += 1) {
        for (let i = 0; i < 3000; i += 1) {
            book.onLineLayout(i, (i % SIZE) * 40 + round, 40);
        }
    }
    expect(book.lineBox(2999)).toEqual({
        y: 2999 * 40 + 19,
        height: 40,
    });
    // 6 万次上报；O(n) 一次的实现要几亿次操作
    expect(Date.now() - started).toBeLessThan(2000);
});
