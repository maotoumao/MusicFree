/**
 * 从链接导入时的下载进度（组合内容，非壳）：「文件名 · 已下载 / 总量」+ 进度条 + 取消下载
 * 进度直接订阅 core 的 pendingImport；何时打开 / 关闭由 useEffectLinkImport 编排
 * 结果：'cancel' = 用户点了取消或 ✕；返回键 / backdrop 为 undefined（同样按取消处理）；
 * 下载有结果时由编排方以 'done' 关闭
 */
import { StyleSheet, View } from 'react-native';

import { definePanel } from '@/components/overlay';
import { Button } from '@/components/ui/Button';
import { IconButton, iconButtonEdgeInset } from '@/components/ui/IconButton';
import { ProgressBar } from '@/components/ui/ProgressBar';
import { Text } from '@/components/ui/Text';
import { usePendingImport } from '@/core/audioEffect';
import { layout, space } from '@/design';
import { useT } from '@/i18n';
import { formatFileSize } from '@/utils/number';

import type { OverlayProps } from '@/components/overlay';

type EffectDownloadResult = 'cancel' | 'done';

function EffectDownloadPanelView({
    close,
}: OverlayProps<void, EffectDownloadResult>) {
    const t = useT();
    const pending = usePendingImport();
    const progress = pending?.status === 'downloading' ? pending : undefined;
    const received = progress?.received ?? 0;
    const total = progress?.total;
    const amount =
        total !== undefined
            ? `${formatFileSize(received)} / ${formatFileSize(total)}`
            : formatFileSize(received);
    const line = progress?.fileName
        ? `${progress.fileName} · ${amount}`
        : amount;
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
                    {t('effectDownloadPanel.title')}
                </Text>
                <IconButton
                    icon="x"
                    tone="textSecondary"
                    onPress={() => close('cancel')}
                    accessibilityLabel={t('effectDownloadPanel.cancel')}
                />
            </View>
            <View style={styles.body}>
                <Text size="sm" color="textSecondary" numberOfLines={1}>
                    {line}
                </Text>
                <ProgressBar
                    value={total ? received / total : undefined}
                    accessibilityLabel={line}
                />
            </View>
            <View style={styles.actions}>
                <Button
                    variant="filled"
                    tone="neutral"
                    size="lg"
                    onPress={() => close('cancel')}
                >
                    {t('effectDownloadPanel.cancel')}
                </Button>
            </View>
        </View>
    );
}

/** 打开下载进度面板；await 结果为 'done' 时是编排方关的，其余都是用户取消 */
const showEffectDownloadPanel = definePanel<void, EffectDownloadResult>(
    EffectDownloadPanelView,
);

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
        gap: space.md,
    },
    actions: {
        paddingHorizontal: layout.screenGutter,
        paddingTop: space.xl,
    },
});

export { showEffectDownloadPanel };
export type { EffectDownloadResult };
