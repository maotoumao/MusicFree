/**
 * 音效页内导入失败（组合内容，非壳）：标题「无法导入」+ 失败原因（错误码对应的文案，不带具体数值）
 * 只收集决定：true = 重新选择文件；取消 / ✕ / 返回键 / backdrop 为 false 或 undefined
 * 深链导入失败不走这里（可能在任何页面触发），仍用 toast
 */
import { StyleSheet, View } from 'react-native';

import { definePanel } from '@/components/overlay';
import { Button } from '@/components/ui/Button';
import { IconButton, iconButtonEdgeInset } from '@/components/ui/IconButton';
import { Text } from '@/components/ui/Text';
import { layout, space } from '@/design';
import { useT } from '@/i18n';

import type { OverlayProps } from '@/components/overlay';

interface EffectImportFailedInput {
    /** 失败原因（已翻译） */
    message: string;
}

function EffectImportFailedPanelView({
    payload,
    close,
}: OverlayProps<EffectImportFailedInput, boolean>) {
    const t = useT();
    return (
        <View>
            <View style={styles.header}>
                <Text
                    size="xl"
                    weight="bold"
                    numberOfLines={1}
                    accessibilityRole="header"
                    style={styles.title}
                >
                    {t('effectImportFailedPanel.title')}
                </Text>
                <IconButton
                    icon="x"
                    tone="textSecondary"
                    onPress={() => close(false)}
                    accessibilityLabel={t('common.close')}
                />
            </View>
            <Text color="textSecondary" lineHeight="normal" style={styles.body}>
                {payload.message}
            </Text>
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
                    {t('effectImportFailedPanel.retry')}
                </Button>
            </View>
        </View>
    );
}

/** `await showEffectImportFailedPanel({ message })` → true 重新选择 */
const showEffectImportFailedPanel = definePanel<
    EffectImportFailedInput,
    boolean
>(EffectImportFailedPanelView);

const styles = StyleSheet.create({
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
        paddingHorizontal: layout.screenGutter,
    },
    actions: {
        flexDirection: 'row',
        gap: space.md,
        paddingHorizontal: layout.screenGutter,
        paddingTop: space.xl,
    },
    actionBtn: {
        flex: 1,
    },
});

export { showEffectImportFailedPanel };
export type { EffectImportFailedInput };
