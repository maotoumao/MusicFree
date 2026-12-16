/**
 * 选择音效面板（播放页快捷面板里叠开）：标题 +「完成」，紧凑密度的音效宫格（放不下时滚动），底部当前音效条
 * 点格子即生效，面板不自动收起；「调节」在上面再叠开调节面板
 * 「管理 ›」要跳到音效页的音效包 tab：跳转由调用方给（widgets 不认识页面的 tab 状态），点了先收起本面板
 */
import { ScrollView, StyleSheet, View } from 'react-native';

import { definePanel } from '@/components/overlay';
import { Button } from '@/components/ui/Button';
import { Text } from '@/components/ui/Text';
import { layout, space } from '@/design';
import { useT } from '@/i18n';
import { CurrentEffectBar } from '@/widgets/audioEffect/CurrentEffectBar';
import { EffectGrid } from '@/widgets/audioEffect/EffectGrid';

import type { OverlayProps } from '@/components/overlay';

interface EffectPickerInput {
    /** 「已导入音效」组的「管理 ›」；不给就不显示 */
    onManagePacks?: () => void;
}

function EffectPickerPanelView({
    payload,
    close,
}: OverlayProps<EffectPickerInput, void>) {
    const t = useT();
    const { onManagePacks } = payload;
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
                    {t('effectPickerPanel.title')}
                </Text>
                <Button
                    variant="ghost"
                    tone="primary"
                    size="sm"
                    style={styles.done}
                    onPress={() => close()}
                >
                    {t('common.done')}
                </Button>
            </View>
            <ScrollView
                style={styles.body}
                contentContainerStyle={styles.content}
            >
                <EffectGrid
                    compact
                    onManagePacks={
                        onManagePacks
                            ? () => {
                                  close();
                                  onManagePacks();
                              }
                            : undefined
                    }
                />
            </ScrollView>
            <CurrentEffectBar />
        </View>
    );
}

/** 打开选择音效面板 */
const showEffectPickerPanel = definePanel<EffectPickerInput, void>(
    EffectPickerPanelView,
);

const styles = StyleSheet.create({
    root: {
        flexShrink: 1,
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: layout.screenGutter,
        marginBottom: space.sm,
    },
    title: {
        flex: 1,
        marginRight: space.sm,
    },
    done: {
        // ghost 按钮自带 space.lg 横向内距：外推后文字右缘落回内容线
        marginRight: -space.lg,
    },
    body: {
        flexShrink: 1,
    },
    // 末行格子与底部当前音效条留开一档
    content: {
        paddingBottom: space.lg,
    },
});

export { showEffectPickerPanel };
export type { EffectPickerInput };
