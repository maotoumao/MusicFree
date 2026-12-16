/**
 * 音效宫格的一格：线条小图 + 名称（+ 包名副标题）；选中时整格转 primary、名称加粗、前面加圆点
 * 宫格行撑高时格子跟着撑高，内容居中；单选语义（radio）；props 全是原始值，宫格随选中项重渲染时没变的格子不重渲染
 * 紧凑密度（播放页选择面板）不设最小高度，按内容高：面板只有八成屏高，要一屏放得下内置音效和一行导入音效
 */
import { memo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { usePressAnimation } from '@/components/hooks/usePressAnimation';
import { SoundMark, type SoundMarkKind } from '@/components/ui/SoundMark';
import { Text } from '@/components/ui/Text';
import { layout, pressScale, radius, space, useColors } from '@/design';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

/** 选中圆点的直径：一个半 xs 间距 */
const DOT_SIZE = space.xs * 1.5;

interface EffectTileProps {
    /** 预设完整 id；null = 「无」 */
    id: string | null;
    name: string;
    /** 所属音效包（导入的音效才有） */
    packName?: string;
    mark: SoundMarkKind;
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
    mark,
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
            <SoundMark kind={mark} color={tint} />
            <View style={styles.nameRow}>
                {selected ? (
                    <View
                        style={[
                            styles.dot,
                            { backgroundColor: colors.primary },
                        ]}
                    />
                ) : null}
                <Text
                    size="sm"
                    weight={selected ? 'bold' : 'medium'}
                    color={tint}
                    numberOfLines={1}
                    style={styles.name}
                >
                    {name}
                </Text>
            </View>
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
        justifyContent: 'center',
        gap: space.xs,
        paddingHorizontal: space.xs,
        minHeight: layout.listRowMinHeight + space.lg,
        paddingVertical: space.xs,
        borderRadius: radius.lg,
    },
    tileCompact: {
        minHeight: 0,
    },
    nameRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.xs,
        maxWidth: '100%',
    },
    dot: {
        width: DOT_SIZE,
        height: DOT_SIZE,
        borderRadius: radius.full,
    },
    name: {
        flexShrink: 1,
    },
});

export { EffectTile };
