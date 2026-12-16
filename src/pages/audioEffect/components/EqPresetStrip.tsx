/**
 * 均衡预设条：横滑单选 chip（原声、自定义、内置预设、音效包预设，选中项自动滚进视野）
 * 右侧一条竖向发丝线隔开两个按钮：「全部预设」网格、⋯ 菜单（导出当前预设 / 所有频段归零）
 */
import { StyleSheet, View } from 'react-native';

import { ChipRow } from '@/components/ui/ChipRow';
import { IconButton } from '@/components/ui/IconButton';
import { useEqPresetId } from '@/core/audioEffect';
import { borderWidth, layout, space, useColors } from '@/design';
import { useT } from '@/i18n';
import { useEqPresetOptions } from '@/widgets/hooks/useEqPresetOptions';

interface EqPresetStripProps {
    /** 选中某项（null = 自定义） */
    onSelect: (presetId: string | null) => void;
    /** 打开全部预设网格 */
    onOpenAll: () => void;
    /** 打开 ⋯ 菜单 */
    onMore: () => void;
}

/** 「自定义」的 chip key：预设 id 都带 `/`，不会撞 */
const CUSTOM_KEY = 'custom';

function EqPresetStrip({ onSelect, onOpenAll, onMore }: EqPresetStripProps) {
    const t = useT();
    const colors = useColors();
    const options = useEqPresetOptions();
    const presetId = useEqPresetId();
    const items = options.map(o => ({
        key: o.presetId ?? CUSTOM_KEY,
        label: o.label,
    }));
    return (
        <View style={styles.root}>
            <View style={styles.chips}>
                <ChipRow
                    items={items}
                    activeKey={presetId ?? CUSTOM_KEY}
                    onSelect={key => onSelect(key === CUSTOM_KEY ? null : key)}
                />
            </View>
            <View
                style={[styles.divider, { backgroundColor: colors.border }]}
            />
            <IconButton
                icon="layout-grid"
                onPress={onOpenAll}
                accessibilityLabel={t('audioEffect.a11y.allPresets')}
            />
            <IconButton
                icon="ellipsis-vertical"
                onPress={onMore}
                accessibilityLabel={t('common.more')}
            />
        </View>
    );
}

const styles = StyleSheet.create({
    root: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingRight: space.xs,
    },
    chips: {
        flex: 1,
    },
    divider: {
        width: borderWidth.hairline,
        height: layout.chipHeight - space.md,
    },
});

export { EqPresetStrip };
