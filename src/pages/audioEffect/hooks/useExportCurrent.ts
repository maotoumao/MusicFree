/**
 * 顶栏「导出当前预设」：均衡器 tab 导出当前均衡（自定义也能导），音效 tab 导出当前音效（选「无」时没有）；
 * 音效包 tab 不给（包在列表里各自导出）
 */
import {
    audioEffect,
    useCurrentEffectId,
    useEffectPresets,
    useEqPresetId,
    useEqPresets,
} from '@/core/audioEffect';
import { useT } from '@/i18n';
import { usePresetLabel } from '@/widgets/hooks/usePresetLabel';
import { useShareExport } from '@/widgets/hooks/useShareExport';

import type { AudioEffectTab } from './useAudioEffectTab';
import type { AppBarIconAction } from '@/components/layout/AppBar';

function useExportCurrent(tab: AudioEffectTab): AppBarIconAction | undefined {
    const t = useT();
    const presetLabel = usePresetLabel();
    const share = useShareExport();
    const eqPresetId = useEqPresetId();
    const eqPresets = useEqPresets();
    // 只订阅选中的 id 与列表：拖旋钮时顶栏不重渲染
    const effectId = useCurrentEffectId();
    const effectPresets = useEffectPresets();

    if (tab === 'equalizer') {
        const selected = eqPresets.find(p => p.id === eqPresetId);
        const name = selected
            ? presetLabel(selected)
            : t('audioEffect.equalizer.customExportName');
        return {
            icon: 'share-2',
            label: t('audioEffect.a11y.exportCurrentEq'),
            onPress: () => share(() => audioEffect.exportEq(name), name),
        };
    }
    const effect =
        tab === 'effect'
            ? effectPresets.find(p => p.id === effectId)
            : undefined;
    if (!effect) {
        return undefined;
    }
    const name = presetLabel(effect);
    return {
        icon: 'share-2',
        label: t('audioEffect.a11y.exportCurrentEffect'),
        onPress: () =>
            share(() => audioEffect.exportPreset(effect.id, name), name),
    };
}

export { useExportCurrent };
