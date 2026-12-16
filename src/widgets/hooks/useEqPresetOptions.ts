/**
 * 均衡预设的可选项（预设条与全部预设网格共用，两处顺序必须一致）
 * 顺序：原声、自定义、其余内置预设、音效包里的均衡预设；包内预设只写预设名，不带包名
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
    // 十来项，每次渲染现算即可
    const options: EqPresetOption[] = presets.map(p => ({
        presetId: p.id,
        label: presetLabel(p),
    }));
    // 原声（平直）排在自定义前面；没有原声时（findIndex 为 -1）自定义排第一
    const flatIndex = options.findIndex(o => o.presetId === FLAT_EQ_PRESET_ID);
    options.splice(flatIndex + 1, 0, {
        presetId: null,
        label: t('media.audioEffect.custom'),
    });
    return options;
}

export { useEqPresetOptions };
export type { EqPresetOption };
