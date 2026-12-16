/**
 * 当前音效的旋钮（最多 2 个，0..1）+ 恢复默认 / 导出；跟在选中的那一行下面
 * 拖动走 previewKnob（只发参数、不落库），松手 commitKnob；拖动被父手势抢走时提交回起点
 * 每个旋钮自己订阅自己的值（useKnobValue）：拖一个旋钮只重渲染这一行，音效列表不跟着重渲染
 */
import { memo, useRef } from 'react';
import { StyleSheet, View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Slider } from '@/components/ui/Slider';
import { Text } from '@/components/ui/Text';
import {
    audioEffect,
    useCurrentEffect,
    useKnobValue,
} from '@/core/audioEffect';
import { layout, space } from '@/design';
import { useT } from '@/i18n';
import { useKnobLabel, usePresetLabel } from '@/widgets/hooks/usePresetLabel';

import { useShareExport } from '../hooks/useShareExport';
import { formatPercent } from '../lib/format';

import type { KnobView } from '@/core/audioEffect';

/** 引擎给了步进就按步进吸附（换算到 0..1）；音效包的旋钮连续 */
function stepOf(knob: KnobView): number | undefined {
    const range = knob.range;
    if (!range || range.step <= 0 || !(range.max > range.min)) {
        return undefined;
    }
    return range.step / (range.max - range.min);
}

interface KnobRowProps {
    id: string;
    label: string;
    step: number | undefined;
}

/** props 全是原始值：父级随旋钮值重渲染时，没动的那一行不重渲染 */
const KnobRow = memo(function KnobRowBase({ id, label, step }: KnobRowProps) {
    const value = useKnobValue(id) ?? 0;
    const startValue = useRef(value);
    const valueLabel = formatPercent(value);
    return (
        <View style={styles.knob}>
            <View style={styles.knobHead}>
                <Text style={styles.knobLabel} numberOfLines={1}>
                    {label}
                </Text>
                <Text size="sm" color="textSecondary">
                    {valueLabel}
                </Text>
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

export function EffectKnobs() {
    const t = useT();
    const presetLabel = usePresetLabel();
    const knobLabel = useKnobLabel();
    const share = useShareExport();
    const effect = useCurrentEffect();
    if (!effect) {
        return null;
    }
    const name = presetLabel(effect.preset);
    const presetId = effect.preset.id;
    return (
        <View style={styles.root}>
            {effect.knobs.map(knob => (
                <KnobRow
                    key={knob.id}
                    id={knob.id}
                    label={knobLabel(knob)}
                    step={stepOf(knob)}
                />
            ))}
            <View style={styles.actions}>
                {effect.knobs.length > 0 ? (
                    <Button
                        variant="soft"
                        size="sm"
                        style={styles.action}
                        onPress={() => audioEffect.resetKnobs()}
                    >
                        {t('audioEffect.effect.resetKnobs')}
                    </Button>
                ) : null}
                <Button
                    variant="soft"
                    size="sm"
                    icon="share-2"
                    style={styles.action}
                    onPress={() =>
                        share(
                            () => audioEffect.exportPreset(presetId, name),
                            name,
                        )
                    }
                    accessibilityLabel={t('audioEffect.a11y.exportEffect')}
                >
                    {t('audioEffect.export')}
                </Button>
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    root: {
        paddingHorizontal: layout.screenGutter,
        paddingBottom: space.md,
        gap: space.sm,
    },
    knob: {
        gap: space.xs,
    },
    knobHead: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
    },
    knobLabel: {
        flex: 1,
    },
    actions: {
        flexDirection: 'row',
        gap: space.md,
        paddingTop: space.xs,
    },
    action: {
        flex: 1,
    },
});
