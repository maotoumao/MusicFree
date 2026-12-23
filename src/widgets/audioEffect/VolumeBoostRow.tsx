/**
 * 「音量提升」一行：名称 + 当前值，下面是滑杆；音效页的均衡器 tab 与播放页快捷面板共用
 * 拖动实时生效、松手落库；拖动被父手势抢走时提交回起点
 */
import { useRef } from 'react';
import { StyleSheet, View } from 'react-native';

import { Slider } from '@/components/ui/Slider';
import { Text } from '@/components/ui/Text';
import { audioEffect, useVolumeBoost, VOLUME_BOOST } from '@/core/audioEffect';
import { useT } from '@/i18n';

import { formatVolumeBoost } from './volumeBoostFormat';

import type { ViewStyle } from 'react-native';

interface VolumeBoostRowProps {
    /** 显示说明（对本来就响的歌变化不大）；快捷面板里省掉 */
    showHint?: boolean;
    style?: ViewStyle;
}

function VolumeBoostRow({ showHint = false, style }: VolumeBoostRowProps) {
    const t = useT();
    const value = useVolumeBoost();
    /** 这次拖动的起点；没在拖动时为 null（按住不动松手也会走取消，此时没有可回退的） */
    const startValue = useRef<number | null>(null);
    const label = t('volumeBoostRow.title');
    const valueLabel =
        value > 0 ? formatVolumeBoost(value) : t('media.audioEffect.off');
    return (
        <View style={style}>
            <View style={styles.head}>
                <Text weight="medium" numberOfLines={1} style={styles.label}>
                    {label}
                </Text>
                <Text
                    weight={value > 0 ? 'medium' : undefined}
                    color={value > 0 ? 'primary' : 'textSecondary'}
                >
                    {valueLabel}
                </Text>
            </View>
            <Slider
                value={value}
                min={VOLUME_BOOST.min}
                max={VOLUME_BOOST.max}
                step={VOLUME_BOOST.step}
                onChangeStart={() => {
                    startValue.current = value;
                }}
                onChange={v => audioEffect.previewVolumeBoost(v)}
                onChangeEnd={v => {
                    startValue.current = null;
                    audioEffect.commitVolumeBoost(v);
                }}
                onChangeCancel={() => {
                    if (startValue.current === null) return;
                    audioEffect.commitVolumeBoost(startValue.current);
                    startValue.current = null;
                }}
                accessibilityLabel={label}
                accessibilityValueText={valueLabel}
            />
            {showHint ? (
                <Text size="xs" color="textSecondary">
                    {t('volumeBoostRow.hint')}
                </Text>
            ) : null}
        </View>
    );
}

const styles = StyleSheet.create({
    head: {
        flexDirection: 'row',
        alignItems: 'center',
    },
    label: {
        flex: 1,
    },
});

export { VolumeBoostRow };
