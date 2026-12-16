/**
 * 「按住对比」：按住时在预览里旁路均衡器（core 的 previewEqBypass，不落库、不记撤销），松手恢复
 * 松手之外，页面失焦、App 进后台、组件卸载、不可用（总开关关掉）时也结束；开始拖推杆由调用方调 stop
 * comparing 以 core 的旁路状态为准：按住期间别处落库（如快捷面板改了选择）清掉旁路时，按钮跟着复原
 */
import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { audioEffect, useEqBypassed } from '@/core/audioEffect';

interface EqCompare {
    comparing: boolean;
    start: () => void;
    stop: () => void;
}

function useEqCompare(available: boolean): EqCompare {
    const [pressed, setPressed] = useState(false);
    const bypassed = useEqBypassed();

    const stop = useCallback(() => {
        audioEffect.previewEqBypass(false);
        setPressed(false);
    }, []);

    const start = useCallback(() => {
        if (!available) {
            return;
        }
        audioEffect.previewEqBypass(true);
        setPressed(true);
    }, [available]);

    // 清理函数在失焦与卸载时都会跑
    useFocusEffect(useCallback(() => stop, [stop]));

    useEffect(() => {
        const sub = AppState.addEventListener('change', state => {
            if (state !== 'active') {
                stop();
            }
        });
        return () => sub.remove();
    }, [stop]);

    useEffect(() => {
        if (!available) {
            stop();
        }
    }, [available, stop]);

    return { comparing: pressed && bypassed, start, stop };
}

export { useEqCompare };
