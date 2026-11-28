/**
 * 单个 overlay 实例的渲染错误边界：内容抛错只废掉这一层，不波及导航树与其它 overlay
 * 捕获后渲染空、交 onCatch 关掉该实例并上报（上报走注入：本层是纯 UI、不碰 core）
 */
import { Component, type ErrorInfo, type ReactNode } from 'react';

interface OverlayErrorBoundaryProps {
    /** 捕获后调用一次：关闭出错实例 + 上报；自身抛错被吞，不连累边界 */
    onCatch: (error: unknown, componentStack: string | undefined) => void;
    children: ReactNode;
}

interface OverlayErrorBoundaryState {
    failed: boolean;
}

class OverlayErrorBoundary extends Component<
    OverlayErrorBoundaryProps,
    OverlayErrorBoundaryState
> {
    override state: OverlayErrorBoundaryState = { failed: false };

    static getDerivedStateFromError(): OverlayErrorBoundaryState {
        return { failed: true };
    }

    override componentDidCatch(error: unknown, info: ErrorInfo): void {
        try {
            this.props.onCatch(error, info.componentStack ?? undefined);
        } catch {
            // 善后失败不再上抛：边界自己崩会把错误升级到整棵树
        }
    }

    override render(): ReactNode {
        return this.state.failed ? null : this.props.children;
    }
}

export { OverlayErrorBoundary };
