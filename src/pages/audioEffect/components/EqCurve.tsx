/**
 * 均衡器频响曲线：20 Hz–20 kHz 对数横轴、dB 纵轴，零线 + 曲线 + 曲线到零线的浅色填充
 * 数据取 core 的 useEqCurve（自定义 / 内置预设 / 音效包预设都适用），拖动频段时跟着实时变
 */
import { useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Line, Path } from 'react-native-svg';

import { frequencyGrid, useEqCurve } from '@/core/audioEffect';
import { borderWidth, layout, radius, space, useColors } from '@/design';
import { useT } from '@/i18n';

/** 曲线区高度：两行列表行高，与下方频段滑块一起放得下一屏 */
const CURVE_HEIGHT = layout.listRowMinHeight * 2;
/** 1/12 倍频程：约 120 个点，曲线足够平滑；模块常量保证 useEqCurve 拿到稳定引用 */
const GRID = frequencyGrid(12);
const MIN_HZ = 20;
const MAX_HZ = 20000;
/** 纵轴至少 ±12 dB（图形均衡的范围）；音效包预设更陡时放宽，最多 ±24 */
const MIN_RANGE_DB = 12;
const MAX_RANGE_DB = 24;
/** 曲线线宽：比零线（发丝线）粗一档，主次分明 */
const STROKE_WIDTH = borderWidth.hairline * 2;

function xOf(hz: number, width: number): number {
    return (Math.log(hz / MIN_HZ) / Math.log(MAX_HZ / MIN_HZ)) * width;
}

export function EqCurve() {
    const t = useT();
    const colors = useColors();
    const curve = useEqCurve(GRID);
    const [width, setWidth] = useState(0);

    // 音效包预设来自外部：算出非有限值时按 0 dB 画，不让整条路径失效
    const dbAt = (i: number) => {
        const db = curve[i];
        return db !== undefined && Number.isFinite(db) ? db : 0;
    };
    const peak = GRID.reduce(
        (max, _, i) => Math.max(max, Math.abs(dbAt(i))),
        0,
    );
    const range = Math.min(
        MAX_RANGE_DB,
        Math.max(MIN_RANGE_DB, Math.ceil(peak)),
    );
    const mid = CURVE_HEIGHT / 2;
    // 上下各留一点，峰值处的线宽不被裁掉
    const scale = (mid - space.xs) / range;
    const yOf = (db: number) =>
        mid - Math.max(-range, Math.min(range, db)) * scale;

    let line = '';
    if (width > 0) {
        GRID.forEach((hz, i) => {
            const x = xOf(hz, width).toFixed(1);
            const y = yOf(dbAt(i)).toFixed(1);
            line += `${i === 0 ? 'M' : 'L'}${x},${y}`;
        });
    }
    const fill = line ? `${line}L${width},${mid}L0,${mid}Z` : '';

    return (
        <View
            style={[
                styles.root,
                {
                    backgroundColor: colors.surfaceVariant,
                    borderColor: colors.border,
                },
            ]}
            onLayout={(e: LayoutChangeEvent) =>
                setWidth(e.nativeEvent.layout.width)
            }
            accessible
            accessibilityRole="image"
            accessibilityLabel={t('audioEffect.a11y.curve')}
        >
            {width > 0 ? (
                <Svg width={width} height={CURVE_HEIGHT}>
                    <Line
                        x1={0}
                        y1={mid}
                        x2={width}
                        y2={mid}
                        stroke={colors.border}
                        strokeWidth={borderWidth.hairline}
                    />
                    <Path d={fill} fill={colors.primarySoft} />
                    <Path
                        d={line}
                        fill="none"
                        stroke={colors.primary}
                        strokeWidth={STROKE_WIDTH}
                        strokeLinejoin="round"
                    />
                </Svg>
            ) : null}
        </View>
    );
}

const styles = StyleSheet.create({
    root: {
        height: CURVE_HEIGHT,
        borderRadius: radius.md,
        borderWidth: borderWidth.hairline,
        overflow: 'hidden',
    },
});
