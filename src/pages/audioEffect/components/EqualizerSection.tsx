/**
 * 均衡器 tab 的内容：预设条（右侧「全部预设」与 ⋯ 菜单）→ 频响曲线 → 10 段推杆（含低 / 中 / 高标尺）
 * 导入的均衡预设（音效包里的）不是 10 段曲线，推杆拿不出它的真实形状：选中时推杆换成锁定说明
 * disabled = 总开关关着：整块降透明度、不可点；pointerEvents 挡不住读屏激活（选预设会顺带打开总开关），
 * 所以整块对读屏隐藏、选择回调也拦下，由页面顶部横幅说明并提供开启
 */
import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { audioEffect, useEqPresetId, useEqPresets } from '@/core/audioEffect';
import { layout, opacity, space } from '@/design';
import { useT } from '@/i18n';
import { usePresetLabel } from '@/widgets/hooks/usePresetLabel';
import { useShareExport } from '@/widgets/hooks/useShareExport';
import { showActionSheetPanel } from '@/widgets/overlays/ActionSheetPanel';
import { showEqPresetPanel } from '@/widgets/overlays/EqPresetPanel';

import { EqBandSliders } from './EqBandSliders';
import { EqCurve } from './EqCurve';
import { EqLockedCard } from './EqLockedCard';
import { EqPresetStrip } from './EqPresetStrip';

interface EqualizerSectionProps {
    /** 关闭态（总开关关着） */
    disabled?: boolean;
}

function selectEq(presetId: string | null): void {
    if (presetId === null) {
        audioEffect.selectEqCustom();
    } else {
        audioEffect.selectEqPreset(presetId);
    }
}

function EqualizerSection({ disabled = false }: EqualizerSectionProps) {
    const t = useT();
    const presetLabel = usePresetLabel();
    const presets = useEqPresets();
    const presetId = useEqPresetId();
    const share = useShareExport();
    const [activeBand, setActiveBand] = useState<number | null>(null);

    const selected = presets.find(p => p.id === presetId);
    const locked = selected !== undefined && !selected.builtin;
    const presetName = selected
        ? presetLabel(selected)
        : t('media.audioEffect.custom');
    const exportName = selected
        ? presetName
        : t('audioEffect.equalizer.customExportName');

    const select = (id: string | null) => {
        if (!disabled) {
            selectEq(id);
        }
    };
    // 以下回调传给 memo 的推杆列，须稳定引用
    const onDragStart = useCallback((index: number) => {
        setActiveBand(index);
    }, []);
    const onDragEnd = useCallback(() => {
        setActiveBand(null);
    }, []);
    const onDoubleTap = useCallback((index: number) => {
        audioEffect.commitEqBand(index, 0);
    }, []);

    const openMenu = () => {
        showActionSheetPanel({
            title: presetName,
            items: [
                {
                    icon: 'share-2',
                    label: t('audioEffect.equalizer.exportCurrent'),
                    value: '.mfeffect',
                    onPress: () =>
                        share(
                            () => audioEffect.exportEq(exportName),
                            exportName,
                        ),
                },
                {
                    icon: 'rotate-ccw',
                    label: t('audioEffect.equalizer.resetBands'),
                    separatorBefore: true,
                    onPress: () => audioEffect.resetEq(),
                },
            ],
        });
    };

    return (
        <View
            style={[styles.root, disabled && styles.disabled]}
            // Android 的父级 opacity 默认逐个子 View 乘 alpha：推杆 knob 跟着半透明，透出底下的 elevation 阴影和填充条。
            // 关闭态整块先离屏合成再整体变淡；此时内容静止，hardware texture 缓存住、不逐帧重画
            needsOffscreenAlphaCompositing={disabled}
            renderToHardwareTextureAndroid={disabled}
            pointerEvents={disabled ? 'none' : 'auto'}
            importantForAccessibility={
                disabled ? 'no-hide-descendants' : 'auto'
            }
            accessibilityElementsHidden={disabled}
        >
            <EqPresetStrip
                onSelect={select}
                onOpenAll={() => showEqPresetPanel({ onSelect: select })}
                onMore={openMenu}
            />
            <View style={styles.body}>
                <EqCurve activeBand={activeBand} />
                {locked ? (
                    <EqLockedCard
                        packName={selected.packName ?? ''}
                        onSwitchToCustom={() => select(null)}
                    />
                ) : (
                    <EqBandSliders
                        disabled={disabled}
                        onDragStart={onDragStart}
                        onDragEnd={onDragEnd}
                        onDragCancel={onDragEnd}
                        onDoubleTap={onDoubleTap}
                    />
                )}
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    // 撑满滚动区：推杆随可用高度伸展（见 EqBandSliders）
    root: {
        flexGrow: 1,
    },
    disabled: {
        opacity: opacity.disabled,
    },
    body: {
        flexGrow: 1,
        paddingHorizontal: layout.screenGutter,
        paddingTop: space.sm,
        paddingBottom: space.md,
        gap: space.md,
    },
});

export { EqualizerSection };
export type { EqualizerSectionProps };
