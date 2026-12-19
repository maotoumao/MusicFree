/**
 * 投放按钮：播放详情页顶栏与迷你播放条共用。投放中图标换成强调色，连接中显示转圈；点开设备面板
 * 非 Android（不支持投放）不渲染
 */
import { memo } from 'react';

import { IconButton } from '@/components/ui/IconButton';
import { cast, useCastState } from '@/core/cast';
import { useT } from '@/i18n';
import { showCastDevicePanel } from '@/widgets/overlays/CastDevicePanel';

import type { Colors } from '@/design';

interface CastButtonProps {
    /** 未投放时的图标色 */
    tone: keyof Colors;
    /** 投放中的图标色 */
    activeTone: keyof Colors;
    /** 只在投放（含连接中）时出现：迷你播放条用 */
    onlyWhenActive?: boolean;
}

function openPanel() {
    showCastDevicePanel();
}

export const CastButton = memo(function CastButtonBase({
    tone,
    activeTone,
    onlyWhenActive = false,
}: CastButtonProps) {
    const t = useT();
    const { phase, target } = useCastState();
    if (!cast.available) {
        return null;
    }
    const active = phase !== 'idle' && target !== null;
    if (onlyWhenActive && !active) {
        return null;
    }
    return (
        <IconButton
            icon="cast"
            tone={active ? activeTone : tone}
            busy={phase === 'connecting'}
            accessibilityLabel={
                active
                    ? t('cast.manage', { name: target.name })
                    : t('cast.entry')
            }
            onPress={openPanel}
        />
    );
});
