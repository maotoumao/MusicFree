/**
 * 均衡器撤销：每次改动前记下均衡选择的快照，撤销时 restoreEq 回去
 * 最多 50 步，只在内存里，随组件卸载清空；改动前后一样（如点已选中的预设）不记
 * 由音效页组件持有：均衡器 tab 在平板旋转时会随 PaperPane 结构变化重挂，历史不能跟着它走
 * 拖动：开始时记下快照，松手时才入栈（取消的拖动不记）
 * 页面失焦（跳到别的页面）时清空：离开期间可能在快捷面板里改了选择，旧快照撤回去会覆盖它；页内切 tab 不失焦，历史保留
 */
import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useRef, useState } from 'react';

import { audioEffect } from '@/core/audioEffect';

import type { EqState } from '@/core/audioEffect';

interface EqHistory {
    canUndo: boolean;
    /** 执行一次均衡改动并记一步 */
    record: (change: () => void) => void;
    /** 拖动开始：记下快照，等松手再入栈 */
    beginGesture: () => void;
    /** 拖动松手：与开始时不同就入栈 */
    endGesture: () => void;
    /** 拖动被取消：丢掉开始时的快照 */
    cancelGesture: () => void;
    undo: () => void;
}

const MAX_STEPS = 50;

function sameEq(a: EqState, b: EqState): boolean {
    return JSON.stringify(a) === JSON.stringify(b);
}

function useEqHistory(): EqHistory {
    const steps = useRef<EqState[]>([]);
    const pending = useRef<EqState | null>(null);
    const [canUndo, setCanUndo] = useState(false);

    const push = useCallback((before: EqState) => {
        if (sameEq(before, audioEffect.getEqSnapshot())) {
            return;
        }
        steps.current.push(before);
        if (steps.current.length > MAX_STEPS) {
            steps.current.shift();
        }
        setCanUndo(true);
    }, []);

    const record = useCallback(
        (change: () => void) => {
            const before = audioEffect.getEqSnapshot();
            change();
            push(before);
        },
        [push],
    );

    const beginGesture = useCallback(() => {
        pending.current = audioEffect.getEqSnapshot();
    }, []);

    const endGesture = useCallback(() => {
        const before = pending.current;
        pending.current = null;
        if (before) {
            push(before);
        }
    }, [push]);

    const cancelGesture = useCallback(() => {
        pending.current = null;
    }, []);

    const clear = useCallback(() => {
        steps.current = [];
        pending.current = null;
        setCanUndo(false);
    }, []);
    // 清理函数在失焦与卸载时都会跑
    useFocusEffect(useCallback(() => clear, [clear]));

    const undo = useCallback(() => {
        const before = steps.current.pop();
        if (before) {
            audioEffect.restoreEq(before);
        }
        setCanUndo(steps.current.length > 0);
    }, []);

    return { canUndo, record, beginGesture, endGesture, cancelGesture, undo };
}

export { useEqHistory };
export type { EqHistory };
