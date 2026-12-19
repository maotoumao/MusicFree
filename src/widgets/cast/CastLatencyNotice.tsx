/**
 * 投放时调音效的延迟说明（「调整后约 N 秒生效」）：音效页与音效快捷面板共用
 * 不在投放或延迟还没测出时不渲染
 */
import { memo } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { Icon } from '@/components/ui/Icon';
import { Text } from '@/components/ui/Text';
import { useCastNoticeSeconds } from '@/core/cast';
import { space } from '@/design';
import { useT } from '@/i18n';

interface CastLatencyNoticeProps {
    /** 带投放小图标（音效页）；快捷面板空间紧，只放一行小字 */
    withIcon?: boolean;
    style?: StyleProp<ViewStyle>;
}

export const CastLatencyNotice = memo(function CastLatencyNoticeBase({
    withIcon = false,
    style,
}: CastLatencyNoticeProps) {
    const t = useT();
    const seconds = useCastNoticeSeconds();
    if (seconds === null) {
        return null;
    }
    return (
        <View style={[styles.root, style]}>
            {withIcon ? (
                <Icon name="cast" size="sm" color="textSecondary" />
            ) : null}
            <Text
                size={withIcon ? 'sm' : 'xs'}
                color="textSecondary"
                style={styles.text}
            >
                {t('cast.latencyNotice', { seconds })}
            </Text>
        </View>
    );
});

const styles = StyleSheet.create({
    root: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.sm,
    },
    text: {
        flexShrink: 1,
    },
});
