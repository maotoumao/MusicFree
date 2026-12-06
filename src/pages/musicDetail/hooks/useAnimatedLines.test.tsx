/**
 * 动画行随当前行的变化：附近几行常驻，失去当前行身份的行留到淡出走完才降成静态行
 */
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { FADE_OUT_LINGER_MS, useAnimatedLines } from './useAnimatedLines';

import type { LyricLine } from '@/types';

jest.mock('@/design', () => ({ duration: { base: 250 } }));

function makeLines(count: number): LyricLine[] {
    return Array.from({ length: count }, (_, i) => ({
        time: i,
        text: `第 ${i} 行`,
    }));
}

let renderer!: ReactTestRenderer;
let animated!: readonly number[];
let renders = 0;

function Probe({
    lines,
    activeIndex,
}: {
    lines: LyricLine[];
    activeIndex: number;
}) {
    animated = useAnimatedLines(lines, activeIndex);
    renders += 1;
    return null;
}

function mount(lines: LyricLine[], activeIndex: number) {
    act(() => {
        renderer = create(<Probe lines={lines} activeIndex={activeIndex} />);
    });
}

function update(lines: LyricLine[], activeIndex: number) {
    act(() =>
        renderer.update(<Probe lines={lines} activeIndex={activeIndex} />),
    );
}

function advance(ms: number) {
    act(() => {
        jest.advanceTimersByTime(ms);
    });
}

const lines = makeLines(300);

beforeEach(() => {
    jest.useFakeTimers();
    renders = 0;
});

afterEach(() => {
    act(() => renderer.unmount());
    jest.useRealTimers();
});

it('挂载：当前行前后各两行，不起定时器；淡出的保留时长盖过高亮过渡本身', () => {
    expect(FADE_OUT_LINGER_MS).toBeGreaterThan(250);
    mount(lines, 10);
    expect(animated).toEqual([8, 9, 10, 11, 12]);
    expect(jest.getTimerCount()).toBe(0);
});

it('没有当前行：没有动画行', () => {
    mount(lines, -1);
    expect(animated).toEqual([]);
});

it('顺序前进：窗口跟着挪一行', () => {
    mount(lines, 10);
    update(lines, 11);
    expect(animated).toEqual([9, 10, 11, 12, 13]);
});

it('跳转：原来的当前行在同一次提交里就留在动画行里，到期后才降级', () => {
    mount(lines, 10);
    update(lines, 200);
    expect(animated).toEqual([10, 198, 199, 200, 201, 202]);
    advance(FADE_OUT_LINGER_MS - 1);
    expect(animated).toEqual([10, 198, 199, 200, 201, 202]);
    advance(1);
    expect(animated).toEqual([198, 199, 200, 201, 202]);
    expect(jest.getTimerCount()).toBe(0);
});

it('跳到首行 / 末行', () => {
    mount(lines, 150);
    update(lines, 0);
    expect(animated).toEqual([0, 1, 2, 150]);
    update(lines, 299);
    expect(animated).toEqual([0, 150, 297, 298, 299]);
    advance(FADE_OUT_LINGER_MS);
    expect(animated).toEqual([297, 298, 299]);
});

it('快速连跳 A→B→C：A、B 各自留到自己的淡出走完', () => {
    mount(lines, 10);
    update(lines, 100);
    advance(100);
    update(lines, 200);
    expect(animated).toEqual([10, 100, 198, 199, 200, 201, 202]);
    // A 先到期
    advance(FADE_OUT_LINGER_MS - 100);
    expect(animated).toEqual([100, 198, 199, 200, 201, 202]);
    // B 晚 100ms
    advance(99);
    expect(animated).toEqual([100, 198, 199, 200, 201, 202]);
    advance(1);
    expect(animated).toEqual([198, 199, 200, 201, 202]);
});

it('A→B→A→C：A 第二次淡出从头计时，不被第一次的定时器提前撤掉', () => {
    mount(lines, 10);
    update(lines, 100);
    advance(FADE_OUT_LINGER_MS - 50);
    update(lines, 10);
    update(lines, 200);
    // 第一次的定时器本该在 50ms 后到期
    advance(50);
    expect(animated).toContain(10);
    advance(FADE_OUT_LINGER_MS - 51);
    expect(animated).toContain(10);
    advance(1);
    expect(animated).toEqual([198, 199, 200, 201, 202]);
});

it('当前行变成没有（退到首行之前）：原来的当前行照样留到淡出走完', () => {
    mount(lines, 0);
    update(lines, -1);
    expect(animated).toEqual([0]);
    advance(FADE_OUT_LINGER_MS);
    expect(animated).toEqual([]);
});

it('歌词原地换了一份：淡出中的行照常留到到期，不重新计时', () => {
    mount(lines, 10);
    update(lines, 200);
    advance(400);
    update(makeLines(300), 200);
    expect(animated).toEqual([10, 198, 199, 200, 201, 202]);
    expect(jest.getTimerCount()).toBe(1);
    advance(FADE_OUT_LINGER_MS - 401);
    expect(animated).toContain(10);
    advance(1);
    expect(animated).toEqual([198, 199, 200, 201, 202]);
});

it('同一次提交里换歌词 + 跳行：原来的当前行留到淡出走完', () => {
    mount(lines, 10);
    update(makeLines(300), 200);
    expect(animated).toEqual([10, 198, 199, 200, 201, 202]);
    advance(FADE_OUT_LINGER_MS - 1);
    expect(animated).toContain(10);
    advance(1);
    expect(animated).toEqual([198, 199, 200, 201, 202]);
    expect(jest.getTimerCount()).toBe(0);
});

it('新歌词更短：越界的淡出行丢掉，定时器撤掉', () => {
    mount(lines, 250);
    update(lines, 10);
    expect(jest.getTimerCount()).toBe(1);
    update(makeLines(100), 10);
    expect(animated).toEqual([8, 9, 10, 11, 12]);
    expect(jest.getTimerCount()).toBe(0);
});

it('卸载：清掉还没到期的定时器', () => {
    mount(lines, 10);
    update(lines, 100);
    update(lines, 200);
    expect(jest.getTimerCount()).toBe(2);
    act(() => renderer.unmount());
    expect(jest.getTimerCount()).toBe(0);
    // afterEach 还会再卸一次：重新挂一个给它
    mount(lines, 0);
});

it('动画行没变时返回同一个数组', () => {
    mount(lines, 10);
    const first = animated;
    update(lines, 10);
    expect(animated).toBe(first);
});

it('一次换行不引起多余的渲染：推导那一次 + 到期那一次', () => {
    mount(lines, 10);
    renders = 0;
    update(lines, 200);
    // 渲染期间改 state：React 丢弃这次、立刻按新 state 重跑一次
    expect(renders).toBe(2);
    advance(FADE_OUT_LINGER_MS);
    expect(renders).toBe(3);
});
