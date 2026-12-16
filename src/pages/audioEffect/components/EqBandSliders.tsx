/**
 * 10 段图形均衡的竖滑块（31 Hz–16 kHz，±12 dB，双极、零线）
 * 手势：开始 beginEqGesture → 拖动 previewEqBand（只发参数、不落库）→ 松手 commitEqBand；
 * 被父手势抢走时 cancelEqGesture，恢复手势开始前的均衡选择与总开关
 * 每列只订阅自己那一段（useEqBandGain）：拖一段只重渲染这一列（和曲线）
 * 各列等分整行宽度、不横向滚动；命中区取列宽（封顶 hitTarget），相邻列贴齐不重叠
 */
import { memo, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';

import { Text } from '@/components/ui/Text';
import { VerticalSlider } from '@/components/ui/VerticalSlider';
import { audioEffect, GRAPHIC_EQ, useEqBandGain } from '@/core/audioEffect';
import { layout, space } from '@/design';
import { useT } from '@/i18n';

import { formatDb, formatHz, formatHzWithUnit } from '../lib/format';

/** 频段吸附步长（dB）：内置预设里有半 dB 的点 */
const GAIN_STEP = 0.5;
/** 竖滑块轨道高度：两行半列表行高，与上方曲线一起放得下一屏 */
const BAND_HEIGHT = layout.listRowMinHeight * 2.5;
/** 量到行宽之前的命中宽度：手机上一列约三十来 dp */
const FALLBACK_HIT_WIDTH = space['2xl'];

interface BandColumnProps {
    index: number;
    freq: number;
    hitWidth: number;
}

const BandColumn = memo(function BandColumnBase({
    index,
    freq,
    hitWidth,
}: BandColumnProps) {
    const t = useT();
    const gain = useEqBandGain(index);
    const dbLabel = formatDb(gain);
    const freqLabel = formatHz(freq);
    return (
        <View style={styles.band}>
            <Text
                size="xs"
                weight="bold"
                numberOfLines={1}
                color={gain === 0 ? 'textSecondary' : 'primary'}
            >
                {dbLabel}
            </Text>
            <VerticalSlider
                value={gain}
                min={GRAPHIC_EQ.minGain}
                max={GRAPHIC_EQ.maxGain}
                step={GAIN_STEP}
                baseline={0}
                showBaseline
                height={BAND_HEIGHT}
                hitWidth={hitWidth}
                onChangeStart={() => audioEffect.beginEqGesture()}
                onChange={v => audioEffect.previewEqBand(index, v)}
                onChangeEnd={v => audioEffect.commitEqBand(index, v)}
                onChangeCancel={() => audioEffect.cancelEqGesture()}
                accessibilityLabel={t('audioEffect.a11y.band', {
                    freq: formatHzWithUnit(freq),
                })}
                accessibilityValueText={`${dbLabel} dB`}
                style={styles.slider}
            />
            <Text size="xs" color="textSecondary" numberOfLines={1}>
                {freqLabel}
            </Text>
        </View>
    );
});

export function EqBandSliders() {
    const [hitWidth, setHitWidth] = useState<number>(FALLBACK_HIT_WIDTH);
    const onLayout = (e: LayoutChangeEvent) => {
        const column = Math.floor(
            e.nativeEvent.layout.width / GRAPHIC_EQ.freqs.length,
        );
        setHitWidth(Math.max(1, Math.min(layout.hitTarget, column)));
    };
    return (
        <View style={styles.row} onLayout={onLayout}>
            {GRAPHIC_EQ.freqs.map((freq, index) => (
                <BandColumn
                    key={freq}
                    index={index}
                    freq={freq}
                    hitWidth={hitWidth}
                />
            ))}
        </View>
    );
}

const styles = StyleSheet.create({
    row: {
        flexDirection: 'row',
    },
    band: {
        flex: 1,
        alignItems: 'center',
        gap: space.xs,
    },
    // 拖到两端时滑块球溢出轨道半个球，留白避免压住上下的 dB / 频率文字
    slider: {
        marginVertical: space.sm,
    },
});
