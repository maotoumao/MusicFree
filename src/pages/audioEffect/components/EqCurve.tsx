/**
 * 均衡器频响曲线：横轴每段中心正对自己那根推杆（见 lib/eqAxis），纵轴 dB
 * 5 条横向网格线（0 dB 实线，其余虚线）+ 每段中心一条纵向虚线 + 曲线 + 曲线下的渐变填充
 * 纵轴至少 ±12 dB，音效包预设更陡时放宽（最多 ±24），刻度文字跟着范围变
 * 拖动某段时上方弹出增益气泡（频率 + 增益）和一条纵向光标线，松手后约 650 ms 淡出
 * paused（按住对比）：曲线降透明度，0 dB 处画一条主色直线，正中提示「均衡器已暂停」
 * 数据取 core 的 useEqCurve（自定义 / 内置预设 / 音效包预设都适用），拖动频段时跟着实时变
 */
import { useEffect, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Animated, {
    useAnimatedStyle,
    useSharedValue,
    withDelay,
    withTiming,
} from 'react-native-reanimated';
import Svg, { Defs, Line, LinearGradient, Path, Stop } from 'react-native-svg';

import { Text } from '@/components/ui/Text';
import { GRAPHIC_EQ, useEqBandGain, useEqCurve } from '@/core/audioEffect';
import {
    borderWidth,
    duration,
    fontSize,
    layout,
    lineHeightMultiplier,
    opacity,
    radius,
    space,
    useColors,
} from '@/design';
import { useT } from '@/i18n';

import { bandPosition, EQ_AXIS_FREQS, EQ_AXIS_POSITIONS } from '../lib/eqAxis';
import { formatDb, formatHzWithUnit } from '../lib/format';

interface EqCurveProps {
    /** 正在拖动的频段（0..9）；null = 没在拖 */
    activeBand: number | null;
    /** 按住对比中 */
    paused: boolean;
}

/** 曲线区高度：两行列表行高，与下方频段推杆一起放得下一屏 */
const CURVE_HEIGHT = layout.listRowMinHeight * 2;
/** 纵轴至少 ±12 dB（图形均衡的范围）；音效包预设更陡时放宽，最多 ±24 */
const MIN_RANGE_DB = 12;
const MAX_RANGE_DB = 24;
/** 曲线线宽：比网格线（发丝线）粗一档，主次分明 */
const STROKE_WIDTH = borderWidth.hairline * 2;
/** 网格虚线的线段 / 间隔（dp） */
const DASH = `${space.xs / 2} ${space.xs / 2}`;
/** 渐变填充顶端的不透明度（只用透明度，颜色跟随主色） */
const FILL_OPACITY = 0.15;
/** 松手后气泡停留多久再淡出（ms） */
const BUBBLE_LINGER = 650;
/** 刻度文字行高：文字垂直居中压在对应网格线上 */
const TICK_LINE_HEIGHT = fontSize.xs * lineHeightMultiplier.tight;
/** 上下留白：顶 / 底网格线上的刻度文字刚好不出界 */
const PAD_Y = TICK_LINE_HEIGHT / 2;

/** 拖动中的增益气泡 + 光标线；单独订阅那一段的增益 */
function GainBubble({
    band,
    width,
    visible,
}: {
    band: number;
    width: number;
    visible: boolean;
}) {
    const colors = useColors();
    const gain = useEqBandGain(band);
    const [bubbleWidth, setBubbleWidth] = useState(0);
    const shown = useSharedValue(0);

    useEffect(() => {
        shown.value = visible
            ? withTiming(1, { duration: duration.fast })
            : withDelay(
                  BUBBLE_LINGER,
                  withTiming(0, { duration: duration.fast }),
              );
    }, [visible, shown]);
    const fadeStyle = useAnimatedStyle(() => ({ opacity: shown.value }));

    const x = bandPosition(band) * width;
    const left = Math.max(
        0,
        Math.min(width - bubbleWidth, x - bubbleWidth / 2),
    );
    return (
        <Animated.View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, fadeStyle]}
            importantForAccessibility="no-hide-descendants"
            accessibilityElementsHidden
        >
            <View
                style={[
                    styles.cursor,
                    { left: x, backgroundColor: colors.primary },
                ]}
            />
            <View
                onLayout={(e: LayoutChangeEvent) =>
                    setBubbleWidth(e.nativeEvent.layout.width)
                }
                style={[
                    styles.bubble,
                    { left, backgroundColor: colors.primary },
                ]}
            >
                <Text size="sm" weight="medium" color="onPrimary">
                    {formatHzWithUnit(GRAPHIC_EQ.freqs[band] ?? 0)}
                </Text>
                <Text size="sm" weight="medium" color="onPrimary">
                    {`${formatDb(gain)} dB`}
                </Text>
            </View>
        </Animated.View>
    );
}

function EqCurve({ activeBand, paused }: EqCurveProps) {
    const t = useT();
    const colors = useColors();
    const curve = useEqCurve(EQ_AXIS_FREQS);
    const [width, setWidth] = useState(0);
    // 松手后气泡还要停留一会儿：记住最后拖的那段
    const [bubbleBand, setBubbleBand] = useState<number | null>(null);
    useEffect(() => {
        if (activeBand !== null) {
            setBubbleBand(activeBand);
        }
    }, [activeBand]);

    // 音效包预设来自外部：算出非有限值时按 0 dB 画，不让整条路径失效
    const dbAt = (i: number) => {
        const db = curve[i];
        return db !== undefined && Number.isFinite(db) ? db : 0;
    };
    const peak = EQ_AXIS_FREQS.reduce(
        (max, _, i) => Math.max(max, Math.abs(dbAt(i))),
        0,
    );
    const range = Math.min(
        MAX_RANGE_DB,
        Math.max(MIN_RANGE_DB, Math.ceil(peak)),
    );
    const mid = CURVE_HEIGHT / 2;
    const scale = (mid - PAD_Y) / range;
    const yOf = (db: number) =>
        mid - Math.max(-range, Math.min(range, db)) * scale;
    const top = yOf(range);
    const bottom = yOf(-range);
    const gridLines = [top, yOf(range / 2), mid, yOf(-range / 2), bottom];

    let line = '';
    if (width > 0) {
        EQ_AXIS_POSITIONS.forEach((at, i) => {
            const x = (at * width).toFixed(1);
            const y = yOf(dbAt(i)).toFixed(1);
            line += `${i === 0 ? 'M' : 'L'}${x},${y}`;
        });
    }
    const fill = line ? `${line}L${width},${bottom}L0,${bottom}Z` : '';
    const curveOpacity = paused ? opacity.disabled : 1;
    const ticks = [
        { y: top, label: `+${range}` },
        { y: mid, label: '0 dB' },
        { y: bottom, label: `−${range}` },
    ];

    return (
        <View
            style={styles.root}
            onLayout={(e: LayoutChangeEvent) =>
                setWidth(e.nativeEvent.layout.width)
            }
            accessible
            accessibilityRole="image"
            accessibilityLabel={
                paused
                    ? t('audioEffect.equalizer.bypassed')
                    : t('audioEffect.a11y.curve')
            }
        >
            {width > 0 ? (
                <Svg width={width} height={CURVE_HEIGHT}>
                    <Defs>
                        <LinearGradient id="fill" x1="0" y1="0" x2="0" y2="1">
                            <Stop
                                offset="0"
                                stopColor={colors.primary}
                                stopOpacity={FILL_OPACITY}
                            />
                            <Stop
                                offset="1"
                                stopColor={colors.primary}
                                stopOpacity={0}
                            />
                        </LinearGradient>
                    </Defs>
                    {gridLines.map((y, i) => (
                        <Line
                            key={`h${i}`}
                            x1={0}
                            y1={y}
                            x2={width}
                            y2={y}
                            stroke={colors.border}
                            strokeWidth={borderWidth.hairline}
                            strokeDasharray={y === mid ? undefined : DASH}
                        />
                    ))}
                    {GRAPHIC_EQ.freqs.map((hz, i) => (
                        <Line
                            key={`v${hz}`}
                            x1={bandPosition(i) * width}
                            y1={top}
                            x2={bandPosition(i) * width}
                            y2={bottom}
                            stroke={colors.border}
                            strokeWidth={borderWidth.hairline}
                            strokeDasharray={DASH}
                        />
                    ))}
                    <Path d={fill} fill="url(#fill)" opacity={curveOpacity} />
                    <Path
                        d={line}
                        fill="none"
                        stroke={colors.primary}
                        strokeWidth={STROKE_WIDTH}
                        strokeLinejoin="round"
                        opacity={curveOpacity}
                    />
                    {paused ? (
                        <Line
                            x1={0}
                            y1={mid}
                            x2={width}
                            y2={mid}
                            stroke={colors.primary}
                            strokeWidth={STROKE_WIDTH}
                        />
                    ) : null}
                </Svg>
            ) : null}
            {ticks.map(tick => (
                <Text
                    key={tick.label}
                    size="xs"
                    lineHeight="tight"
                    color="textSecondary"
                    style={[styles.tick, { top: tick.y - PAD_Y }]}
                >
                    {tick.label}
                </Text>
            ))}
            {paused ? (
                <View pointerEvents="none" style={styles.pausedWrap}>
                    <Text
                        size="md"
                        weight="medium"
                        style={[
                            styles.pausedLabel,
                            { backgroundColor: colors.background },
                        ]}
                    >
                        {t('audioEffect.equalizer.bypassed')}
                    </Text>
                </View>
            ) : null}
            {bubbleBand !== null && width > 0 ? (
                <GainBubble
                    band={bubbleBand}
                    width={width}
                    visible={activeBand !== null}
                />
            ) : null}
        </View>
    );
}

const styles = StyleSheet.create({
    root: {
        height: CURVE_HEIGHT,
    },
    // 刻度文字压在对应网格线上，靠左
    tick: {
        position: 'absolute',
        left: 0,
    },
    // 「均衡器已暂停」放在曲线上半区正中，不压住 0 dB 那条主色线
    pausedWrap: {
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        height: CURVE_HEIGHT / 2,
        alignItems: 'center',
        justifyContent: 'center',
    },
    pausedLabel: {
        paddingHorizontal: space.xs,
    },
    cursor: {
        position: 'absolute',
        top: 0,
        bottom: 0,
        width: borderWidth.hairline,
        opacity: opacity.pressed,
    },
    bubble: {
        position: 'absolute',
        top: 0,
        flexDirection: 'row',
        gap: space.sm,
        paddingHorizontal: space.sm,
        paddingVertical: space.xs,
        borderRadius: radius.md,
    },
});

export { EqCurve };
