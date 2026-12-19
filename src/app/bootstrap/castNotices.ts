/**
 * 投放失败 / 意外断开的提示：面板开着时面板顶部自己显示红条，这里只在面板关着且 App 在前台时弹 toast
 * core 不碰 toast 与文案，故放在 app 层
 */
import { AppState } from 'react-native';

import { showToast } from '@/components/overlay';
import { cast } from '@/core/cast';
import { castProblemText } from '@/widgets/cast/castProblemText';

/** 启动时订阅一次，随进程存活 */
export function subscribeCastNotices(): void {
    cast.subscribeProblem((problem, panelOpen) => {
        // 后台弹的 toast 会暂停计时、回前台才显示成过期提示；原因留在面板红条里
        if (!panelOpen && AppState.currentState === 'active') {
            showToast(castProblemText(problem), { type: 'error' });
        }
    });
}
