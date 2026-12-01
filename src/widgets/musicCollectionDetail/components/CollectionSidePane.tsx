import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { Icon } from '@/components/ui/Icon';
import { Image } from '@/components/ui/Image';
import { MediaCover } from '@/components/ui/MediaCover';
import { Text } from '@/components/ui/Text';
import { borderWidth, layout, radius, space, useColors } from '@/design';
import { firstNonBlank } from '@/utils/text';
import { PlayAllBar } from '@/widgets/PlayAllBar';

import { INLINE_GUTTER, type CollectionSidePaneVariant } from '../lib/layout';

import { StarButton } from './CollectionHeader';

import type {
    CollectionHeader as CollectionHeaderData,
    CollectionStarCapability,
} from '../types';
import type { MusicItem } from '@/types';

/** 侧栏内距（dp）：平板内容线 */
const PANE_GUTTER = layout.gutter.tablet;

interface CollectionSidePaneProps {
    /** 栏宽（dp） */
    width: number;
    /** 封面边长（dp） */
    coverSize: number;
    /** 构图（见 lib/layout 的 CollectionSidePaneVariant） */
    variant: CollectionSidePaneVariant;
    /** 栏底额外内距（dp）：分栏区铺到窗口底时补底部安全区，最后一行不落在系统栏下 */
    bottomInset: number;
    header: CollectionHeaderData;
    star?: CollectionStarCapability;
    /** 编辑不可用的原因（只读 banner）：tablet 构图在播放条上方，手机构图在播放条与简介之后 */
    banner?: string;
    /** 有曲目才渲染播放条 */
    musicList: readonly MusicItem[];
    onSort?(): void;
    onMultiSelect?(): void;
    sortDisabled?: boolean;
}

/**
 * 集合详情·分栏左栏：封面 · 标题 · 创建者 / 事实 · 完整简介 · 播放条
 *
 * 不随列表滚动收起（横屏没有可收起的纵向空间）；栏内容超高时自身滚动。简介不截断——这一栏就是给它地方的。
 * 尺寸与构图由 lib/layout 的 collectionSidePaneFor 给：平板横屏 tablet 构图；手机分栏 stacked / inline
 * 的播放条排在标题与事实之后、简介与 banner 之前，toolsFirst 的播放条固定在栏顶、不随左栏滚动
 */
export function CollectionSidePane({
    width,
    coverSize,
    variant,
    bottomInset,
    header,
    star,
    banner,
    musicList,
    onSort,
    onMultiSelect,
    sortDisabled,
}: CollectionSidePaneProps) {
    const colors = useColors();
    const { artwork, fallbackIcon, title, description, creator, details } =
        header;
    // toolsFirst 与 inline 同一套封面行；toolsFirst 的播放条固定在左栏顶部、不随左栏滚动
    const inline = variant === 'inline' || variant === 'toolsFirst';
    const toolsFirst = variant === 'toolsFirst';
    const hasPlayAll = musicList.length > 0;
    // 手机构图的事实限 1 行：首屏预算按单行事实记
    const meta =
        creator || details.length > 0 ? (
            <CollectionMeta
                creator={creator}
                details={details}
                detailsLines={variant === 'tablet' ? undefined : 1}
            />
        ) : null;
    const descriptionText = description ? (
        <Text size="sm" color="textSecondary">
            {description}
        </Text>
    ) : null;
    const bannerText = banner ? (
        <Text size="sm" color="warning" style={styles.banner}>
            {banner}
        </Text>
    ) : null;
    const playAllBar = hasPlayAll ? (
        <PlayAllBar
            musicList={musicList}
            onSort={onSort}
            onMultiSelect={onMultiSelect}
            sortDisabled={sortDisabled}
        />
    ) : null;
    // 栏内的播放条：PlayAllBar 自带手机内容线（16 + 贴边图标外推），在栏内距里再缩一次会太深，负外距抵掉
    const playAll = playAllBar ? (
        <View style={inline ? styles.playAllInline : styles.playAll}>
            {playAllBar}
        </View>
    ) : null;
    const cover = (
        <MediaCover
            source={firstNonBlank(artwork)}
            fallbackIcon={fallbackIcon}
            size={coverSize}
            radius={inline ? radius.lg : radius.xl}
        />
    );
    const starButton = star ? <StarButton star={star} /> : null;
    let content;
    if (inline) {
        content = (
            <>
                <View
                    style={
                        toolsFirst
                            ? [styles.inlineHeader, styles.inlineHeaderTop]
                            : styles.inlineHeader
                    }
                >
                    {cover}
                    <View style={styles.inlineText}>
                        <Text
                            size="xl"
                            weight="bold"
                            numberOfLines={2}
                            accessibilityRole="header"
                        >
                            {title}
                        </Text>
                        {meta}
                    </View>
                    {starButton}
                </View>
                {toolsFirst ? null : playAll}
                {descriptionText}
                {bannerText}
            </>
        );
    } else {
        const tablet = variant === 'tablet';
        content = (
            <>
                {cover}
                <View style={styles.titleRow}>
                    <Text
                        size="2xl"
                        weight="bold"
                        numberOfLines={tablet ? 3 : 2}
                        style={styles.title}
                        accessibilityRole="header"
                    >
                        {title}
                    </Text>
                    {starButton}
                </View>
                {meta}
                {tablet ? null : playAll}
                {descriptionText}
                {bannerText}
                {tablet ? playAll : null}
            </>
        );
    }
    return (
        <View
            style={[
                styles.pane,
                {
                    width,
                    backgroundColor: colors.surface,
                    borderRightColor: colors.border,
                },
            ]}
        >
            {/* 固定槽位恒在 ScrollView 之前：构图切换时 ScrollView 不重挂 */}
            <View
                style={toolsFirst && playAllBar ? styles.fixedTools : undefined}
            >
                {toolsFirst ? playAllBar : null}
            </View>
            <ScrollView
                contentContainerStyle={[
                    inline ? styles.contentInline : styles.content,
                    bottomInset > 0
                        ? {
                              paddingBottom:
                                  (inline ? INLINE_GUTTER : PANE_GUTTER) +
                                  bottomInset,
                          }
                        : null,
                ]}
                showsVerticalScrollIndicator={false}
            >
                {content}
            </ScrollView>
        </View>
    );
}

/** 创建者（头像 + 名字）与事实行 */
function CollectionMeta({
    creator,
    details,
    detailsLines,
}: {
    creator: CollectionHeaderData['creator'];
    details: CollectionHeaderData['details'];
    /** 事实行最多几行；不传 = 不限 */
    detailsLines?: number;
}) {
    const colors = useColors();
    const [failedAvatar, setFailedAvatar] = useState<string>();
    const avatarFailed =
        creator?.avatar !== undefined && failedAvatar === creator.avatar;
    return (
        <View style={styles.meta}>
            {creator ? (
                <View style={styles.creatorRow}>
                    {creator.avatar && !avatarFailed ? (
                        <Image
                            key={creator.avatar}
                            source={creator.avatar}
                            style={[
                                styles.avatar,
                                { backgroundColor: colors.surfaceVariant },
                            ]}
                            onError={() => setFailedAvatar(creator.avatar)}
                        />
                    ) : creator.avatar ? (
                        <View
                            style={[
                                styles.avatar,
                                styles.avatarFallback,
                                { backgroundColor: colors.surfaceVariant },
                            ]}
                        >
                            <Icon
                                name="user-round"
                                size="sm"
                                color="textSecondary"
                            />
                        </View>
                    ) : null}
                    <Text
                        size="md"
                        color="textSecondary"
                        numberOfLines={1}
                        style={styles.creatorName}
                    >
                        {creator.name}
                    </Text>
                </View>
            ) : null}
            {details.length > 0 ? (
                <Text
                    size="md"
                    color="textSecondary"
                    numberOfLines={detailsLines}
                >
                    {details.join(' · ')}
                </Text>
            ) : null}
        </View>
    );
}

const styles = StyleSheet.create({
    pane: {
        borderRightWidth: borderWidth.hairline,
    },
    content: {
        padding: PANE_GUTTER,
        paddingTop: space.xl,
        gap: space.md,
    },
    contentInline: {
        padding: INLINE_GUTTER,
        gap: space.md,
    },
    inlineHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
    },
    // toolsFirst 的固定播放条区：上内距同栏内距，底边发丝线即与下方滚动区的分隔
    fixedTools: {
        paddingTop: INLINE_GUTTER,
    },
    // toolsFirst：封面顶边与标题对齐
    inlineHeaderTop: {
        alignItems: 'flex-start',
    },
    inlineText: {
        flex: 1,
        minWidth: 0,
        gap: space.xs,
    },
    titleRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.sm,
        marginTop: space.sm,
    },
    title: {
        flex: 1,
    },
    meta: {
        gap: space.xs,
    },
    creatorRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.sm,
    },
    avatar: {
        width: 22,
        height: 22,
        borderRadius: radius.full,
    },
    avatarFallback: {
        alignItems: 'center',
        justifyContent: 'center',
    },
    creatorName: {
        flexShrink: 1,
    },
    banner: {
        marginTop: space.xs,
    },
    playAll: {
        marginTop: space.sm,
        marginHorizontal: layout.gutter.compact - PANE_GUTTER,
    },
    playAllInline: {
        marginHorizontal: -layout.gutter.compact,
    },
});
