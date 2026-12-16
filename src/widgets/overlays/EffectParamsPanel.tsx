/**
 * 音效调节面板：当前音效的小图 + 名称、一句描述、0～2 个旋钮滑杆，底栏「恢复默认 / 导出预设」
 * 拖动走 previewKnob（只发参数、不落库），松手 commitKnob；拖动被父手势抢走时提交回起点
 * 面板只订阅音效与旋钮定义（useCurrentEffectPreset），每个旋钮自己订阅自己的值（useKnobValue）：拖一个旋钮只重渲染这一行
 * 当前音效没了（改选「无」、所在的包被删）就自己关掉
 */
import { memo, useEffect, useRef } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { definePanel } from '@/components/overlay';
import { Button } from '@/components/ui/Button';
import { IconButton, iconButtonEdgeInset } from '@/components/ui/IconButton';
import { Slider } from '@/components/ui/Slider';
import { SoundMark } from '@/components/ui/SoundMark';
import { Text } from '@/components/ui/Text';
import {
    audioEffect,
    useCurrentEffectPreset,
    useKnobValue,
} from '@/core/audioEffect';
import { borderWidth, iconSize, layout, space, useColors } from '@/design';
import { useT } from '@/i18n';
import { formatKnobPercent, knobStep } from '@/widgets/audioEffect/knobFormat';
import { soundMarkKindOf } from '@/widgets/audioEffect/soundMarkKind';
import {
    useKnobLabel,
    usePresetDescription,
    usePresetLabel,
} from '@/widgets/hooks/usePresetLabel';
import { useShareExport } from '@/widgets/hooks/useShareExport';

import type { OverlayProps } from '@/components/overlay';

interface KnobRowProps {
    id: string;
    label: string;
    step: number | undefined;
}

/** props 全是原始值：父级随旋钮值重渲染时，没动的那一行不重渲染 */
const KnobRow = memo(function KnobRowBase({ id, label, step }: KnobRowProps) {
    const value = useKnobValue(id) ?? 0;
    const startValue = useRef(value);
    const valueLabel = formatKnobPercent(value);
    return (
        <View style={styles.knob}>
            <View style={styles.knobHead}>
                <Text weight="medium" numberOfLines={1} style={styles.flex}>
                    {label}
                </Text>
                <Text>{valueLabel}</Text>
            </View>
            <Slider
                value={value}
                min={0}
                max={1}
                step={step}
                onChangeStart={() => {
                    startValue.current = value;
                }}
                onChange={v => audioEffect.previewKnob(id, v)}
                onChangeEnd={v => audioEffect.commitKnob(id, v)}
                onChangeCancel={() =>
                    audioEffect.commitKnob(id, startValue.current)
                }
                accessibilityLabel={label}
                accessibilityValueText={valueLabel}
            />
        </View>
    );
});

function EffectParamsPanelView({ close }: OverlayProps<void, void>) {
    const t = useT();
    const colors = useColors();
    const presetLabel = usePresetLabel();
    const describe = usePresetDescription();
    const knobLabel = useKnobLabel();
    const share = useShareExport();
    const effect = useCurrentEffectPreset();

    useEffect(() => {
        if (!effect) {
            close();
        }
    }, [effect, close]);

    if (!effect) {
        return null;
    }
    const { preset, knobs } = effect;
    const name = presetLabel(preset);
    const description = describe(preset);

    return (
        <View style={styles.root}>
            <View style={styles.header}>
                <SoundMark
                    kind={soundMarkKindOf(preset)}
                    color="primary"
                    height={iconSize.lg}
                />
                <Text
                    size="xl"
                    weight="bold"
                    numberOfLines={1}
                    accessibilityRole="header"
                    style={styles.flex}
                >
                    {name}
                </Text>
                <IconButton
                    icon="x"
                    tone="textSecondary"
                    onPress={() => close()}
                    accessibilityLabel={t('common.close')}
                />
            </View>
            <ScrollView
                style={styles.body}
                contentContainerStyle={styles.content}
            >
                {description ? (
                    <Text
                        size="sm"
                        color="textSecondary"
                        style={styles.description}
                    >
                        {description}
                    </Text>
                ) : null}
                {knobs.map(knob => (
                    <KnobRow
                        key={knob.id}
                        id={knob.id}
                        label={knobLabel(knob)}
                        step={knobStep(knob)}
                    />
                ))}
            </ScrollView>
            <View style={[styles.footer, { borderTopColor: colors.border }]}>
                <Button
                    variant="ghost"
                    tone="neutral"
                    size="sm"
                    icon="rotate-ccw"
                    disabled={knobs.length === 0}
                    onPress={() => audioEffect.resetKnobs()}
                >
                    {t('effectParamsPanel.resetKnobs')}
                </Button>
                <Button
                    variant="ghost"
                    tone="neutral"
                    size="sm"
                    icon="share-2"
                    onPress={() =>
                        share(
                            () => audioEffect.exportPreset(preset.id, name),
                            name,
                        )
                    }
                    accessibilityLabel={t(
                        'effectParamsPanel.a11y.exportEffect',
                    )}
                >
                    {t('effectParamsPanel.export')}
                </Button>
            </View>
        </View>
    );
}

/** 打开当前音效的调节面板（没选音效时打开即关） */
const showEffectParamsPanel = definePanel<void, void>(EffectParamsPanelView);

const styles = StyleSheet.create({
    root: {
        flexShrink: 1,
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        paddingLeft: layout.screenGutter,
        // 右端是贴边关闭按钮，外推后图标本体落回内容线
        paddingRight: iconButtonEdgeInset(layout.screenGutter),
    },
    flex: {
        flex: 1,
    },
    body: {
        flexShrink: 1,
    },
    content: {
        paddingHorizontal: layout.screenGutter,
        gap: space.md,
    },
    description: {
        marginBottom: space.md,
    },
    knob: {
        gap: space.xs,
    },
    knobHead: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
    },
    footer: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginTop: space.md,
        marginHorizontal: layout.screenGutter,
        paddingTop: space.xs,
        borderTopWidth: borderWidth.hairline,
    },
});

export { showEffectParamsPanel };
