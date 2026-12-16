/**
 * 播放页的「音效」入口：引擎可用时弹快捷面板；不可用（未授权 / 缺组件）或还在探测时直接进音效设置页，由页面解释
 * 封面工具行与短窗口的工具菜单共用，两处行为一致
 */
import { useCallback } from 'react';

import { useEngineStatus } from '@/core/audioEffect';
import { navigationRef } from '@/infra/navigation';
import { showAudioEffectQuickPanel } from '@/widgets/overlays/AudioEffectQuickPanel';

function useOpenAudioEffect(): () => void {
    const status = useEngineStatus();
    return useCallback(() => {
        if (status === 'ready') {
            showAudioEffectQuickPanel();
        } else {
            navigationRef.navigate('AudioEffect');
        }
    }, [status]);
}

export { useOpenAudioEffect };
