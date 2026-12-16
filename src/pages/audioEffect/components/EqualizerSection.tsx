/**
 * 均衡器 tab 的内容：预设条 → 频响曲线 → 10 段推杆（含低 / 中 / 高标尺）→ 工具行（撤销 / 按住对比 / ⋯）
 * 导入的均衡预设（音效包里的）不是 10 段曲线，推杆拿不出它的真实形状：选中时推杆换成锁定说明
 * 撤销历史由页面持有、经 history 传入（本组件在平板旋转时会重挂），只在页面停留期间有效；
 * 按住对比只旁路预览、不落库也不记撤销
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

import { useEqCompare } from '../hooks/useEqCompare';

import { EqBandSliders } from './EqBandSliders';
import { EqCurve } from './EqCurve';
import { EqLockedCard } from './EqLockedCard';
import { EqPresetStrip } from './EqPresetStrip';
import { EqToolbar } from './EqToolbar';

import type { EqHistory } from '../hooks/useEqHistory';

interface EqualizerSectionProps {
    /** 撤销历史（页面的 useEqHistory） */
    history: EqHistory;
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

function EqualizerSection({
    history,
    disabled = false,
}: EqualizerSectionProps) {
    const t = useT();
    const presetLabel = usePresetLabel();
    const presets = useEqPresets();
    const presetId = useEqPresetId();
    const share = useShareExport();
    const compare = useEqCompare(!disabled);
    const [activeBand, setActiveBand] = useState<number | null>(null);

    const selected = presets.find(p => p.id === presetId);
    const locked = selected !== undefined && !selected.builtin;
    const presetName = selected
        ? presetLabel(selected)
        : t('media.audioEffect.custom');
    const exportName = selected
        ? presetName
        : t('audioEffect.equalizer.customExportName');

    const { record, beginGesture, endGesture, cancelGesture } = history;
    const stopCompare = compare.stop;
    const select = useCallback(
        (id: string | null) => {
            if (!disabled) {
                record(() => selectEq(id));
            }
        },
        [record, disabled],
    );
    // 以下回调传给 memo 的推杆列，须稳定引用
    const onDragStart = useCallback(
        (index: number) => {
            stopCompare();
            beginGesture();
            setActiveBand(index);
        },
        [stopCompare, beginGesture],
    );
    const onDragEnd = useCallback(() => {
        endGesture();
        setActiveBand(null);
    }, [endGesture]);
    const onDragCancel = useCallback(() => {
        cancelGesture();
        setActiveBand(null);
    }, [cancelGesture]);
    const onDoubleTap = useCallback(
        (index: number) => {
            stopCompare();
            record(() => audioEffect.commitEqBand(index, 0));
        },
        [stopCompare, record],
    );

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
                    onPress: () => record(() => audioEffect.resetEq()),
                },
            ],
        });
    };

    const pausedStyle = compare.comparing ? styles.paused : null;
    return (
        <View
            style={disabled ? styles.disabled : null}
            pointerEvents={disabled ? 'none' : 'auto'}
            importantForAccessibility={
                disabled ? 'no-hide-descendants' : 'auto'
            }
            accessibilityElementsHidden={disabled}
        >
            <EqPresetStrip
                onSelect={select}
                onOpenAll={() => showEqPresetPanel({ onSelect: select })}
            />
            <View style={styles.body}>
                <EqCurve activeBand={activeBand} paused={compare.comparing} />
                <View style={pausedStyle}>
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
                            onDragCancel={onDragCancel}
                            onDoubleTap={onDoubleTap}
                        />
                    )}
                </View>
                <EqToolbar
                    canUndo={history.canUndo}
                    onUndo={history.undo}
                    comparing={compare.comparing}
                    onCompareStart={compare.start}
                    onCompareEnd={compare.stop}
                    onMore={openMenu}
                />
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    disabled: {
        opacity: opacity.disabled,
    },
    // 按住对比时推杆变淡（视觉稿 0.25，就近用 disabled 档）
    paused: {
        opacity: opacity.disabled,
    },
    body: {
        paddingHorizontal: layout.screenGutter,
        paddingTop: space.sm,
        gap: space.md,
    },
});

export { EqualizerSection };
export type { EqualizerSectionProps };
