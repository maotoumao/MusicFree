/**
 * 10 段图形均衡的竖推杆（31 Hz–16 kHz，±12 dB，双极），下面一行「低频 / 中频 / 高频」标尺
 * 手势：开始 beginEqGesture → 拖动 previewEqBand（只发参数、不落库）→ 松手 commitEqBand；
 * 被父手势抢走时 cancelEqGesture，恢复手势开始前的均衡选择与总开关；双击某段把这一段归零
 * 拖动中这一列的数值、频率标签和拇指变主色；拖动的开始 / 结束 / 取消 / 双击交给上层记撤销、弹气泡
 * 每列只订阅自己那一段（useEqBandGain）：拖一段只重渲染这一列（和曲线）；上层回调须稳定引用
 * 各列等分整行宽度、不横向滚动；命中区取列宽（封顶 hitTarget），相邻列贴齐不重叠
 * 命中区宽度交给布局（100% 列宽）而不是在 JS 里按行宽算：Yoga 对列和推杆用同一套像素取整，边界重合、列间没有死缝
 * 零线是跨所有推杆的一条虚线：每列画自己那一截，首尾相接
 */
import { memo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Line } from 'react-native-svg';

import { Text } from '@/components/ui/Text';
import { VerticalSlider } from '@/components/ui/VerticalSlider';
import { audioEffect, GRAPHIC_EQ, useEqBandGain } from '@/core/audioEffect';
import { borderWidth, layout, space, useColors } from '@/design';
import { useT } from '@/i18n';

import { formatDb, formatHz, formatHzWithUnit } from '../lib/format';

interface EqBandSlidersProps {
    /** 不可操作（关闭态）；读屏报 disabled */
    disabled: boolean;
    /** 开始拖动第 index 段 */
    onDragStart: (index: number) => void;
    /** 松手（已落库） */
    onDragEnd: () => void;
    /** 拖动被取消（已恢复） */
    onDragCancel: () => void;
    /** 双击第 index 段：由上层归零并记撤销 */
    onDoubleTap: (index: number) => void;
}

/** 频段吸附步长（dB）：内置预设里有半 dB 的点 */
const GAIN_STEP = 0.5;
/** 竖推杆轨道高度：两行半列表行高，与上方曲线一起放得下一屏 */
const BAND_HEIGHT = layout.listRowMinHeight * 2.5;
/** 零线虚线的线段 / 间隔（dp） */
const DASH = `${space.xs / 2} ${space.xs / 2}`;

type BandColumnProps = EqBandSlidersProps & {
    index: number;
    freq: number;
};

const BandColumn = memo(function BandColumnBase({
    index,
    freq,
    disabled,
    onDragStart,
    onDragEnd,
    onDragCancel,
    onDoubleTap,
}: BandColumnProps) {
    const t = useT();
    const colors = useColors();
    const gain = useEqBandGain(index);
    const [dragging, setDragging] = useState(false);
    const dbLabel = formatDb(gain);
    return (
        <View style={styles.band}>
            <Text
                size="xs"
                weight="bold"
                numberOfLines={1}
                color={dragging ? 'primary' : 'text'}
            >
                {dbLabel}
            </Text>
            <View style={styles.sliderWrap}>
                {/* 零线：本列这一截，与相邻列首尾相接成一条 */}
                <Svg pointerEvents="none" style={styles.zeroLine}>
                    <Line
                        x1="0"
                        y1="50%"
                        x2="100%"
                        y2="50%"
                        stroke={colors.border}
                        strokeWidth={borderWidth.hairline}
                        strokeDasharray={DASH}
                    />
                </Svg>
                <VerticalSlider
                    value={gain}
                    min={GRAPHIC_EQ.minGain}
                    max={GRAPHIC_EQ.maxGain}
                    step={GAIN_STEP}
                    baseline={0}
                    thumbShape="pill"
                    height={BAND_HEIGHT}
                    disabled={disabled}
                    onChangeStart={() => {
                        onDragStart(index);
                        audioEffect.beginEqGesture();
                        setDragging(true);
                    }}
                    onChange={v => audioEffect.previewEqBand(index, v)}
                    onChangeEnd={v => {
                        audioEffect.commitEqBand(index, v);
                        setDragging(false);
                        onDragEnd();
                    }}
                    onChangeCancel={() => {
                        audioEffect.cancelEqGesture();
                        setDragging(false);
                        onDragCancel();
                    }}
                    onDoubleTap={() => onDoubleTap(index)}
                    accessibilityLabel={t('audioEffect.a11y.band', {
                        freq: formatHzWithUnit(freq),
                    })}
                    accessibilityHint={t('audioEffect.a11y.bandDoubleTap')}
                    accessibilityValueText={`${dbLabel} dB`}
                    style={styles.slider}
                />
            </View>
            <Text
                size="xs"
                numberOfLines={1}
                color={dragging ? 'primary' : 'textSecondary'}
            >
                {formatHz(freq)}
            </Text>
        </View>
    );
});

/** 低频 / 中频 / 高频标尺：文字之间用发丝线连接 */
function ScaleRow() {
    const t = useT();
    const colors = useColors();
    const rule = [styles.rule, { backgroundColor: colors.border }];
    return (
        <View
            style={styles.scale}
            importantForAccessibility="no-hide-descendants"
            accessibilityElementsHidden
        >
            <Text size="xs" color="textSecondary">
                {t('audioEffect.equalizer.scale.low')}
            </Text>
            <View style={rule} />
            <Text size="xs" color="textSecondary">
                {t('audioEffect.equalizer.scale.mid')}
            </Text>
            <View style={rule} />
            <Text size="xs" color="textSecondary">
                {t('audioEffect.equalizer.scale.high')}
            </Text>
        </View>
    );
}

function EqBandSliders(props: EqBandSlidersProps) {
    return (
        <View style={styles.root}>
            <View style={styles.row}>
                {GRAPHIC_EQ.freqs.map((freq, index) => (
                    <BandColumn
                        key={freq}
                        {...props}
                        index={index}
                        freq={freq}
                    />
                ))}
            </View>
            <ScaleRow />
        </View>
    );
}

const styles = StyleSheet.create({
    root: {
        gap: space.sm,
    },
    row: {
        flexDirection: 'row',
    },
    band: {
        flex: 1,
        alignItems: 'center',
        gap: space.xs,
    },
    sliderWrap: {
        alignSelf: 'stretch',
        alignItems: 'center',
    },
    zeroLine: {
        ...StyleSheet.absoluteFill,
    },
    // 拖到两端时拇指溢出轨道半个拇指，留白避免压住上下的 dB / 频率文字
    // 命中区 = 整列宽（封顶 hitTarget），覆盖 VerticalSlider 默认的固定宽度
    slider: {
        width: '100%',
        maxWidth: layout.hitTarget,
        marginVertical: space.sm,
    },
    scale: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.sm,
    },
    rule: {
        flex: 1,
        height: borderWidth.hairline,
    },
});

export { EqBandSliders };
