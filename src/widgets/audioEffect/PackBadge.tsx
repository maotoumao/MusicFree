/**
 * 音效包图标块：圆角方块里放按来源区分的图标（音效包 / Equalizer APO 均衡 / 脉冲响应）
 * 音效包列表与导入确认共用，两处同一个包看到同一个图标
 */
import { StyleSheet, View } from 'react-native';

import { Icon } from '@/components/ui/Icon';
import { layout, radius, useColors } from '@/design';

import type { IconName } from '@/components/ui/icons.generated';
import type { PackSource } from '@/core/audioEffect';

const SOURCE_ICONS: Record<PackSource, IconName> = {
    pack: 'package',
    apo: 'sliders-vertical',
    impulse: 'audio-lines',
};

function PackBadge({ source }: { source: PackSource }) {
    const colors = useColors();
    return (
        <View style={[styles.root, { backgroundColor: colors.surfaceVariant }]}>
            <Icon name={SOURCE_ICONS[source]} size="lg" color="text" />
        </View>
    );
}

const styles = StyleSheet.create({
    root: {
        width: layout.mediaThumbnail,
        height: layout.mediaThumbnail,
        borderRadius: radius.md,
        alignItems: 'center',
        justifyContent: 'center',
    },
});

export { PackBadge };
