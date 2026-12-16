/**
 * 音效宫格：常规 3 列、紧凑 4 列，两组——「内置音效」（先「无」，再按引擎下发的顺序）与「已导入音效」（只在装了带音效的包时出现，组标题带「管理 ›」）
 * 点格子选它；再点已选中的格子打开调节面板（「无」没有可调的）
 * 常规密度下各行均分剩余高度（父级给多高就撑多高，没有导入组时格子自然变大）；紧凑密度（播放页选择面板）不撑高，
 * 格子按内容高、行间与组间留白，组标题用小号灰字；4 列让常见手机一屏放得下内置音效和一行导入音效，放不下由面板滚动
 * 只订阅音效列表与选中的 id：拖旋钮时宫格不重渲染
 */
import { useCallback } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Icon } from '@/components/ui/Icon';
import { Text } from '@/components/ui/Text';
import {
    audioEffect,
    useCurrentEffectId,
    useEffectPresets,
} from '@/core/audioEffect';
import { borderWidth, layout, opacity, space, useColors } from '@/design';
import { useT } from '@/i18n';
import { usePresetLabel } from '@/widgets/hooks/usePresetLabel';
import { showEffectParamsPanel } from '@/widgets/overlays/EffectParamsPanel';

import { effectIconOf } from './effectIcon';
import { EffectTile } from './EffectTile';

import type { IconName } from '@/components/ui/icons.generated';
import type { ReactNode } from 'react';

interface EffectGridProps {
    /** 紧凑密度：4 列，格子不撑高、按内容高，组标题用小号灰字 */
    compact?: boolean;
    /** 关闭态：格子不可点、无障碍标 disabled（变暗由调用方负责） */
    disabled?: boolean;
    /** 「已导入音效」组标题右侧的「管理 ›」；不给就不显示 */
    onManagePacks?: () => void;
}

interface TileModel {
    id: string | null;
    name: string;
    packName?: string;
    icon: IconName;
    accessibilityLabel: string;
}

const COLUMNS = 3;
const COMPACT_COLUMNS = 4;

function chunk<T>(items: readonly T[], size: number): T[][] {
    const rows: T[][] = [];
    for (let i = 0; i < items.length; i += size) {
        rows.push(items.slice(i, i + size));
    }
    return rows;
}

function EffectGrid({
    compact = false,
    disabled = false,
    onManagePacks,
}: EffectGridProps) {
    const t = useT();
    const colors = useColors();
    const presetLabel = usePresetLabel();
    const presets = useEffectPresets();
    const currentId = useCurrentEffectId();
    const columns = compact ? COMPACT_COLUMNS : COLUMNS;

    const onTilePress = useCallback((id: string | null, selected: boolean) => {
        if (!selected) {
            audioEffect.selectEffect(id);
        } else if (id !== null) {
            showEffectParamsPanel();
        }
    }, []);

    const noneName = t('media.audioEffect.none');
    const builtin: TileModel[] = [
        {
            id: null,
            name: noneName,
            icon: effectIconOf(null),
            accessibilityLabel: noneName,
        },
    ];
    const imported: TileModel[] = [];
    for (const preset of presets) {
        const name = presetLabel(preset);
        if (preset.builtin) {
            builtin.push({
                id: preset.id,
                name,
                icon: effectIconOf(preset),
                accessibilityLabel: name,
            });
        } else {
            // 单个 wav 导入时包名与预设名都取文件名：相同就不再重复写包名
            const packName =
                preset.packName && preset.packName !== name
                    ? preset.packName
                    : undefined;
            imported.push({
                id: preset.id,
                name,
                packName,
                icon: effectIconOf(preset),
                accessibilityLabel: packName
                    ? t('effectGrid.a11y.effectFromPack', {
                          name,
                          pack: packName,
                      })
                    : name,
            });
        }
    }

    const renderGroup = (
        title: string,
        tiles: readonly TileModel[],
        trailing?: ReactNode,
    ) => {
        const rows = chunk(tiles, columns);
        return (
            <View style={!compact && { flexGrow: rows.length }}>
                <View
                    style={[
                        styles.groupHead,
                        compact && styles.groupHeadCompact,
                    ]}
                >
                    <Text
                        size={compact ? 'sm' : 'md'}
                        weight={compact ? 'medium' : 'bold'}
                        color={compact ? 'textSecondary' : 'text'}
                        accessibilityRole="header"
                    >
                        {title}
                    </Text>
                    {trailing}
                </View>
                <View style={compact ? styles.rowsCompact : styles.rows}>
                    {rows.map((row, index) => (
                        <View
                            key={index}
                            style={[styles.row, !compact && styles.rowGrow]}
                        >
                            {row.map(tile => (
                                <EffectTile
                                    key={tile.id ?? 'none'}
                                    id={tile.id}
                                    name={tile.name}
                                    packName={tile.packName}
                                    icon={tile.icon}
                                    compact={compact}
                                    selected={tile.id === currentId}
                                    disabled={disabled}
                                    accessibilityLabel={tile.accessibilityLabel}
                                    onPress={onTilePress}
                                />
                            ))}
                            {/* 末行补空位，格子宽度保持等分 */}
                            {row.length < columns
                                ? Array.from(
                                      { length: columns - row.length },
                                      (_, i) => (
                                          <View
                                              key={`pad-${i}`}
                                              style={styles.pad}
                                          />
                                      ),
                                  )
                                : null}
                        </View>
                    ))}
                </View>
            </View>
        );
    };

    const manage = onManagePacks ? (
        <Pressable
            onPress={onManagePacks}
            disabled={disabled}
            hitSlop={space.sm}
            accessibilityRole="button"
            accessibilityState={{ disabled }}
            style={({ pressed }) => [
                styles.manage,
                pressed && { opacity: opacity.pressed },
            ]}
        >
            <Text size="sm" color="textSecondary">
                {t('effectGrid.manage')}
            </Text>
            <Icon name="chevron-right" size="sm" color="textSecondary" />
        </Pressable>
    ) : undefined;

    return (
        <View accessibilityRole="radiogroup" style={!compact && styles.grow}>
            {renderGroup(t('effectGrid.builtinGroup'), builtin)}
            {imported.length > 0 ? (
                <>
                    <View
                        style={[
                            styles.divider,
                            compact && styles.dividerCompact,
                            { backgroundColor: colors.border },
                        ]}
                    />
                    {renderGroup(
                        t('effectGrid.importedGroup'),
                        imported,
                        manage,
                    )}
                </>
            ) : null}
        </View>
    );
}

const styles = StyleSheet.create({
    grow: {
        flexGrow: 1,
    },
    groupHead: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        minHeight: layout.hitTarget,
        paddingHorizontal: layout.screenGutter,
    },
    // 小号组标题用不着整行命中高度（「管理 ›」自带 hitSlop，点按区仍够）；与下面的格子留开一档
    groupHeadCompact: {
        minHeight: space['2xl'],
        marginBottom: space.sm,
    },
    rows: {
        flexGrow: 1,
    },
    rowsCompact: {
        gap: space.md,
    },
    row: {
        flexDirection: 'row',
        // 格子自带 space.xs 横向内距，这里补齐到内容线
        paddingHorizontal: layout.screenGutter - space.xs,
    },
    rowGrow: {
        flexGrow: 1,
    },
    // 与格子同样的横向内距：flex 分配宽度时内距计入，缺了它末行不满时格子会偏离上方列中心
    pad: {
        flex: 1,
        paddingHorizontal: space.xs,
    },
    manage: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.xs,
    },
    divider: {
        height: borderWidth.hairline,
        marginHorizontal: layout.screenGutter,
        marginVertical: space.xs,
    },
    dividerCompact: {
        marginVertical: space.lg,
    },
});

export { EffectGrid };
