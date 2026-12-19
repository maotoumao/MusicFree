/**
 * 播放详情页进度时间行中间的「投放到哪台设备」：强调色小图标 + 设备名，只在已连上时出现
 * 时间行不可点（压在拖动条命中区下缘），入口是顶栏已变色的投放按钮
 * 绝对定位叠在时间行中间：不参与行高计算，投放与否进度区高度都不变（矮窗口的高度预算按定高算）
 */
import { memo } from 'react';
import { StyleSheet, View } from 'react-native';

import { Icon } from '@/components/ui/Icon';
import { Text } from '@/components/ui/Text';
import { useCastState } from '@/core/cast';
import { space } from '@/design';
import { useT } from '@/i18n';

const TIME_GUTTER = 64;

export const CastTargetLabel = memo(function CastTargetLabelBase() {
    const t = useT();
    const { phase, target } = useCastState();
    if (!target || (phase !== 'prepared' && phase !== 'casting')) {
        return null;
    }
    return (
        <View
            style={styles.root}
            accessible
            accessibilityLabel={t('cast.playingOn', { name: target.name })}
        >
            <Icon name="cast" size="xs" color="coverAccent" />
            <Text
                size="xs"
                color="coverAccent"
                numberOfLines={1}
                style={styles.name}
            >
                {target.name}
            </Text>
        </View>
    );
});

const styles = StyleSheet.create({
    root: {
        position: 'absolute',
        top: 0,
        bottom: 0,
        // 两侧让出时间文字（「00:00:00」最宽约 52dp）
        left: TIME_GUTTER,
        right: TIME_GUTTER,
        flexDirection: 'row',
        justifyContent: 'center',
        alignItems: 'center',
        gap: space.xs,
    },
    name: {
        flexShrink: 1,
    },
});
