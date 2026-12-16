/**
 * 音效宫格的一格：圆形底座里居中一个图标 + 名称（+ 包名副标题）
 * 选中时底座转 primarySoft、图标与名称转 primary、名称加粗、底座右上角的圆环边上加圆点（不占名称的宽度，名称始终居中）
 * 内容顶部对齐：同一行的图标在同一水平线，有无包名副标题都不影响；宫格行撑高时空余留在下方；单选语义（radio）；props 全是原始值，宫格随选中项重渲染时没变的格子不重渲染
 * 紧凑密度（播放页选择面板）不设最小高度，按内容高（面板可滚动）；四列较窄，名称最多两行居中，窄屏英文名不截断
 */
import { memo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { usePressAnimation } from '@/components/hooks/usePressAnimation';
import { Icon } from '@/components/ui/Icon';
import { Text } from '@/components/ui/Text';
import {
    iconSize,
    layout,
    pressScale,
    radius,
    space,
    useColors,
} from '@/design';

import type { IconName } from '@/components/ui/icons.generated';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

/** 选中圆点的直径：一个半 xs 间距 */
const DOT_SIZE = space.xs * 1.5;
/** 图标底座直径：lg 图标四周各留 space.sm */
const WELL_SIZE = iconSize.lg + space.sm * 2;
/** 选中圆点离底座外框右 / 上的距离：圆心压在圆环右上 45° 处 */
const DOT_INSET = Math.round(
    WELL_SIZE * (0.5 - Math.SQRT1_2 / 2) - DOT_SIZE / 2,
);

interface EffectTileProps {
    /** 预设完整 id；null = 「无」 */
    id: string | null;
    name: string;
    /** 所属音效包（导入的音效才有） */
    packName?: string;
    icon: IconName;
    /** 紧凑密度：不设最小高度 */
    compact: boolean;
    selected: boolean;
    disabled: boolean;
    accessibilityLabel: string;
    onPress: (id: string | null, selected: boolean) => void;
}

const EffectTile = memo(function EffectTileBase({
    id,
    name,
    packName,
    icon,
    compact,
    selected,
    disabled,
    accessibilityLabel,
    onPress,
}: EffectTileProps) {
    const colors = useColors();
    // 变暗交给外层（关闭态整块降透明度），这里只管按压反馈
    const { animatedStyle, onPressIn, onPressOut } = usePressAnimation(
        pressScale.subtle,
    );
    const tint = selected ? 'primary' : 'text';
    return (
        <AnimatedPressable
            onPress={() => onPress(id, selected)}
            onPressIn={onPressIn}
            onPressOut={onPressOut}
            disabled={disabled}
            accessibilityRole="radio"
            accessibilityLabel={accessibilityLabel}
            accessibilityState={{ checked: selected, disabled }}
            style={[styles.tile, compact && styles.tileCompact, animatedStyle]}
        >
            <View
                style={[
                    styles.well,
                    {
                        backgroundColor: selected
                            ? colors.primarySoft
                            : colors.surfaceVariant,
                    },
                ]}
            >
                <Icon name={icon} size="lg" color={tint} />
                {selected ? (
                    <View
                        style={[
                            styles.dot,
                            { backgroundColor: colors.primary },
                        ]}
                    />
                ) : null}
            </View>
            <Text
                size="sm"
                weight={selected ? 'bold' : 'medium'}
                color={tint}
                numberOfLines={compact ? 2 : 1}
                style={styles.name}
            >
                {name}
            </Text>
            {packName ? (
                <Text size="xs" color="textSecondary" numberOfLines={1}>
                    {packName}
                </Text>
            ) : null}
        </AnimatedPressable>
    );
});

const styles = StyleSheet.create({
    tile: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'flex-start',
        gap: space.xs,
        paddingHorizontal: space.xs,
        minHeight: layout.listRowMinHeight + space.lg,
        paddingVertical: space.xs,
        borderRadius: radius.lg,
    },
    tileCompact: {
        minHeight: 0,
    },
    well: {
        width: WELL_SIZE,
        height: WELL_SIZE,
        borderRadius: radius.full,
        alignItems: 'center',
        justifyContent: 'center',
    },
    name: {
        textAlign: 'center',
    },
    // 圆心约落在底座圆环右上 45° 处
    dot: {
        position: 'absolute',
        top: DOT_INSET,
        right: DOT_INSET,
        width: DOT_SIZE,
        height: DOT_SIZE,
        borderRadius: radius.full,
    },
});

export { EffectTile };
