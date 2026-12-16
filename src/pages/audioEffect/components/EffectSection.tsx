/**
 * 音效分区：单选列表 =「无」+ 内置音效（引擎清单）+ 已安装音效包里的音效；选中项下方展开它的旋钮
 * 包里的音效在行尾标出所属音效包，与内置的、或不同包里的同名音效区分开
 * 总开关关着时降透明度但仍可操作——选音效会由 core 自动打开总开关
 * 只订阅选中的 id：拖旋钮时列表不重渲染（旋钮值由 EffectKnobs 各行自己订阅）
 */
import { Fragment } from 'react';
import { StyleSheet, View } from 'react-native';

import { PanelRadioRow } from '@/components/ui/PanelRadioRow';
import { Section } from '@/components/ui/Section';
import {
    audioEffect,
    useAudioEffectEnabled,
    useCurrentEffectId,
    useEffectPresets,
} from '@/core/audioEffect';
import { opacity } from '@/design';
import { useT } from '@/i18n';
import { usePresetLabel } from '@/widgets/hooks/usePresetLabel';

import { EffectKnobs } from './EffectKnobs';

export function EffectSection() {
    const t = useT();
    const presetLabel = usePresetLabel();
    const enabled = useAudioEffectEnabled();
    const presets = useEffectPresets();
    const currentId = useCurrentEffectId();

    return (
        <Section title={t('audioEffect.effect.title')}>
            <View
                style={!enabled && styles.dimmed}
                accessibilityRole="radiogroup"
            >
                <PanelRadioRow
                    label={t('media.audioEffect.none')}
                    selected={currentId === null}
                    onPress={() => audioEffect.selectEffect(null)}
                />
                {presets.map(preset => {
                    const selected = preset.id === currentId;
                    return (
                        <Fragment key={preset.id}>
                            <PanelRadioRow
                                label={presetLabel(preset)}
                                value={preset.packName}
                                selected={selected}
                                onPress={() =>
                                    audioEffect.selectEffect(preset.id)
                                }
                            />
                            {selected ? <EffectKnobs /> : null}
                        </Fragment>
                    );
                })}
            </View>
        </Section>
    );
}

const styles = StyleSheet.create({
    dimmed: {
        opacity: opacity.disabled,
    },
});
