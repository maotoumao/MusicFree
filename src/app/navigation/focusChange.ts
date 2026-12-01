import type { NavigationState, PartialState } from '@react-navigation/native';

type AnyNavigationState =
    | NavigationState
    | PartialState<NavigationState>
    | undefined;

/**
 * 焦点签名：从根沿焦点路由逐层往下的 route key 链，抽屉层再带上开合态
 * 只移除 / 改动非焦点路由（如后台把失焦的编辑页移出栈）时签名不变；切屏、抽屉开合时签名变化
 */
function focusSignature(state: AnyNavigationState): string {
    const parts: string[] = [];
    let node = state;
    while (node && node.routes.length > 0) {
        const index = node.index ?? node.routes.length - 1;
        const route = node.routes[index];
        if (!route) {
            break;
        }
        const drawerOpen =
            node.type === 'drawer' &&
            (node.history ?? []).some(
                entry =>
                    typeof entry === 'object' &&
                    entry !== null &&
                    'type' in entry &&
                    entry.type === 'drawer' &&
                    'status' in entry &&
                    entry.status === 'open',
            );
        const id = route.key ?? route.name;
        parts.push(drawerOpen ? `${id}+drawer` : id);
        node = route.state;
    }
    return parts.join('/');
}

/**
 * 导航状态变化过滤器：只有焦点签名变了才回调（切屏 / 抽屉开合）
 * 先用 sync 记下就绪时的初始状态；未同步过时首次变化一律视为焦点变化
 * 同 key 换 params（如栈顶已是正在播放页时再 navigate 过去）不算焦点变化：外部入口换歌须自行清场
 */
function createFocusChangeFilter(onFocusChange: () => void): {
    sync: (state: AnyNavigationState) => void;
    onStateChange: (state: AnyNavigationState) => void;
} {
    let last: string | undefined;
    return {
        sync: state => {
            last = focusSignature(state);
        },
        onStateChange: state => {
            const next = focusSignature(state);
            if (next !== last) {
                last = next;
                onFocusChange();
            }
        },
    };
}

export { createFocusChangeFilter };
