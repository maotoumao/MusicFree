import { useCallback, useRef, useSyncExternalStore } from 'react';
import { Dimensions, type LayoutChangeEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { fullWidthGridColumnsFor } from './useGridColumns';

/**
 * 满幅网格页的列数（反应式）
 *
 * 把返回的 onLayout 挂到网格容器上（须稳定挂载，不随加载 / 空态分支卸载）。
 * 有实测宽就一律按实测宽加列，未量到时按「窗口宽 − 左右安全区」估；尺寸类与朝向看当前窗口。
 * 窗口事件先于容器回报时，可能有一帧按旧实测宽排列，容器回报后即校正。
 * 只在算出的列数变化时重渲：同列数的实测回报、窗口变化都不触发渲染
 */
export function useFullWidthGridColumns(
    idealItemWidth: number,
    minColumns = 2,
): { columns: number; onLayout: (event: LayoutChangeEvent) => void } {
    const { left, right } = useSafeAreaInsets();
    const measuredWidth = useRef<number | undefined>(undefined);
    const layoutListeners = useRef(new Set<() => void>());

    const subscribe = useCallback((onChange: () => void) => {
        const listeners = layoutListeners.current;
        const subscription = Dimensions.addEventListener('change', onChange);
        listeners.add(onChange);
        return () => {
            subscription.remove();
            listeners.delete(onChange);
        };
    }, []);
    const getSnapshot = useCallback(() => {
        const { width, height } = Dimensions.get('window');
        return fullWidthGridColumnsFor(
            measuredWidth.current ?? width - left - right,
            width,
            height,
            idealItemWidth,
            minColumns,
        );
    }, [left, right, idealItemWidth, minColumns]);
    const columns = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

    const onLayout = useCallback((event: LayoutChangeEvent) => {
        measuredWidth.current = event.nativeEvent.layout.width;
        // 通知后由 useSyncExternalStore 比较列数，相同则不渲染
        layoutListeners.current.forEach(listener => listener());
    }, []);

    return { columns, onLayout };
}
