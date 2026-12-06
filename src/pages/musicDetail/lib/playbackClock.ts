/**
 * 播放位置外推（纯计算，在 UI 线程逐帧调用）
 *
 * 播放器约每 500ms 报一次位置，逐字高亮需要逐帧的位置：两次上报之间按「经过的时间 × 倍速」外推，
 * 新的上报到了再把误差收回来。小误差分摊到之后几帧里慢慢收、并且不让位置倒退（否则高亮会抖）；
 * 大误差（拖动进度条、切到别处）直接跳过去
 */

/** 外推的状态 */
interface ClockState {
    /** 估计的播放位置（秒） */
    position: number;
    /** 还没收完的误差（秒）：正 = 估计偏慢 */
    pending: number;
}

/** 估计与上报相差超过这么多（秒）就直接对齐，不再平滑 */
const SNAP_THRESHOLD = 0.35;

/** 误差的收敛时间常数（秒）：每帧收掉「帧时长 / 该值」的比例 */
const CORRECTION_TIME = 0.2;

/** 单帧最多按这么长（秒）外推：卡顿之后靠下一次上报校正，不一步跨太远 */
const MAX_FRAME_TIME = 1;

/**
 * 推进一帧
 *
 * @param previous 上一帧的状态
 * @param reported 最近一次上报的位置（秒）
 * @param fresh reported 是否为这一帧新到的；不是新的就只外推，不重复校正
 * @param elapsed 距上一帧的时长（秒）；刚开始跑的那一帧传 0
 * @param rate 播放倍速
 */
function advanceClock(
    previous: ClockState,
    reported: number,
    fresh: boolean,
    elapsed: number,
    rate: number,
): ClockState {
    'worklet';
    let { position, pending } = previous;
    // 上报值不是有限数（不该出现）：当它没来，照旧外推（NaN 过不了这个比较）
    if (fresh && Math.abs(reported) < Infinity) {
        const error = reported - position;
        if (Math.abs(error) > SNAP_THRESHOLD) {
            return { position: reported, pending: 0 };
        }
        pending = error;
    }
    const dt = elapsed > 0 ? Math.min(elapsed, MAX_FRAME_TIME) : 0;
    const advance = dt * (rate > 0 && rate < Infinity ? rate : 1);
    const correction = pending * Math.min(1, dt / CORRECTION_TIME);
    // 不倒退：估计偏快时最多原地等，等不完的留到后面的帧
    const step = Math.max(0, advance + correction);
    position += step;
    pending -= step - advance;
    return { position, pending };
}

export { advanceClock, CORRECTION_TIME, SNAP_THRESHOLD };
export type { ClockState };
