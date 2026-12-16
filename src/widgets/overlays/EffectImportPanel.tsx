/**
 * 音效包导入确认面板（组合内容，非壳）：落盘前让用户看清「这是什么包、会装进来什么」
 * 只收集决定（导入 / 取消），不执行——确认与清理由 effectImport 编排
 * 包里的文字都是外部输入：一律截断展示，不当富文本
 */
import { ScrollView, StyleSheet, View } from 'react-native';

import { definePanel } from '@/components/overlay';
import { Button } from '@/components/ui/Button';
import { Icon } from '@/components/ui/Icon';
import { IconButton, iconButtonEdgeInset } from '@/components/ui/IconButton';
import { Tag } from '@/components/ui/Tag';
import { Text } from '@/components/ui/Text';
import { borderWidth, layout, radius, space, useColors } from '@/design';
import { useT } from '@/i18n';
import { PackBadge } from '@/widgets/audioEffect/PackBadge';

import type { OverlayProps } from '@/components/overlay';
import type { ImportPreview } from '@/core/audioEffect';

/** 预设名单最多列几行：上限 32 个，全列出来面板太长，其余用省略号带过 */
const MAX_LISTED_PRESETS = 8;

function EffectImportPanelView({
    payload,
    close,
}: OverlayProps<ImportPreview, boolean>) {
    const t = useT();
    const colors = useColors();
    const { pack, presets, dropped, overwrites } = payload;
    const listed = presets.slice(0, MAX_LISTED_PRESETS);
    const byline = [pack.author, pack.license].filter(Boolean).join(' · ');
    const droppedName = (item: ImportPreview['dropped'][number]) =>
        item.name ??
        (item.index >= 0
            ? t('effectImportPanel.droppedIndex', { n: item.index + 1 })
            : t('effectImportPanel.droppedUnknown'));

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
                    {t('effectImportPanel.confirmTitle')}
                </Text>
                <IconButton
                    icon="x"
                    tone="textSecondary"
                    onPress={() => close(false)}
                    accessibilityLabel={t('common.close')}
                />
            </View>

            <ScrollView
                style={styles.body}
                contentContainerStyle={styles.content}
            >
                <View
                    style={[styles.pack, { borderBottomColor: colors.border }]}
                >
                    <PackBadge source={pack.source} />
                    <View style={styles.packText}>
                        <Text size="lg" weight="bold" numberOfLines={2}>
                            {pack.name}
                        </Text>
                        {byline ? (
                            <Text
                                size="sm"
                                color="textSecondary"
                                numberOfLines={1}
                            >
                                {byline}
                            </Text>
                        ) : null}
                    </View>
                </View>
                {pack.description ? (
                    <Text size="sm" color="textSecondary" numberOfLines={3}>
                        {pack.description}
                    </Text>
                ) : null}

                <View style={styles.group}>
                    <Text size="sm" weight="medium" color="textSecondary">
                        {t('effectImportPanel.importable', {
                            count: presets.length,
                        })}
                    </Text>
                    {listed.map(preset => (
                        <View key={preset.id} style={styles.presetRow}>
                            <Icon name="check" size="sm" color="success" />
                            <Text numberOfLines={1} style={styles.presetName}>
                                {preset.name}
                            </Text>
                            <Tag
                                label={t(
                                    `effectImportPanel.kind.${preset.kind}`,
                                )}
                            />
                        </View>
                    ))}
                    {presets.length > listed.length ? (
                        <Text size="sm" color="textSecondary">
                            …
                        </Text>
                    ) : null}
                </View>

                {dropped.length > 0 ? (
                    <View
                        style={[
                            styles.skipped,
                            { backgroundColor: colors.warningSoft },
                        ]}
                    >
                        <Icon name="triangle-alert" size="sm" color="warning" />
                        <View style={styles.skippedText}>
                            <Text size="sm" weight="bold" color="warning">
                                {t('effectImportPanel.skipped', {
                                    count: dropped.length,
                                })}
                            </Text>
                            {dropped.slice(0, MAX_LISTED_PRESETS).map(item => (
                                <Text
                                    key={`${item.index}-${item.id ?? ''}`}
                                    size="sm"
                                    numberOfLines={1}
                                >
                                    {t('effectImportPanel.droppedItem', {
                                        name: droppedName(item),
                                        reason: t(
                                            `effectImportPanel.dropReason.${item.reason}`,
                                        ),
                                    })}
                                </Text>
                            ))}
                            {dropped.length > MAX_LISTED_PRESETS ? (
                                <Text size="sm">…</Text>
                            ) : null}
                        </View>
                    </View>
                ) : null}

                {overwrites ? (
                    <Text size="sm" color="textSecondary">
                        {t('effectImportPanel.overwrites')}
                    </Text>
                ) : null}
            </ScrollView>

            <View style={styles.actions}>
                <Button
                    variant="outline"
                    tone="neutral"
                    style={styles.actionBtn}
                    onPress={() => close(false)}
                >
                    {t('common.cancel')}
                </Button>
                <Button
                    variant="filled"
                    tone="primary"
                    style={styles.actionBtn}
                    onPress={() => close(true)}
                >
                    {overwrites
                        ? t('effectImportPanel.confirmOverwrite')
                        : t('effectImportPanel.confirm')}
                </Button>
            </View>
        </View>
    );
}

/** 导入确认：`await showEffectImportPanel(preview)` → true 导入；取消 / 返回键 / backdrop 为 false 或 undefined */
export const showEffectImportPanel = definePanel(EffectImportPanelView);

const styles = StyleSheet.create({
    root: {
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
        flexShrink: 1,
    },
    content: {
        paddingHorizontal: layout.screenGutter,
        gap: space.md,
    },
    pack: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        paddingBottom: space.md,
        borderBottomWidth: borderWidth.hairline,
    },
    packText: {
        flex: 1,
        gap: space.xs,
    },
    group: {
        gap: space.sm,
    },
    presetRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.sm,
    },
    presetName: {
        flex: 1,
    },
    skipped: {
        flexDirection: 'row',
        gap: space.sm,
        padding: space.md,
        borderRadius: radius.lg,
    },
    skippedText: {
        flex: 1,
        gap: space.xs,
    },
    actions: {
        flexDirection: 'row',
        gap: space.md,
        paddingHorizontal: layout.screenGutter,
        paddingTop: space.lg,
    },
    actionBtn: {
        flex: 1,
    },
});
