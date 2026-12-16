/**
 * 关闭态横幅：「音效已关闭，当前播放原声 ›」，整条可点，点了打开音效
 * 只放在均衡器 / 音效两个 tab 顶部（音效包 tab 不受总开关影响）
 */
import { Pressable, StyleSheet } from 'react-native';
import Animated from 'react-native-reanimated';

import { usePressAnimation } from '@/components/hooks/usePressAnimation';
import { Icon } from '@/components/ui/Icon';
import { Text } from '@/components/ui/Text';
import { audioEffect } from '@/core/audioEffect';
import { layout, pressScale, radius, space, useColors } from '@/design';
import { useT } from '@/i18n';

function OffBanner() {
    const t = useT();
    const colors = useColors();
    const { animatedStyle, onPressIn, onPressOut } = usePressAnimation(
        pressScale.subtle,
    );
    const label = t('audioEffect.offBanner');
    return (
        <Pressable
            onPress={() => audioEffect.setEnabled(true)}
            onPressIn={onPressIn}
            onPressOut={onPressOut}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityHint={t('audioEffect.a11y.turnOn')}
            style={styles.root}
        >
            <Animated.View
                style={[
                    styles.banner,
                    { backgroundColor: colors.surfaceVariant },
                    animatedStyle,
                ]}
            >
                <Icon name="power" size="sm" color="textSecondary" />
                <Text size="sm" numberOfLines={2} style={styles.label}>
                    {label}
                </Text>
                <Icon name="chevron-right" size="sm" color="textSecondary" />
            </Animated.View>
        </Pressable>
    );
}

const styles = StyleSheet.create({
    root: {
        marginHorizontal: layout.screenGutter,
        marginVertical: space.md,
    },
    banner: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: space.sm,
        minHeight: layout.listRowDenseMinHeight,
        paddingHorizontal: space.md,
        borderRadius: radius.lg,
    },
    label: {
        flexShrink: 1,
    },
});

export { OffBanner };
