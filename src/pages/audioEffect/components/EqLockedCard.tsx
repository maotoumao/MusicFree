/**
 * 导入的均衡预设（音效包里的）锁定说明：它不是 10 段曲线，推杆拿不出它的真实形状，
 * 推杆的位置换成这张说明，并给一个「切换到自定义」
 */
import { StyleSheet, View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Icon } from '@/components/ui/Icon';
import { Text } from '@/components/ui/Text';
import { space } from '@/design';
import { useT } from '@/i18n';

interface EqLockedCardProps {
    packName: string;
    onSwitchToCustom: () => void;
}

function EqLockedCard({ packName, onSwitchToCustom }: EqLockedCardProps) {
    const t = useT();
    return (
        <View style={styles.root}>
            <View style={styles.head}>
                <Icon name="lock-keyhole" size="md" color="textSecondary" />
                <View style={styles.copy}>
                    <Text size="md" weight="bold" accessibilityRole="header">
                        {t('audioEffect.equalizer.parametricTitle', {
                            pack: packName,
                        })}
                    </Text>
                    <Text size="sm" color="textSecondary">
                        {t('audioEffect.equalizer.packPresetHint')}
                    </Text>
                </View>
            </View>
            <Button variant="filled" tone="neutral" onPress={onSwitchToCustom}>
                {t('audioEffect.equalizer.switchToCustom')}
            </Button>
        </View>
    );
}

const styles = StyleSheet.create({
    root: {
        paddingVertical: space.xl,
        gap: space.lg,
    },
    head: {
        flexDirection: 'row',
        gap: space.md,
    },
    copy: {
        flex: 1,
        gap: space.xs,
    },
});

export { EqLockedCard };
