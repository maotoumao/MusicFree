/**
 * 音效包 tab：「我的音效包」+「导入」，已安装的包（按来源给图标与副标题），底部「支持的文件」
 * 点包打开操作菜单：逐个导出包里的预设、删除整个包（二次确认）
 * 没装包时给空态和导入按钮；不受总开关影响（关着也能导入 / 删除）
 */
import { ScrollView, StyleSheet, View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { ContentUnavailable } from '@/components/ui/ContentUnavailable';
import { Icon } from '@/components/ui/Icon';
import { ListItem } from '@/components/ui/ListItem';
import { Section } from '@/components/ui/Section';
import { Text } from '@/components/ui/Text';
import { audioEffect, useInstalledPacks } from '@/core/audioEffect';
import { layout, space } from '@/design';
import { useContentColumn } from '@/hooks/useContentColumn';
import { useT } from '@/i18n';
import { PackBadge } from '@/widgets/audioEffect/PackBadge';
import { useShareExport } from '@/widgets/hooks/useShareExport';
import { showActionSheetPanel } from '@/widgets/overlays/ActionSheetPanel';

import { useDeletePack } from '../hooks/useDeletePack';
import { useImportPack } from '../hooks/useImportPack';

import type { InstalledPackSummary } from '@/core/audioEffect';

function PacksTab() {
    const t = useT();
    const packs = useInstalledPacks();
    const { importing, chooseSource } = useImportPack();
    const deletePack = useDeletePack();
    const share = useShareExport();
    // 平板：限阅读宽（手机 undefined，样式原样）
    const column = useContentColumn('reading');

    /** 副标题：APO / 脉冲响应写来源，音效包写作者；后面都跟预设数 */
    const subtitleOf = (pack: InstalledPackSummary) => {
        const count = t('audioEffect.pack.presetCount', {
            count: pack.presets.length,
        });
        const lead =
            pack.source === 'pack'
                ? pack.author
                : t(`audioEffect.pack.source.${pack.source}`);
        return lead ? `${lead} · ${count}` : count;
    };

    const openActions = (pack: InstalledPackSummary) => {
        showActionSheetPanel({
            title: pack.name,
            items: [
                ...pack.presets.map(preset => ({
                    icon: 'share-2' as const,
                    label: t('audioEffect.pack.exportPreset', {
                        name: preset.name,
                    }),
                    onPress: () =>
                        share(
                            () =>
                                audioEffect.exportPreset(
                                    preset.id,
                                    preset.name,
                                ),
                            preset.name,
                        ),
                })),
                {
                    icon: 'trash-2' as const,
                    label: t('audioEffect.pack.deleteAction'),
                    danger: true,
                    separatorBefore: pack.presets.length > 0,
                    onPress: () => deletePack(pack),
                },
            ],
        });
    };

    return (
        <ScrollView contentContainerStyle={[styles.content, column]}>
            <Section
                title={t('audioEffect.pack.myPacks')}
                trailing={
                    <Button
                        variant="ghost"
                        tone="primary"
                        size="sm"
                        icon="plus"
                        loading={importing}
                        onPress={chooseSource}
                        style={styles.importAction}
                    >
                        {t('audioEffect.pack.importAction')}
                    </Button>
                }
            >
                {packs.length > 0 ? (
                    <View>
                        {packs.map(pack => {
                            const subtitle = subtitleOf(pack);
                            return (
                                <ListItem
                                    key={pack.id}
                                    leading={<PackBadge source={pack.source} />}
                                    title={
                                        <Text weight="medium" numberOfLines={1}>
                                            {pack.name}
                                        </Text>
                                    }
                                    subtitle={
                                        <Text
                                            size="sm"
                                            color="textSecondary"
                                            numberOfLines={1}
                                        >
                                            {subtitle}
                                        </Text>
                                    }
                                    trailing={
                                        <Icon
                                            name="ellipsis-vertical"
                                            color="textSecondary"
                                        />
                                    }
                                    trailingInline
                                    onPress={() => openActions(pack)}
                                    accessibilityLabel={t(
                                        'audioEffect.a11y.packActions',
                                        { name: pack.name },
                                    )}
                                    accessibilityHint={subtitle}
                                />
                            );
                        })}
                    </View>
                ) : (
                    <ContentUnavailable
                        icon="package-open"
                        title={t('audioEffect.pack.empty')}
                        action={{
                            label: t('audioEffect.pack.import'),
                            onPress: chooseSource,
                        }}
                        style={styles.empty}
                    />
                )}
            </Section>
            <View style={styles.supported}>
                <Section
                    title={t('audioEffect.pack.supportedTitle')}
                    heading="label"
                >
                    <Text size="sm" color="textSecondary" lineHeight="normal">
                        {t('audioEffect.pack.importHint')}
                    </Text>
                </Section>
            </View>
        </ScrollView>
    );
}

const styles = StyleSheet.create({
    content: {
        flexGrow: 1,
        paddingVertical: space.md,
        gap: space.xl,
    },
    // ghost 按钮自带横向内距：外推后文字右缘落回内容线
    importAction: {
        marginRight: -space.lg,
    },
    empty: {
        paddingVertical: space['3xl'],
    },
    supported: {
        paddingHorizontal: layout.screenGutter,
    },
});

export { PacksTab };
