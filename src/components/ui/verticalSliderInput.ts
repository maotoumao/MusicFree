/**
 * 竖向滑杆的输入配置：手势激活距离与读屏动作
 * - 给了双击回调时 pan 要先移动一小段才激活：真机静止点按常带几 dp 抖动，pan 从 0 起拖会抢在双击判定之前激活，
 *   双击归零就触发不了；没给双击回调的普通滑杆仍从 0 起拖
 * - 读屏增减一步走完整的「开始 → 提交」，消费方的撤销 / 手势记账与拖动一致；给了双击回调时多一个 activate（读屏的双击）
 */
import { space } from '@/design';

import type { AccessibilityActionInfo } from 'react-native';

interface SliderA11yHandlers {
    onChangeStart?: () => void;
    onChangeEnd?: (value: number) => void;
    onDoubleTap?: () => void;
}

/** 有双击回调时 pan 的激活距离（dp）：盖过点按抖动，仍在点按的 maxDistance 之内 */
const DOUBLE_TAP_PAN_SLOP = space.sm;

const ADJUST_ACTIONS: AccessibilityActionInfo[] = [
    { name: 'increment' },
    { name: 'decrement' },
];
const ADJUST_AND_ACTIVATE_ACTIONS: AccessibilityActionInfo[] = [
    ...ADJUST_ACTIONS,
    { name: 'activate' },
];

function panMinDistance(hasDoubleTap: boolean): number {
    return hasDoubleTap ? DOUBLE_TAP_PAN_SLOP : 0;
}

function sliderA11yActions(hasDoubleTap: boolean): AccessibilityActionInfo[] {
    return hasDoubleTap ? ADJUST_AND_ACTIVATE_ACTIONS : ADJUST_ACTIONS;
}

/**
 * 执行一个读屏动作
 * @param nextValue 按方向（+1 增 / −1 减）给出下一步的值（已吸附、钳制）
 */
function runSliderA11yAction(
    actionName: string,
    nextValue: (direction: 1 | -1) => number,
    handlers: SliderA11yHandlers,
): void {
    if (actionName === 'activate') {
        handlers.onDoubleTap?.();
        return;
    }
    if (actionName !== 'increment' && actionName !== 'decrement') {
        return;
    }
    const value = nextValue(actionName === 'increment' ? 1 : -1);
    handlers.onChangeStart?.();
    handlers.onChangeEnd?.(value);
}

export { panMinDistance, runSliderA11yAction, sliderA11yActions };
