import { useNavigation } from '@react-navigation/native';
import { FlashList } from '@shopify/flash-list';
import { useCallback, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ContentUnavailable } from '@/components/ui/ContentUnavailable';
import { Loading } from '@/components/ui/Loading';
import { MediaCard } from '@/components/ui/MediaCard';
import { Text } from '@/components/ui/Text';
import { useHasCurrentMusic } from '@/core/player';
import { space } from '@/design';
import { useGutterExtra } from '@/hooks/useContentColumn';
import { useFullWidthGridColumns } from '@/hooks/useFullWidthGridColumns';
import { COVER_GRID_IDEAL_WIDTH } from '@/hooks/useGridColumns';
import { useT } from '@/i18n';
import { stash } from '@/infra/stash';
import { firstNonBlank } from '@/utils/text';

import { useTopLists } from '../hooks/useTopLists';
import { flattenGroups, type TopListRow } from '../lib/rows';

import type { Plugin } from '@/core/plugin';
import type { PlaylistItemBase } from '@/types';

/** 单个榜单封面格：封面 artwork→coverImg→兜底图，标题 / 描述取非空串 */
function TopListCell({
    item,
    onPress,
}: {
    item: PlaylistItemBase;
    onPress: (item: PlaylistItemBase) => void;
}) {
    const t = useT();
    return (
        <MediaCard
            fill
            source={firstNonBlank(item.artwork, item.coverImg)}
            fallbackIcon="list-music"
            title={firstNonBlank(item.title) ?? t('media.unknownTitle')}
            subtitle={firstNonBlank(item.description)}
            onPress={() => onPress(item)}
        />
    );
}

/**
 * 单个插件源的榜单内容：分组标题 + 封面网格（单一纵向 FlashList；手机竖屏两列，宽窗口按宽度加列）
 * 首屏加载 Loading、首次失败 / 空态 ContentUnavailable（有缓存的后台刷新失败保留列表）；点榜单进详情
 */
export function TopListSourceView({ plugin }: { plugin: Plugin }) {
    const t = useT();
    const navigation = useNavigation();
    const insets = useSafeAreaInsets();
    const hasCurrent = useHasCurrentMusic();
    const { data, isLoading, isLoadingError, refetch } = useTopLists(plugin);
    const { columns, onLayout: onGridLayout } = useFullWidthGridColumns(
        COVER_GRID_IDEAL_WIDTH,
    );
    const rows = useMemo(() => flattenGroups(data, columns), [data, columns]);

    // MusicBar 在场时它承接底部安全区；缺席时列表自让出，避免最后一排被系统手势区遮挡
    // 平板：行与分组标题自带 16 内距，再补 16 落到内容线 32（手机 gutterExtra 为 undefined、不变）
    const gutterExtra = useGutterExtra();
    const contentStyle = useMemo(
        () => ({
            paddingBottom: space.lg + (hasCurrent ? 0 : insets.bottom),
            ...gutterExtra,
        }),
        [hasCurrent, insets.bottom, gutterExtra],
    );

    const openTopList = useCallback(
        (item: PlaylistItemBase) => {
            // 榜单 DTO 存 stash、只传 ticket（含插件私有字段、不可靠序列化）
            const ticket = stash(item);
            navigation.navigate('TopListDetail', { ticket });
        },
        [navigation],
    );

    const renderItem = useCallback(
        ({ item }: { item: TopListRow }) => {
            if (item.type === 'header') {
                return (
                    <Text
                        size="lg"
                        weight="bold"
                        style={[
                            styles.groupTitle,
                            item.first
                                ? styles.groupTitleFirst
                                : styles.groupTitleRest,
                        ]}
                    >
                        {item.title}
                    </Text>
                );
            }
            // 补齐空格占位：末行不满时每格仍是 1/columns 宽，与上面的行对齐
            return (
                <View style={styles.row}>
                    {Array.from({ length: columns }, (_, i) => {
                        const cell = item.items[i];
                        return (
                            <View key={i} style={styles.cell}>
                                {cell ? (
                                    <TopListCell
                                        item={cell}
                                        onPress={openTopList}
                                    />
                                ) : null}
                            </View>
                        );
                    })}
                </View>
            );
        },
        [openTopList, columns],
    );

    let content;
    if (isLoading) {
        content = <Loading variant="fullscreen" />;
    } else if (isLoadingError) {
        // 仅首次无数据失败才全屏错误；有缓存的后台刷新失败保留已加载列表
        content = (
            <ContentUnavailable
                icon="triangle-alert"
                title={t('topList.loadError')}
                action={{
                    label: t('common.retry'),
                    onPress: () => {
                        refetch();
                    },
                }}
                style={styles.fill}
            />
        );
    } else if (rows.length === 0) {
        content = (
            <ContentUnavailable
                icon="list-music"
                title={t('topList.empty')}
                style={styles.fill}
            />
        );
    } else {
        content = (
            <FlashList
                data={rows}
                keyExtractor={row => row.key}
                renderItem={renderItem}
                getItemType={row => row.type}
                contentContainerStyle={contentStyle}
                showsVerticalScrollIndicator={false}
            />
        );
    }
    // 网格容器稳定挂载、跨加载 / 空态分支不卸载：列数按它的实测宽算（见 useFullWidthGridColumns）
    return (
        <View style={styles.fill} onLayout={onGridLayout}>
            {content}
        </View>
    );
}

const styles = StyleSheet.create({
    fill: { flex: 1 },
    // 分组标题：首组顶距 lg、后续组顶距 2xl（更大留白分隔组）；标题与首行封面间 md
    groupTitle: {
        paddingHorizontal: space.lg,
        paddingBottom: space.md,
    },
    groupTitleFirst: {
        paddingTop: space.lg,
    },
    groupTitleRest: {
        paddingTop: space['2xl'],
    },
    row: {
        flexDirection: 'row',
        gap: space.md,
        paddingHorizontal: space.lg,
        paddingBottom: space.md,
    },
    cell: {
        flex: 1,
    },
});
