/**
 * 全部均衡预设（底部 Panel）：除自定义外的预设排 3 列等大网格（迷你曲线 + 单行名称），「自定义」放最后单独占一行
 * 选中的块 primary 描边；网格块右上角加 ✓，自定义行右侧给「去调音台调节 ›」
 * 点块即切换、面板不收：选预设要边听边比，由用户自己关
 * 已选中自定义时再点一次 = 去调音台：面板收起并跳到音效页的均衡器 tab；本来就在音效页时只收起面板
 * 顺序与音效页的预设条一致（useEqPresetOptions）
 * 面板渲染在 OverlayHost 里（导航树之外），跳页走 navigationRef
 */
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { definePanel } from '@/components/overlay';
import { Icon } from '@/components/ui/Icon';
import { IconButton, iconButtonEdgeInset } from '@/components/ui/IconButton';
import { Text } from '@/components/ui/Text';
import { audioEffect, useEqPresetId } from '@/core/audioEffect';
import {
    borderWidth,
    layout,
    opacity,
    radius,
    space,
    useColors,
} from '@/design';
import { useT } from '@/i18n';
import { navigationRef } from '@/infra/navigation';
import { EqMiniCurve } from '@/widgets/audioEffect/EqMiniCurve';
import { useEqPresetOptions } from '@/widgets/hooks/useEqPresetOptions';

import type { OverlayProps } from '@/components/overlay';
import type { EqPresetOption } from '@/widgets/hooks/useEqPresetOptions';

interface EqPresetPanelOptions {
    /** 调音台（音效页）就在面板下面：已选中自定义时再点只收起面板，也不显示「打开调音台」提示 */
    mixerOnScreen?: boolean;
}

const COLUMNS = 3;
const SELECTED_BORDER = borderWidth.hairline * 2;
/** 自定义行的迷你曲线宽：与快捷面板行首小图同宽 */
const CUSTOM_CURVE_WIDTH = space['3xl'];

function chunk<T>(items: readonly T[], size: number): T[][] {
    const rows: T[][] = [];
    for (let i = 0; i < items.length; i += size) {
        rows.push(items.slice(i, i + size));
    }
    return rows;
}

/** 选中 / 未选中的底色与描边（网格块与自定义行共用） */
function useTileColors(selected: boolean) {
    const colors = useColors();
    return selected
        ? { backgroundColor: colors.primarySoft, borderColor: colors.primary }
        : {
              backgroundColor: colors.surfaceVariant,
              borderColor: 'transparent',
          };
}

function PresetTile({
    option,
    selected,
    onPress,
}: {
    option: EqPresetOption;
    selected: boolean;
    onPress: () => void;
}) {
    const tileColors = useTileColors(selected);
    return (
        <Pressable
            onPress={onPress}
            accessibilityRole="radio"
            accessibilityState={{ checked: selected }}
            accessibilityLabel={option.label}
            style={({ pressed }) => [
                styles.card,
                styles.tile,
                tileColors,
                pressed ? styles.pressed : null,
            ]}
        >
            <EqMiniCurve
                presetId={option.presetId}
                tone={selected ? 'primary' : 'textSecondary'}
            />
            {/* 单行省略：任何名称长度都不改变块的大小 */}
            <Text
                size="sm"
                color={selected ? 'primary' : 'text'}
                numberOfLines={1}
                style={styles.tileLabel}
            >
                {option.label}
            </Text>
            {selected ? (
                <View style={styles.check}>
                    <Icon name="check" size="xs" color="primary" />
                </View>
            ) : null}
        </Pressable>
    );
}

function CustomRow({
    label,
    selected,
    leadsToMixer,
    onPress,
}: {
    label: string;
    selected: boolean;
    /** 再点会跳到调音台：选中时给提示 */
    leadsToMixer: boolean;
    onPress: () => void;
}) {
    const t = useT();
    const tileColors = useTileColors(selected);
    const hint = t('eqPresetPanel.openMixer');
    return (
        <Pressable
            onPress={onPress}
            accessibilityRole="radio"
            accessibilityState={{ checked: selected }}
            accessibilityLabel={label}
            accessibilityHint={selected && leadsToMixer ? hint : undefined}
            style={({ pressed }) => [
                styles.card,
                styles.customRow,
                tileColors,
                pressed ? styles.pressed : null,
            ]}
        >
            <EqMiniCurve
                presetId={null}
                width={CUSTOM_CURVE_WIDTH}
                tone={selected ? 'primary' : 'textSecondary'}
            />
            <Text
                size="sm"
                color={selected ? 'primary' : 'text'}
                numberOfLines={1}
                style={styles.customLabel}
            >
                {label}
            </Text>
            {selected && leadsToMixer ? (
                <>
                    <Text size="xs" color="primary" numberOfLines={1}>
                        {hint}
                    </Text>
                    <Icon name="chevron-right" size="sm" color="primary" />
                </>
            ) : null}
        </Pressable>
    );
}

function EqPresetPanelView({
    payload,
    close,
}: OverlayProps<EqPresetPanelOptions | void, void>) {
    const t = useT();
    const options = useEqPresetOptions();
    const presetId = useEqPresetId();
    const mixerOnScreen = payload ? payload.mixerOnScreen === true : false;

    const presets = options.filter(o => o.presetId !== null);
    const custom = options.find(o => o.presetId === null);
    const rows = chunk(presets, COLUMNS);
    const customSelected = presetId === null;

    const pressCustom = () => {
        if (!customSelected) {
            audioEffect.selectEqCustom();
            return;
        }
        close();
        if (!mixerOnScreen) {
            navigationRef.navigate('AudioEffect', { tab: 'equalizer' });
        }
    };

    return (
        <View style={styles.root}>
            <View style={styles.header}>
                <Text
                    size="xl"
                    weight="bold"
                    numberOfLines={1}
                    accessibilityRole="header"
                    style={styles.title}
                >
                    {t('eqPresetPanel.title')}
                </Text>
                <IconButton
                    icon="x"
                    tone="textSecondary"
                    onPress={() => close()}
                    accessibilityLabel={t('common.close')}
                />
            </View>
            <ScrollView
                style={styles.body}
                contentContainerStyle={styles.content}
            >
                <View
                    style={styles.grid}
                    accessibilityRole="radiogroup"
                    accessibilityLabel={t('eqPresetPanel.title')}
                >
                    {rows.map((row, r) => (
                        <View key={r} style={styles.row}>
                            {row.map(option => (
                                <PresetTile
                                    key={option.presetId ?? ''}
                                    option={option}
                                    selected={option.presetId === presetId}
                                    onPress={() => {
                                        if (option.presetId !== null) {
                                            audioEffect.selectEqPreset(
                                                option.presetId,
                                            );
                                        }
                                    }}
                                />
                            ))}
                            {/* 末行补空位：与块同样的内距与描边宽，flex 等分时宽度才一致 */}
                            {Array.from(
                                { length: COLUMNS - row.length },
                                (_, i) => (
                                    <View
                                        key={`pad-${i}`}
                                        style={[
                                            styles.card,
                                            styles.tile,
                                            styles.filler,
                                        ]}
                                    />
                                ),
                            )}
                        </View>
                    ))}
                    {custom ? (
                        <CustomRow
                            label={custom.label}
                            selected={customSelected}
                            leadsToMixer={!mixerOnScreen}
                            onPress={pressCustom}
                        />
                    ) : null}
                </View>
                <Text size="xs" color="textSecondary">
                    {t('eqPresetPanel.hint')}
                </Text>
            </ScrollView>
        </View>
    );
}

/** 打开全部均衡预设面板 */
const showEqPresetPanel = definePanel<EqPresetPanelOptions | void, void>(
    EqPresetPanelView,
);

const styles = StyleSheet.create({
    root: {
        flexGrow: 1,
        flexShrink: 1,
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingLeft: layout.screenGutter,
        /** 右端是贴边关闭按钮，外推后图标本体落回内容线 */
        paddingRight: iconButtonEdgeInset(layout.screenGutter),
        marginBottom: space.sm,
    },
    title: {
        flex: 1,
        marginRight: space.sm,
    },
    body: {
        flexGrow: 1,
        flexShrink: 1,
    },
    content: {
        paddingHorizontal: layout.screenGutter,
        paddingBottom: space.lg,
        gap: space.md,
    },
    grid: {
        gap: space.sm,
    },
    row: {
        flexDirection: 'row',
        gap: space.sm,
    },
    // 网格块与自定义行共用的卡片：未选中时描边透明但宽度照留，选中不改变尺寸
    card: {
        alignItems: 'center',
        gap: space.xs,
        padding: space.sm,
        borderRadius: radius.lg,
        borderWidth: SELECTED_BORDER,
    },
    // flex 1 = 基准 0 等分整行：宽度与名称长短无关
    tile: {
        flex: 1,
    },
    tileLabel: {
        maxWidth: '100%',
    },
    filler: {
        borderColor: 'transparent',
    },
    customRow: {
        flexDirection: 'row',
        gap: space.sm,
        paddingHorizontal: space.md,
    },
    customLabel: {
        flex: 1,
    },
    check: {
        position: 'absolute',
        top: space.xs,
        right: space.xs,
    },
    pressed: {
        opacity: opacity.pressed,
    },
});

export { showEqPresetPanel };
export type { EqPresetPanelOptions };
