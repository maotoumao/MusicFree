/**
 * 均衡预设的可选项（预设条与全部预设网格共用，两处顺序必须一致）
 * 顺序：原声、其余内置预设、音效包里的均衡预设、自定义（最后）；包内预设只写预设名，不带包名
 */
import { FLAT_EQ_PRESET_ID, useEqPresets } from '@/core/audioEffect';
import { useT } from '@/i18n';

import { usePresetLabel } from './usePresetLabel';

interface EqPresetOption {
    /** 预设完整 id；null = 自定义 */
    presetId: string | null;
    label: string;
}

function useEqPresetOptions(): readonly EqPresetOption[] {
    const t = useT();
    const presetLabel = usePresetLabel();
    const presets = useEqPresets();
    // 十来项，每次渲染现算即可；目录里内置在前、音效包在后，只需把原声提到最前
    const flat = presets.filter(p => p.id === FLAT_EQ_PRESET_ID);
    const rest = presets.filter(p => p.id !== FLAT_EQ_PRESET_ID);
    return [
        ...[...flat, ...rest].map(p => ({
            presetId: p.id,
            label: presetLabel(p),
        })),
        { presetId: null, label: t('media.audioEffect.custom') },
    ];
}

export { useEqPresetOptions };
export type { EqPresetOption };
