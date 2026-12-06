import { useAtomValue } from 'jotai';
import { useState } from 'react';
import {
    type LayoutChangeEvent,
    Pressable,
    ScrollView,
    StyleSheet,
    useWindowDimensions,
    View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { defineDialog } from '@/components/overlay';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { Tag } from '@/components/ui/Tag';
import { Text } from '@/components/ui/Text';
import { changeLogFor, splitChangeLogTag } from '@/core/appUpdate';
import { fontSize, layout, lineHeightMultiplier, space } from '@/design';
import { isCompactHeight } from '@/hooks/useCompactHeight';
import { localeAtom, useT } from '@/i18n';

import type { OverlayProps } from '@/components/overlay';
import type { AppRelease } from '@/core/appUpdate';

export interface AppUpdateDialogOptions {
    release: AppRelease;
    initialSkipVersion?: boolean;
    onSkipVersionChange?: (skip: boolean) => void;
}

export type AppUpdateDialogAction = 'download' | 'otherDownloads';

/** 应用更新弹窗：长说明只滚动正文，版本跳过状态实时回传给调用方 */
function AppUpdateDialogView({
    payload,
    close,
}: OverlayProps<AppUpdateDialogOptions, AppUpdateDialogAction>) {
    const t = useT();
    const { height } = useWindowDimensions();
    const insets = useSafeAreaInsets();
    const [skipVersion, setSkipVersion] = useState(
        payload.initialSkipVersion ?? false,
    );
    const { release } = payload;
    const changeLog = changeLogFor(release, useAtomValue(localeAtom));
    // 标签列取最宽的标签（英文 New / Improved / Fixed 宽度不一），正文对齐成一列
    const [tagWidth, setTagWidth] = useState(0);
    const onTagLayout = (event: LayoutChangeEvent) => {
        const { width } = event.nativeEvent.layout;
        setTagWidth(current => Math.max(current, width));
    };
    const hasDownload = release.downloadUrls.length > 0;
    const hasOtherDownloads = release.downloadUrls.length > 1;
    // 与 chrome 矮档、内容列取消限宽同一个判据，别再就地写字面量
    const isCompact = isCompactHeight(height);
    const contentMaxHeight = Math.max(
        0,
        height - insets.top - insets.bottom - space.xl * 4,
    );
    const changelogMaxHeight = Math.min(320, height * 0.4);

    const toggleSkipVersion = () => {
        const next = !skipVersion;
        setSkipVersion(next);
        payload.onSkipVersionChange?.(next);
    };

    return (
        <View style={{ maxHeight: contentMaxHeight }}>
            <Text
                size="xl"
                weight="bold"
                lineHeight="tight"
                numberOfLines={isCompact ? 1 : undefined}
                ellipsizeMode={isCompact ? 'middle' : undefined}
            >
                {t('appUpdateDialog.title', {
                    version: release.version,
                })}
            </Text>
            <ScrollView
                style={[
                    styles.changelogViewport,
                    isCompact ? styles.changelogViewportCompact : null,
                    { maxHeight: changelogMaxHeight },
                ]}
                contentContainerStyle={styles.changelog}
                nestedScrollEnabled
                showsVerticalScrollIndicator
            >
                {changeLog.length > 0 ? (
                    changeLog.map((line, index) => {
                        const { tag, text } = splitChangeLogTag(line);
                        return (
                            <View
                                key={`${index}-${line}`}
                                style={styles.entry}
                                accessible
                                accessibilityLabel={
                                    tag ? `${tag} ${text}` : text
                                }
                            >
                                {tag ? (
                                    <View
                                        style={[
                                            styles.entryTag,
                                            { minWidth: tagWidth },
                                        ]}
                                        onLayout={onTagLayout}
                                    >
                                        <Tag
                                            label={tag}
                                            style={styles.entryTagLabel}
                                        />
                                    </View>
                                ) : null}
                                <Text
                                    color="textSecondary"
                                    lineHeight="normal"
                                    style={styles.entryText}
                                >
                                    {text}
                                </Text>
                            </View>
                        );
                    })
                ) : (
                    <Text color="textSecondary" lineHeight="normal">
                        {t('appUpdateDialog.noDetails')}
                    </Text>
                )}
            </ScrollView>
            <Pressable
                onPress={toggleSkipVersion}
                style={[
                    styles.skipRow,
                    isCompact ? styles.skipRowCompact : null,
                ]}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: skipVersion }}
                accessibilityLabel={t('appUpdateDialog.skipVersion')}
            >
                <Checkbox checked={skipVersion} />
                <Text style={styles.skipLabel}>
                    {t('appUpdateDialog.skipVersion')}
                </Text>
            </Pressable>
            <View
                style={[
                    styles.actions,
                    isCompact ? styles.actionsCompact : null,
                ]}
            >
                {hasOtherDownloads ? (
                    <Button
                        size={isCompact ? 'sm' : 'md'}
                        variant="ghost"
                        tone="neutral"
                        onPress={() => close('otherDownloads')}
                    >
                        {t('appUpdateDialog.otherDownloads')}
                    </Button>
                ) : null}
                {hasDownload ? (
                    <Button
                        size={isCompact ? 'sm' : 'md'}
                        onPress={() => close('download')}
                    >
                        {t('common.download')}
                    </Button>
                ) : null}
            </View>
        </View>
    );
}

export const showAppUpdateDialog = defineDialog(AppUpdateDialogView);

const styles = StyleSheet.create({
    changelogViewport: {
        minHeight: 0,
        flexShrink: 1,
        marginTop: space.md,
    },
    changelogViewportCompact: {
        marginTop: space.sm,
    },
    changelog: {
        gap: space.md,
    },
    entry: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: space.sm,
    },
    // 标签与正文首行垂直居中：两者行高之差的一半
    entryTag: {
        marginTop:
            ((fontSize.md - fontSize.xs) * lineHeightMultiplier.normal) / 2,
    },
    // 标签撑满标签列，文字居中
    entryTagLabel: {
        textAlign: 'center',
    },
    entryText: {
        flex: 1,
    },
    skipRow: {
        minHeight: layout.hitTarget,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        marginTop: space.md,
    },
    skipRowCompact: {
        marginTop: space.xs,
    },
    skipLabel: {
        flex: 1,
    },
    actions: {
        flexDirection: 'row',
        justifyContent: 'flex-end',
        flexWrap: 'wrap',
        gap: space.sm,
        marginTop: space.lg,
    },
    actionsCompact: {
        marginTop: space.sm,
    },
});
