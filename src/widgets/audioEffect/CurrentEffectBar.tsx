/**
 * 当前音效条：左边名称 + 旋钮读数（「宽度 50% · 空间感 45%」），右边「调节」按钮；点整条或按钮打开调节面板
 * 选「无」时只显示「无附加音效」和一句说明，没有按钮
 * 没有旋钮的音效，读数位置改放一句描述
 */
import { Pressable, StyleSheet, View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Text } from '@/components/ui/Text';
import { useCurrentEffect } from '@/core/audioEffect';
import { borderWidth, layout, opacity, space, useColors } from '@/design';
import { useT } from '@/i18n';
import {
    useKnobLabel,
    usePresetDescription,
    usePresetLabel,
} from '@/widgets/hooks/usePresetLabel';
import { showEffectParamsPanel } from '@/widgets/overlays/EffectParamsPanel';

import { formatKnobPercent } from './knobFormat';

interface CurrentEffectBarProps {
    /** 关闭态：自己降到 opacity.disabled，且不可点 */
    disabled?: boolean;
}

function CurrentEffectBar({ disabled = false }: CurrentEffectBarProps) {
    const t = useT();
    const colors = useColors();
    const presetLabel = usePresetLabel();
    const describe = usePresetDescription();
    const knobLabel = useKnobLabel();
    const effect = useCurrentEffect();

    const open = () => showEffectParamsPanel();
    const barStyle = [styles.bar, { borderTopColor: colors.border }];

    if (!effect) {
        return (
            <View style={[barStyle, disabled && styles.dimmed]}>
                <View style={styles.copy}>
                    <Text size="lg" weight="bold" numberOfLines={1}>
                        {t('currentEffectBar.noneTitle')}
                    </Text>
                    <Text size="sm" color="textSecondary" numberOfLines={2}>
                        {t('currentEffectBar.noneHint')}
                    </Text>
                </View>
            </View>
        );
    }

    const name = presetLabel(effect.preset);
    const readout =
        effect.knobs.length > 0
            ? effect.knobs
                  .map(
                      knob =>
                          `${knobLabel(knob)} ${formatKnobPercent(knob.value)}`,
                  )
                  .join(' · ')
            : describe(effect.preset);
    return (
        <View style={barStyle}>
            <Pressable
                onPress={open}
                disabled={disabled}
                accessibilityRole="button"
                accessibilityState={{ disabled }}
                style={({ pressed }) => [
                    styles.copy,
                    disabled && styles.dimmed,
                    pressed && { opacity: opacity.pressed },
                ]}
            >
                <Text size="lg" weight="bold" numberOfLines={1}>
                    {name}
                </Text>
                {readout ? (
                    <Text size="sm" color="textSecondary" numberOfLines={1}>
                        {readout}
                    </Text>
                ) : null}
            </Pressable>
            <Button
                variant="filled"
                tone="primary"
                size="sm"
                icon="sliders-vertical"
                disabled={disabled}
                onPress={open}
            >
                {t('currentEffectBar.adjust')}
            </Button>
        </View>
    );
}

const styles = StyleSheet.create({
    bar: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        minHeight: layout.listRowMinHeight + space.lg,
        marginHorizontal: layout.screenGutter,
        paddingVertical: space.sm,
        borderTopWidth: borderWidth.hairline,
    },
    copy: {
        flex: 1,
        gap: space.xs,
    },
    dimmed: {
        opacity: opacity.disabled,
    },
});

export { CurrentEffectBar };
