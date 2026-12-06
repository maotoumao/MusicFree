import {
    advanceClock,
    CORRECTION_TIME,
    SNAP_THRESHOLD,
    type ClockState,
} from './playbackClock';

const FRAME = 1 / 60;

/** 连跑若干帧，其间不再有新的上报 */
function run(
    state: ClockState,
    frames: number,
    rate = 1,
    reported = 0,
): ClockState {
    let current = state;
    for (let i = 0; i < frames; i += 1) {
        current = advanceClock(current, reported, false, FRAME, rate);
    }
    return current;
}

it('两次上报之间按经过的时间 × 倍速外推', () => {
    const start = { position: 10, pending: 0 };
    expect(run(start, 30).position).toBeCloseTo(10.5, 6);
    expect(run(start, 30, 2).position).toBeCloseTo(11, 6);
});

it('上报与估计一致：不产生修正', () => {
    const next = advanceClock({ position: 10, pending: 0 }, 10, true, FRAME, 1);
    expect(next.pending).toBe(0);
    expect(next.position).toBeCloseTo(10 + FRAME, 9);
});

it('小误差分摊到之后的帧里收敛，不一步跳过去', () => {
    // 估计比上报慢 0.1s
    const first = advanceClock(
        { position: 10, pending: 0 },
        10.1,
        true,
        FRAME,
        1,
    );
    // 第一帧只收一小部分
    expect(first.position - 10 - FRAME).toBeGreaterThan(0);
    expect(first.position - 10 - FRAME).toBeLessThan(0.02);
    // 一秒后基本收完：位置 ≈ 上报值 + 经过的时间
    const later = run(first, 60);
    expect(later.position).toBeCloseTo(10.1 + 61 * FRAME, 3);
    expect(Math.abs(later.pending)).toBeLessThan(1e-3);
});

it('估计偏快：原地等，位置不倒退', () => {
    // 快了 0.3s（阈值内）：头几帧要收的量比一帧走的还多，不夹住就会倒退
    let state = advanceClock({ position: 10, pending: 0 }, 9.7, true, FRAME, 1);
    expect(state.position).toBe(10);
    let previous = 10;
    for (let i = 0; i < 180; i += 1) {
        expect(state.position).toBeGreaterThanOrEqual(previous);
        previous = state.position;
        state = advanceClock(state, 9.7, false, FRAME, 1);
    }
    // 三秒后收敛到「上报值 + 经过的时间」
    expect(state.position).toBeCloseTo(9.7 + 181 * FRAME, 2);
});

it('误差超过阈值（拖动进度条）：直接对齐', () => {
    const forward = advanceClock(
        { position: 10, pending: 0.05 },
        10 + SNAP_THRESHOLD + 0.01,
        true,
        FRAME,
        1,
    );
    expect(forward).toEqual({
        position: 10 + SNAP_THRESHOLD + 0.01,
        pending: 0,
    });
    const backward = advanceClock(
        { position: 60, pending: 0 },
        5,
        true,
        FRAME,
        1,
    );
    expect(backward).toEqual({ position: 5, pending: 0 });
});

it('同一次上报不重复校正（fresh 为 false 时只外推）', () => {
    const next = advanceClock(
        { position: 10, pending: 0 },
        99,
        false,
        FRAME,
        1,
    );
    expect(next.position).toBeCloseTo(10 + FRAME, 9);
});

it('刚开始跑的那一帧（时长 0）：位置不动，只记下误差', () => {
    const next = advanceClock({ position: 10, pending: 0 }, 10.1, true, 0, 1);
    expect(next.position).toBe(10);
    expect(next.pending).toBeCloseTo(0.1, 9);
});

it('输入异常不产生 NaN：负时长 / 非有限倍速 / 非有限上报', () => {
    const start = { position: 10, pending: 0 };
    expect(advanceClock(start, 10, false, -1, 1).position).toBe(10);
    expect(advanceClock(start, 10, false, NaN, 1).position).toBe(10);
    expect(advanceClock(start, 10, false, FRAME, NaN).position).toBeCloseTo(
        10 + FRAME,
        9,
    );
    expect(advanceClock(start, 10, false, FRAME, 0).position).toBeCloseTo(
        10 + FRAME,
        9,
    );
    const odd = advanceClock(start, NaN, true, FRAME, 1);
    expect(odd.position).toBeCloseTo(10 + FRAME, 9);
    expect(odd.pending).toBe(0);
});

it('长时间卡顿后的一帧：一次修正不超过全部误差', () => {
    const next = advanceClock(
        { position: 10, pending: 0 },
        10.2,
        true,
        CORRECTION_TIME * 3,
        1,
    );
    expect(next.pending).toBeCloseTo(0, 9);
    expect(next.position).toBeCloseTo(10.2 + CORRECTION_TIME * 3, 9);
});
