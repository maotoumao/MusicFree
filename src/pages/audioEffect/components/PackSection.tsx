/**
 * 音效包分区：「导入音效包」入口 + 已安装的包（名称、作者、预设数）
 * 点包打开操作菜单：逐个导出包里的预设、删除整个包（二次确认）
 */
import { ListItem } from '@/components/ui/ListItem';
import { Section } from '@/components/ui/Section';
import { Text } from '@/components/ui/Text';
import { audioEffect, useInstalledPacks } from '@/core/audioEffect';
import { useT } from '@/i18n';
import { showActionSheetPanel } from '@/widgets/overlays/ActionSheetPanel';

import { useDeletePack } from '../hooks/useDeletePack';
import { useImportPack } from '../hooks/useImportPack';
import { useShareExport } from '../hooks/useShareExport';

import type { InstalledPackSummary } from '@/core/audioEffect';

export function PackSection() {
    const t = useT();
    const packs = useInstalledPacks();
    const { importing, start } = useImportPack();
    const deletePack = useDeletePack();
    const share = useShareExport();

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
                    label: t('common.delete'),
                    danger: true,
                    separatorBefore: pack.presets.length > 0,
                    onPress: () => deletePack(pack),
                },
            ],
        });
    };

    return (
        <Section title={t('audioEffect.pack.title')}>
            <>
                <ListItem
                    title={<Text>{t('audioEffect.pack.import')}</Text>}
                    subtitle={
                        <Text size="sm" color="textSecondary">
                            {t('audioEffect.pack.importHint')}
                        </Text>
                    }
                    busy={importing}
                    onPress={start}
                    accessibilityLabel={t('audioEffect.pack.import')}
                />
                {packs.map(pack => {
                    const count = t('audioEffect.pack.presetCount', {
                        count: pack.presets.length,
                    });
                    const subtitle = pack.author
                        ? `${pack.author} · ${count}`
                        : count;
                    return (
                        <ListItem
                            key={pack.id}
                            title={<Text numberOfLines={1}>{pack.name}</Text>}
                            subtitle={
                                <Text
                                    size="sm"
                                    color="textSecondary"
                                    numberOfLines={1}
                                >
                                    {subtitle}
                                </Text>
                            }
                            onPress={() => openActions(pack)}
                            accessibilityLabel={t(
                                'audioEffect.a11y.packActions',
                                { name: pack.name },
                            )}
                            accessibilityHint={subtitle}
                        />
                    );
                })}
            </>
        </Section>
    );
}
