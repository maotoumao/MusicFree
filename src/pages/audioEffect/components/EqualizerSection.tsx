/**
 * 均衡器分区：预设单选（「自定义」常驻首位，内置在前、音效包在后）+ 频响曲线 + 10 段滑块 + 重置 / 导出
 * 音效包里的均衡预设不是 10 段曲线，滑块拿不出它的真实形状：选中时隐藏滑块，只画曲线并提示切回自定义
 * 总开关关着时整块降透明度但仍可操作——拖动 / 选预设会由 core 自动打开总开关
 */
import { ScrollView, StyleSheet, View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Chip } from '@/components/ui/Chip';
import { Section } from '@/components/ui/Section';
import { Text } from '@/components/ui/Text';
import {
    audioEffect,
    useAudioEffectEnabled,
    useEqPresetId,
    useEqPresets,
} from '@/core/audioEffect';
import { layout, opacity, space } from '@/design';
import { useT } from '@/i18n';
import { usePresetLabel } from '@/widgets/hooks/usePresetLabel';

import { useShareExport } from '../hooks/useShareExport';

import { EqBandSliders } from './EqBandSliders';
import { EqCurve } from './EqCurve';

export function EqualizerSection() {
    const t = useT();
    const presetLabel = usePresetLabel();
    const enabled = useAudioEffectEnabled();
    const presets = useEqPresets();
    const presetId = useEqPresetId();
    const share = useShareExport();
    const selected = presets.find(p => p.id === presetId);
    const exportName = selected
        ? presetLabel(selected)
        : t('audioEffect.equalizer.customExportName');

    return (
        <Section title={t('audioEffect.equalizer.title')}>
            <View style={!enabled && styles.dimmed}>
                <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.chips}
                >
                    <View
                        style={styles.chipsRow}
                        accessibilityRole="radiogroup"
                        accessibilityLabel={t('audioEffect.a11y.presetGroup')}
                    >
                        <Chip
                            label={t('media.audioEffect.custom')}
                            selected={presetId === null}
                            accessibilityRole="radio"
                            onPress={() => audioEffect.selectEqCustom()}
                        />
                        {presets.map(preset => (
                            <Chip
                                key={preset.id}
                                // 包内预设标出所属包（同音效列表）：两个包里同名的预设才分得出来
                                label={
                                    preset.packName
                                        ? `${presetLabel(preset)} · ${
                                              preset.packName
                                          }`
                                        : presetLabel(preset)
                                }
                                selected={preset.id === presetId}
                                accessibilityRole="radio"
                                onPress={() =>
                                    audioEffect.selectEqPreset(preset.id)
                                }
                            />
                        ))}
                    </View>
                </ScrollView>
                <View style={styles.body}>
                    <EqCurve />
                    {selected && !selected.builtin ? (
                        <Text size="sm" color="textSecondary">
                            {t('audioEffect.equalizer.packPresetHint')}
                        </Text>
                    ) : (
                        <EqBandSliders />
                    )}
                    <View style={styles.actions}>
                        <Button
                            variant="soft"
                            size="sm"
                            style={styles.action}
                            onPress={() => audioEffect.resetEq()}
                            accessibilityLabel={t('audioEffect.a11y.resetEq')}
                        >
                            {t('common.reset')}
                        </Button>
                        <Button
                            variant="soft"
                            size="sm"
                            icon="share-2"
                            style={styles.action}
                            onPress={() =>
                                share(
                                    () => audioEffect.exportEq(exportName),
                                    exportName,
                                )
                            }
                            accessibilityLabel={t('audioEffect.a11y.exportEq')}
                        >
                            {t('audioEffect.export')}
                        </Button>
                    </View>
                </View>
            </View>
        </Section>
    );
}

const styles = StyleSheet.create({
    dimmed: {
        opacity: opacity.disabled,
    },
    chips: {
        paddingHorizontal: layout.screenGutter,
    },
    chipsRow: {
        flexDirection: 'row',
        gap: space.sm,
    },
    body: {
        paddingHorizontal: layout.screenGutter,
        paddingTop: space.md,
        gap: space.md,
    },
    actions: {
        flexDirection: 'row',
        gap: space.md,
    },
    action: {
        flex: 1,
    },
});
