/**
 * ScrollView 只在内容比视口高时才可滚：放得下时不滚，免得和竖推杆抢手势
 * 始终是同一个 ScrollView（不按窗口高度换容器），旋转 / 分屏跨过阈值时内容不重挂，撤销历史不丢
 */
import { useCallback, useState } from 'react';
import { StyleSheet, type LayoutChangeEvent } from 'react-native';

interface ScrollWhenOverflow {
    scrollEnabled: boolean;
    onLayout: (e: LayoutChangeEvent) => void;
    onContentSizeChange: (width: number, height: number) => void;
}

function useScrollWhenOverflow(): ScrollWhenOverflow {
    const [viewport, setViewport] = useState(0);
    const [content, setContent] = useState(0);
    const onLayout = useCallback((e: LayoutChangeEvent) => {
        setViewport(e.nativeEvent.layout.height);
    }, []);
    const onContentSizeChange = useCallback((_: number, height: number) => {
        setContent(height);
    }, []);
    return {
        // 小于一根发丝线的差是布局取整，不算溢出
        scrollEnabled: content - viewport > StyleSheet.hairlineWidth,
        onLayout,
        onContentSizeChange,
    };
}

export { useScrollWhenOverflow };
