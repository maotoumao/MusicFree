/**
 * 音效包导入确认面板（组合内容，非壳）：落盘前让用户看清「这是什么包、会装进来什么」
 * 只收集决定（导入 / 取消），不执行——确认与清理由 effectImport 编排
 * 包里的文字都是外部输入：一律单行截断展示，不当富文本
 */
import { ScrollView, StyleSheet, View } from 'react-native';

import { definePanel } from '@/components/overlay';
import { Button } from '@/components/ui/Button';
import { Text } from '@/components/ui/Text';
import { space } from '@/design';
import { useT } from '@/i18n';

import type { OverlayProps } from '@/components/overlay';
import type { ImportPreview } from '@/core/audioEffect';

/** 预设名单最多列几行：上限 32 个，全列出来面板太长，其余用数量带过 */
const MAX_LISTED_PRESETS = 8;

function EffectImportPanelView({
    payload,
    close,
}: OverlayProps<ImportPreview, boolean>) {
    const t = useT();
    const { pack, presets, dropped, overwrites } = payload;
    const listed = presets.slice(0, MAX_LISTED_PRESETS);
    const droppedName = (item: ImportPreview['dropped'][number]) =>
        item.name ??
        (item.index >= 0
            ? t('effectImportPanel.droppedIndex', { n: item.index + 1 })
            : t('effectImportPanel.droppedUnknown'));

    return (
        <ScrollView contentContainerStyle={styles.root}>
            <Text size="xl" weight="bold" lineHeight="tight">
                {t('effectImportPanel.title')}
            </Text>

            <View style={styles.group}>
                <Text weight="medium" numberOfLines={2}>
                    {pack.name}
                </Text>
                {pack.author ? (
                    <Text size="sm" color="textSecondary" numberOfLines={1}>
                        {t('effectImportPanel.author', { author: pack.author })}
                    </Text>
                ) : null}
                {pack.license ? (
                    <Text size="sm" color="textSecondary" numberOfLines={1}>
                        {t('effectImportPanel.license', {
                            license: pack.license,
                        })}
                    </Text>
                ) : null}
                {pack.description ? (
                    <Text size="sm" color="textSecondary" numberOfLines={3}>
                        {pack.description}
                    </Text>
                ) : null}
            </View>

            <View style={styles.group}>
                <Text size="sm" weight="medium" color="textSecondary">
                    {t('effectImportPanel.presets', { count: presets.length })}
                </Text>
                {listed.map(preset => (
                    <Text key={preset.id} size="sm" numberOfLines={1}>
                        {`${preset.name} · ${t(
                            `effectImportPanel.kind.${preset.kind}`,
                        )}`}
                    </Text>
                ))}
                {presets.length > listed.length ? (
                    <Text size="sm" color="textSecondary">
                        …
                    </Text>
                ) : null}
            </View>

            {dropped.length > 0 ? (
                <View style={styles.group}>
                    <Text size="sm" weight="medium" color="warning">
                        {t('effectImportPanel.dropped')}
                    </Text>
                    {dropped.slice(0, MAX_LISTED_PRESETS).map(item => (
                        <Text
                            key={`${item.index}-${item.id ?? ''}`}
                            size="sm"
                            color="textSecondary"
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
                        <Text size="sm" color="textSecondary">
                            …
                        </Text>
                    ) : null}
                </View>
            ) : null}

            {overwrites ? (
                <Text size="sm" color="warning">
                    {t('effectImportPanel.overwrites')}
                </Text>
            ) : null}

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
                    {t('effectImportPanel.confirm')}
                </Button>
            </View>
        </ScrollView>
    );
}

/** 导入确认：`await showEffectImportPanel(preview)` → true 导入；取消 / 返回键 / backdrop 为 false 或 undefined */
export const showEffectImportPanel = definePanel(EffectImportPanelView);

const styles = StyleSheet.create({
    root: {
        paddingHorizontal: space.lg,
        gap: space.md,
    },
    group: {
        gap: space.xs,
    },
    actions: {
        flexDirection: 'row',
        gap: space.md,
    },
    actionBtn: {
        flex: 1,
    },
});
