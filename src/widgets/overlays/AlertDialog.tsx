/**
 * 通用提示弹窗（组合内容，非壳/机制）：单确认按钮，任意关闭路径都 settle
 * 右对齐 filled primary 按钮：单动作即主动作，ghost 会显得「还没做完」
 */
import { ScrollView, StyleSheet, View } from 'react-native';

import { defineDialog } from '@/components/overlay';
import { Button } from '@/components/ui/Button';
import { Text } from '@/components/ui/Text';
import { space } from '@/design';
import { useT } from '@/i18n';

import type { OverlayProps } from '@/components/overlay';

export interface AlertOptions {
    title: string;
    message?: string;
    okText?: string;
}

function AlertDialogView({ payload, close }: OverlayProps<AlertOptions, void>) {
    const t = useT();
    return (
        <View style={styles.root}>
            <Text size="xl" weight="bold" lineHeight="tight">
                {payload.title}
            </Text>
            {payload.message ? (
                // 正文过长（如插件说明里的长 URL）时只有正文区滚动，按钮常驻可视区
                <ScrollView style={styles.messageScroll} bounces={false}>
                    <Text
                        color="textSecondary"
                        lineHeight="normal"
                        style={styles.message}
                    >
                        {payload.message}
                    </Text>
                </ScrollView>
            ) : null}
            <View style={styles.actions}>
                <Button onPress={() => close()}>
                    {payload.okText ?? t('common.gotIt')}
                </Button>
            </View>
        </View>
    );
}

/** 提示框：`await showAlertDialog({...})`；任意关闭路径都 settle */
export const showAlertDialog = defineDialog(AlertDialogView);

const styles = StyleSheet.create({
    // 可收缩：卡片被壳限高时让出空间给正文区收缩
    root: {
        flexShrink: 1,
    },
    messageScroll: {
        flexGrow: 0,
        flexShrink: 1,
    },
    // 标题与正文是同一语块，间距小于语块到动作区的距离
    message: {
        marginTop: space.sm,
    },
    actions: {
        flexDirection: 'row',
        justifyContent: 'flex-end',
        gap: space.sm,
        marginTop: space.xl,
    },
});
