/**
 * 音效宫格：3 列，两组——「内置音效」（先「无」，再按引擎下发的顺序）与「已导入音效」（只在装了带音效的包时出现，组标题带「管理 ›」）
 * 点格子选它；再点已选中的格子打开调节面板（「无」没有可调的）
 * 常规密度下各行均分剩余高度（父级给多高就撑多高，没有导入组时格子自然变大）；紧凑密度（播放页选择面板）不撑高，
 * 格子按内容高、组标题行收矮，八成屏高的面板里一屏放得下内置音效和一行导入音效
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

import { EffectTile } from './EffectTile';
import { soundMarkKindOf } from './soundMarkKind';

import type { SoundMarkKind } from '@/components/ui/SoundMark';
import type { ReactNode } from 'react';

interface EffectGridProps {
    /** 紧凑密度：格子不撑高、按内容高，组标题用小号灰字、行收矮 */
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
    mark: SoundMarkKind;
    accessibilityLabel: string;
}

const COLUMNS = 3;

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
            mark: 'none',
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
                mark: soundMarkKindOf(preset),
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
                mark: soundMarkKindOf(preset),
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
        const rows = chunk(tiles, COLUMNS);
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
                                mark={tile.mark}
                                compact={compact}
                                selected={tile.id === currentId}
                                disabled={disabled}
                                accessibilityLabel={tile.accessibilityLabel}
                                onPress={onTilePress}
                            />
                        ))}
                        {/* 末行补空位，格子宽度保持三分之一 */}
                        {row.length < COLUMNS
                            ? Array.from(
                                  { length: COLUMNS - row.length },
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
    // 小号组标题用不着整行命中高度；「管理 ›」自带 hitSlop，点按区仍够
    groupHeadCompact: {
        minHeight: space['2xl'],
    },
    row: {
        flexDirection: 'row',
        // 格子自带 space.xs 横向内距，这里补齐到内容线
        paddingHorizontal: layout.screenGutter - space.xs,
    },
    rowGrow: {
        flexGrow: 1,
    },
    pad: {
        flex: 1,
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
});

export { EffectGrid };
