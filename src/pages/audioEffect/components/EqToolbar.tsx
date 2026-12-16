/**
 * 均衡器工具行：左「撤销」、中「按住对比」、右 ⋯ 菜单；顶部一条发丝线
 * 「按住对比」靠按下 / 松开驱动（不是点按）：按下即旁路均衡器，松开或手势被打断即恢复；
 * 通用 Button 只有 onPress，这里按 Button filled·sm 的规格自绘一个
 */
import { Pressable, StyleSheet, View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Icon } from '@/components/ui/Icon';
import { IconButton } from '@/components/ui/IconButton';
import { Text } from '@/components/ui/Text';
import { borderWidth, layout, radius, space, useColors } from '@/design';
import { useT } from '@/i18n';

interface EqToolbarProps {
    canUndo: boolean;
    onUndo: () => void;
    comparing: boolean;
    onCompareStart: () => void;
    onCompareEnd: () => void;
    onMore: () => void;
}

/** 补到 hitTarget 的命中外延（同 Button sm） */
const COMPARE_HIT_SLOP = Math.ceil(
    (layout.hitTarget - layout.controlHeight.sm) / 2,
);

function EqToolbar({
    canUndo,
    onUndo,
    comparing,
    onCompareStart,
    onCompareEnd,
    onMore,
}: EqToolbarProps) {
    const t = useT();
    const colors = useColors();
    const fg = comparing ? 'onPrimary' : 'text';
    return (
        <View style={[styles.root, { borderTopColor: colors.border }]}>
            <View style={styles.side}>
                <Button
                    variant="ghost"
                    tone="neutral"
                    size="sm"
                    icon="undo-2"
                    disabled={!canUndo}
                    onPress={onUndo}
                    accessibilityLabel={t('audioEffect.a11y.undo')}
                    style={styles.undo}
                >
                    {t('audioEffect.equalizer.undo')}
                </Button>
            </View>
            <Pressable
                onPressIn={onCompareStart}
                onPressOut={onCompareEnd}
                hitSlop={COMPARE_HIT_SLOP}
                accessibilityRole="button"
                accessibilityLabel={t('audioEffect.a11y.compare')}
                accessibilityState={{ selected: comparing }}
                style={[
                    styles.compare,
                    {
                        backgroundColor: comparing
                            ? colors.primary
                            : colors.surfaceVariant,
                    },
                ]}
            >
                <Icon name="audio-lines" size="xs" color={fg} />
                <Text
                    size="sm"
                    weight="medium"
                    color={fg}
                    lineHeight="tight"
                    numberOfLines={1}
                >
                    {comparing
                        ? t('audioEffect.equalizer.compareRelease')
                        : t('audioEffect.equalizer.compareHold')}
                </Text>
            </Pressable>
            <View style={[styles.side, styles.end]}>
                <IconButton
                    icon="ellipsis-vertical"
                    onPress={onMore}
                    edgeAlign="end"
                    accessibilityLabel={t('common.more')}
                />
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    root: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingTop: space.sm,
        borderTopWidth: borderWidth.hairline,
    },
    side: {
        flex: 1,
        alignItems: 'flex-start',
    },
    end: {
        alignItems: 'flex-end',
    },
    // ghost 按钮的文字贴回内容线
    undo: {
        marginStart: -space.lg,
    },
    compare: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: space.xs,
        minHeight: layout.controlHeight.sm,
        paddingHorizontal: space.lg,
        paddingVertical: space.xs,
        borderRadius: radius.md,
    },
});

export { EqToolbar };
