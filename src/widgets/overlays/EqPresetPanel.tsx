/**
 * 全部均衡预设（底部 Panel）：3 列网格，每格是迷你曲线加名称；选中的格子 primary 描边、加 ✓
 * 点格子即切换、面板不收：选预设要边听边比，由用户自己关
 * 顺序与音效页的预设条一致（useEqPresetOptions）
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
import { EqMiniCurve } from '@/widgets/audioEffect/EqMiniCurve';
import { useEqPresetOptions } from '@/widgets/hooks/useEqPresetOptions';

import type { OverlayProps } from '@/components/overlay';
import type { EqPresetOption } from '@/widgets/hooks/useEqPresetOptions';

interface EqPresetPanelOptions {
    /** 选中某项时调（null = 自定义）；缺省直接切换。音效页传入以便关闭态时拦下 */
    onSelect?: (presetId: string | null) => void;
}

const COLUMNS = 3;
const SELECTED_BORDER = borderWidth.hairline * 2;

function selectDirectly(presetId: string | null): void {
    if (presetId === null) {
        audioEffect.selectEqCustom();
    } else {
        audioEffect.selectEqPreset(presetId);
    }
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
    const colors = useColors();
    return (
        <Pressable
            onPress={onPress}
            accessibilityRole="radio"
            accessibilityState={{ checked: selected }}
            accessibilityLabel={option.label}
            style={({ pressed }) => [
                styles.tile,
                selected
                    ? {
                          backgroundColor: colors.primarySoft,
                          borderColor: colors.primary,
                      }
                    : {
                          backgroundColor: colors.surfaceVariant,
                          borderColor: 'transparent',
                      },
                pressed ? styles.pressed : null,
            ]}
        >
            <EqMiniCurve
                presetId={option.presetId}
                tone={selected ? 'primary' : 'textSecondary'}
            />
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

function EqPresetPanelView({
    payload,
    close,
}: OverlayProps<EqPresetPanelOptions, void>) {
    const t = useT();
    const options = useEqPresetOptions();
    const presetId = useEqPresetId();
    const select = payload.onSelect ?? selectDirectly;

    const rows: (EqPresetOption | null)[][] = [];
    for (let i = 0; i < options.length; i += COLUMNS) {
        const row: (EqPresetOption | null)[] = options.slice(i, i + COLUMNS);
        // 末行补空位，格子保持等宽
        while (row.length < COLUMNS) row.push(null);
        rows.push(row);
    }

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
                            {row.map((option, c) =>
                                option ? (
                                    <PresetTile
                                        key={option.presetId ?? ''}
                                        option={option}
                                        selected={option.presetId === presetId}
                                        onPress={() => select(option.presetId)}
                                    />
                                ) : (
                                    <View
                                        key={`empty-${c}`}
                                        style={styles.filler}
                                    />
                                ),
                            )}
                        </View>
                    ))}
                </View>
                <Text size="xs" color="textSecondary">
                    {t('eqPresetPanel.hint')}
                </Text>
            </ScrollView>
        </View>
    );
}

const openEqPresetPanel = definePanel(EqPresetPanelView);

/** 打开全部均衡预设面板 */
function showEqPresetPanel(options: EqPresetPanelOptions = {}) {
    return openEqPresetPanel(options);
}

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
    tile: {
        flex: 1,
        alignItems: 'center',
        gap: space.xs,
        padding: space.sm,
        borderRadius: radius.lg,
        borderWidth: SELECTED_BORDER,
    },
    tileLabel: {
        maxWidth: '100%',
    },
    filler: {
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
