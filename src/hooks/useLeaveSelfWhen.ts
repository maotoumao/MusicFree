import {
    StackActions,
    useNavigation,
    useRoute,
} from '@react-navigation/native';
import { useEffect, useRef } from 'react';

/**
 * 条件成立后把**本页自身**移出所在栈，一次性
 *
 * 显式 source（本页 route.key）+ target（所在栈的 state key）的 pop：本页已失焦（上面又压了页）时
 * 只移除本页、不误弹栈顶别的页；无 target 的 goBack 做不到这一点。
 * 放在 effect 里派发：触发它的那次状态变化（如写库引起的下层重渲）先单独提交，pop 落在下一次提交。
 * 派发后置位，navigation 对象更换导致 effect 重跑也不会二次派发
 */
function useLeaveSelfWhen(ready: boolean): void {
    const navigation = useNavigation();
    const { key: routeKey } = useRoute();
    const dispatchedRef = useRef(false);
    useEffect(() => {
        if (!ready || dispatchedRef.current) {
            return;
        }
        dispatchedRef.current = true;
        navigation.dispatch({
            ...StackActions.pop(),
            source: routeKey,
            target: navigation.getState()?.key,
        });
    }, [ready, navigation, routeKey]);
}

export { useLeaveSelfWhen };
