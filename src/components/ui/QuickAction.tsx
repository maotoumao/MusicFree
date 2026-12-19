/**
 * 快捷键：圆角底色方块 + 图标，方块下方是文字；一排等宽并列（QuickActionRow）
 * 方块底色把快捷键和下面的列表行区分开（参考 QQ 音乐 / 咪咕 / 酷我的播放页「更多」）
 *
 * 对齐：每格定宽 = 方块 + 两侧各半个 space.lg，整行左右留 space.sm、两端对齐，
 * 首尾两格方块的外缘落在 16dp 内容线上（8 + 8 = 16），与封面、列表行图标左缘对齐；
 * 屏宽不够放下 5 格（< 356dp）时格子等比收窄，方块跟着缩小，对齐不变
 */
import { Pressable, StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { usePressFade } from '@/components/hooks/usePressFade';
import { layout, radius, space, useColors } from '@/design';

import { Icon } from './Icon';
import { Text } from './Text';

import type { IconName } from './icons.generated';
import type { ReactNode } from 'react';

interface QuickActionProps {
    icon: IconName;
    label: string;
    onPress: () => void;
    /** 状态开着（已收藏 / 定时中 / 倍速不是 1×）：图标与文字用强调色 */
    accent?: boolean;
    /** 给出即为 toggle 语义（读屏报选中态），如收藏 */
    checked?: boolean;
    /** 文字是短标签或当前值时，读屏名报完整的功能名 */
    accessibilityLabel?: string;
    accessibilityValue?: string;
}

/** 方块边长：比 44 的命中下限再大一档，方块本身即命中区 */
const TILE_SIZE = layout.hitTarget + space.sm;
/** 每格定宽：方块两侧各留 space.sm（= 半个 space.lg），标签在这个宽度内换行 */
const CELL_WIDTH = TILE_SIZE + space.lg;

function QuickAction({
    icon,
    label,
    onPress,
    accent = false,
    checked,
    accessibilityLabel,
    accessibilityValue,
}: QuickActionProps) {
    const colors = useColors();
    const { overlayStyle, onPressIn, onPressOut } = usePressFade();
    const tone = accent ? 'primary' : 'text';
    return (
        <Pressable
            onPress={onPress}
            onPressIn={onPressIn}
            onPressOut={onPressOut}
            accessibilityRole={
                checked === undefined ? 'button' : 'togglebutton'
            }
            accessibilityLabel={accessibilityLabel ?? label}
            accessibilityState={checked === undefined ? undefined : { checked }}
            accessibilityValue={
                accessibilityValue !== undefined
                    ? { text: accessibilityValue }
                    : undefined
            }
            style={styles.action}
        >
            <View
                style={[
                    styles.tile,
                    { backgroundColor: colors.surfaceVariant },
                ]}
            >
                <Animated.View
                    pointerEvents="none"
                    style={[
                        StyleSheet.absoluteFill,
                        { backgroundColor: colors.ripple },
                        overlayStyle,
                    ]}
                />
                <Icon name={icon} size="lg" color={tone} />
            </View>
            {/*
             * 最多两行、按词换行，再长才省略
             * tight 行高：不传时走原生字体度量，「1.25×」这类纯拉丁标签会比中文标签高出一截
             */}
            <Text
                size="xs"
                lineHeight="tight"
                numberOfLines={2}
                color={tone}
                android_hyphenationFrequency="normal"
                style={styles.label}
            >
                {label}
            </Text>
        </Pressable>
    );
}

/** 一排快捷键：两端对齐，首尾两格方块贴内容线 */
function QuickActionRow({ children }: { children: ReactNode }) {
    return <View style={styles.row}>{children}</View>;
}

const styles = StyleSheet.create({
    row: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        paddingHorizontal: space.sm,
        paddingBottom: space.sm,
    },
    action: {
        width: CELL_WIDTH,
        // 极窄窗口放不下 5 × 68 时等比收窄，方块跟着缩、两侧留白不变，首尾仍贴内容线
        flexShrink: 1,
        alignItems: 'center',
        // 顶对齐：同排有文字换成两行时，各格方块仍在同一水平线
        justifyContent: 'flex-start',
        gap: space.sm,
        paddingVertical: space.xs,
    },
    tile: {
        // 宽度 = 格宽 − 两侧 space.sm：常规宽度下正好是 TILE_SIZE，窄屏时同步缩小
        alignSelf: 'stretch',
        marginHorizontal: space.sm,
        aspectRatio: 1,
        borderRadius: radius.lg,
        overflow: 'hidden',
        alignItems: 'center',
        justifyContent: 'center',
    },
    label: {
        textAlign: 'center',
    },
});

export { QuickAction, QuickActionRow };
