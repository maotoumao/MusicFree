/**
 * 音效入口行尾部显示的当前状态：已关闭（「原声」+「无」等组出关态链）/ 「均衡 · 音效 · 音量 +3 dB」，没选音效、没有音量提升时省掉那一段
 * 不可用（不支持的设备 / 安装包）或引擎还在探测时不给摘要——那不是一种「当前设置」，解释留给音效页自己
 *
 * 独立于音效页：设置页的入口行要它，而入口不该反过来依赖页面模块
 */
import {
    useAudioEffectActive,
    useAudioEffectAvailable,
    useCurrentEffectId,
    useEffectPresets,
    useEngineStatus,
    useEqPresetId,
    useEqPresets,
    useVolumeBoost,
} from '@/core/audioEffect';
import { useT } from '@/i18n';
import { formatVolumeBoost } from '@/widgets/audioEffect/volumeBoostFormat';
import { usePresetLabel } from '@/widgets/hooks/usePresetLabel';

export function useAudioEffectSummary(): string | undefined {
    const t = useT();
    const presetLabel = usePresetLabel();
    const available = useAudioEffectAvailable();
    const status = useEngineStatus();
    const active = useAudioEffectActive();
    const eqPresetId = useEqPresetId();
    const eqPresets = useEqPresets();
    // 只订阅选中的 id 与列表：拖旋钮时入口行不重渲染
    const effectId = useCurrentEffectId();
    const effectPresets = useEffectPresets();
    const volumeBoost = useVolumeBoost();
    if (!available || status !== 'ready') {
        return undefined;
    }
    if (!active) {
        return t('media.audioEffect.off');
    }
    const eqPreset = eqPresets.find(p => p.id === eqPresetId);
    const eqLabel = eqPreset
        ? presetLabel(eqPreset)
        : t('media.audioEffect.custom');
    const effect = effectPresets.find(p => p.id === effectId);
    const parts = [eqLabel];
    if (effect) parts.push(presetLabel(effect));
    if (volumeBoost > 0) {
        parts.push(
            t('volumeBoostRow.summary', {
                value: formatVolumeBoost(volumeBoost),
            }),
        );
    }
    return parts.join(' · ');
}
