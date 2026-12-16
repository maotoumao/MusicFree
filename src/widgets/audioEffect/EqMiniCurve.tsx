/**
 * 均衡预设的迷你曲线：只画一条线加浅渐变填充，不画网格与刻度
 * 预设网格、均衡器菜单摘要、快捷面板共用；数据取 core 的 useEqPresetCurve（null = 自定义）
 * 横轴是 20 Hz–20 kHz 对数轴；纵轴至少 ±12 dB，音效包预设更陡时放宽（最多 ±24），与大曲线同一规则
 * memo：props 都是原始值，预设网格随选中项重渲染时没变的格子不重画
 */
import { memo, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Defs, LinearGradient, Path, Stop } from 'react-native-svg';

import { frequencyGrid, useEqPresetCurve } from '@/core/audioEffect';
import { borderWidth, space, useColors } from '@/design';

interface EqMiniCurveProps {
    /** 均衡预设完整 id；null = 自定义 */
    presetId: string | null;
    /** 宽度（dp）；不传时撑满父容器宽 */
    width?: number;
    /** 高度（dp），默认 space.xl */
    height?: number;
    /** 线条色，默认 primary；未选中的格子用 textSecondary */
    tone?: 'primary' | 'textSecondary';
}

/** 1/6 倍频程：约 60 个点，小图足够平滑；模块常量保证 useEqPresetCurve 拿到稳定引用 */
const GRID = frequencyGrid(6);
const MIN_HZ = 20;
const MAX_HZ = 20000;
const MIN_RANGE_DB = 12;
const MAX_RANGE_DB = 24;
/** 渐变填充顶端的不透明度（只用透明度，颜色跟随线条） */
const FILL_OPACITY = 0.15;
const STROKE_WIDTH = borderWidth.hairline * 1.5;

function xOf(hz: number, width: number): number {
    return (Math.log(hz / MIN_HZ) / Math.log(MAX_HZ / MIN_HZ)) * width;
}

const EqMiniCurve = memo(function EqMiniCurveBase({
    presetId,
    width: fixedWidth,
    height = space.xl,
    tone = 'primary',
}: EqMiniCurveProps) {
    const colors = useColors();
    const curve = useEqPresetCurve(presetId, GRID);
    const [measured, setMeasured] = useState(0);
    const width = fixedWidth ?? measured;
    const color = colors[tone];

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
    const mid = height / 2;
    const scale = (mid - STROKE_WIDTH) / range;

    let line = '';
    if (width > 0) {
        GRID.forEach((hz, i) => {
            const x = xOf(hz, width).toFixed(1);
            const y = (mid - dbAt(i) * scale).toFixed(1);
            line += `${i === 0 ? 'M' : 'L'}${x},${y}`;
        });
    }
    const fill = line ? `${line}L${width},${height}L0,${height}Z` : '';

    return (
        <View
            style={[styles.root, { height }, fixedWidth ? { width } : null]}
            onLayout={
                fixedWidth
                    ? undefined
                    : (e: LayoutChangeEvent) =>
                          setMeasured(e.nativeEvent.layout.width)
            }
            importantForAccessibility="no-hide-descendants"
            accessibilityElementsHidden
        >
            {width > 0 ? (
                <Svg width={width} height={height}>
                    <Defs>
                        <LinearGradient id="fill" x1="0" y1="0" x2="0" y2="1">
                            <Stop
                                offset="0"
                                stopColor={color}
                                stopOpacity={FILL_OPACITY}
                            />
                            <Stop
                                offset="1"
                                stopColor={color}
                                stopOpacity={0}
                            />
                        </LinearGradient>
                    </Defs>
                    <Path d={fill} fill="url(#fill)" />
                    <Path
                        d={line}
                        fill="none"
                        stroke={color}
                        strokeWidth={STROKE_WIDTH}
                        strokeLinejoin="round"
                    />
                </Svg>
            ) : null}
        </View>
    );
});

const styles = StyleSheet.create({
    root: {
        alignSelf: 'stretch',
    },
});

export { EqMiniCurve };
