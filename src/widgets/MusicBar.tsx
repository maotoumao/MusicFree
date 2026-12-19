import { useNavigation } from '@react-navigation/native';
import { memo, useCallback } from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import {
    GestureDetector,
    useExclusiveGestures,
    useTapGesture,
} from 'react-native-gesture-handler';
import Animated, {
    useAnimatedStyle,
    type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { IconButton, iconButtonEdgeInset } from '@/components/ui/IconButton';
import { MediaCover } from '@/components/ui/MediaCover';
import { Text } from '@/components/ui/Text';
import {
    PlaybackState,
    player,
    useCurrentMusic,
    usePlaybackState,
    useProgress,
} from '@/core/player';
import { layout, space, useColors } from '@/design';
import { useCompactHeight } from '@/hooks/useCompactHeight';
import { useLayoutClass, type LayoutClass } from '@/hooks/useLayoutClass';
import { useT } from '@/i18n';
import { firstNonBlank } from '@/utils/text';

import { CastButton } from './cast/CastButton';
import { useMusicBarSwipe } from './hooks/useMusicBarSwipe';
import { showPlayQueuePanel } from './overlays/PlayQueuePanel';

import type { MusicItem } from '@/types';

// 组件专属几何字面量（无对应 token）
const COVER = 40;
const PROGRESS_HEIGHT = 2;

/** 行的共有排布；两档行高各自 spread 出一份静态样式 */
const ROW_BASE = {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: space.md,
    /** 右侧是贴边图标按钮，外推后图标本体与左侧封面同在 md 内容线上 */
    paddingRight: iconButtonEdgeInset(space.md),
    gap: space.sm,
} as const;

/** 进度线独立订阅 useProgress：500ms tick 只重渲染这一条，不带动整条 bar */
function MusicBarProgress() {
    const colors = useColors();
    const progress = useProgress();
    const fraction =
        progress.duration > 0
            ? Math.min(1, Math.max(0, progress.position / progress.duration))
            : 0;
    return (
        <View
            style={[styles.track, { backgroundColor: colors.surfaceVariant }]}
        >
            <View
                style={[
                    styles.trackFill,
                    {
                        backgroundColor: colors.primary,
                        width: `${fraction * 100}%`,
                    },
                ]}
            />
        </View>
    );
}

/** 插件 DTO 不可信：展示字段非字符串 / 全空白一律当缺失 */
function titleOf(item: MusicItem): string | undefined {
    return firstNonBlank(item.title);
}

/**
 * 横滑轨道上的一格：封面 + 标题 / 副标题
 * slot 是绝对格位（第 slot 格平移 slot × pitch），调用方以它作 key：
 * 切歌后同一首歌仍在同一格、同一实例，封面不重载
 */
const MusicBarPane = memo(function MusicBarPaneBase({
    item,
    slot,
    pitch,
}: {
    item: MusicItem;
    slot: number;
    pitch: SharedValue<number>;
}) {
    const t = useT();
    const title = titleOf(item) ?? t('media.unknownTitle');
    const subtitle = [firstNonBlank(item.artist), firstNonBlank(item.album)]
        .filter(Boolean)
        .join(' · ');
    // 与轨道用同一个实测格宽；量到之前各格叠在原位，只显示第 0 格（量到之前不可能切过歌）
    const slotStyle = useAnimatedStyle(() => ({
        transform: [{ translateX: slot * pitch.value }],
        opacity: pitch.value > 0 || slot === 0 ? 1 : 0,
    }));
    return (
        <Animated.View style={[styles.pane, slotStyle]}>
            {/* 不淡入：邻格的封面在屏外已加载，落到中格时命中缓存直接显示，淡入反而像闪一下 */}
            <MediaCover
                source={item.artwork}
                fallbackIcon="disc-3"
                round
                size={COVER}
                transition={0}
            />
            <View style={styles.textCol}>
                <Text size="md" numberOfLines={1}>
                    {title}
                </Text>
                {subtitle ? (
                    <Text size="xs" color="textSecondary" numberOfLines={1}>
                        {subtitle}
                    </Text>
                ) : null}
            </View>
        </Animated.View>
    );
});

/**
 * 迷你播放条：贴底展示当前曲 + 传输控制，主区横滑切歌、点按进播放详情
 * drop-in widget，页面按需引入；无当前曲时不渲染
 */
export function MusicBar() {
    const t = useT();
    const colors = useColors();
    const insets = useSafeAreaInsets();
    const navigation = useNavigation();
    const current = useCurrentMusic();
    // 平板：条本身仍通栏铺 surface，内容收进与列表同一媒体行列（手机 undefined，styles.row 原样）
    const rowLayout = musicBarRowLayoutFor(useLayoutClass());
    // 矮窗（手机横屏）换矮档行高：封面 40 与图标按钮 44 都仍放得下，命中区不变
    const rowBase = useCompactHeight() ? styles.rowCompact : styles.row;
    const state = usePlaybackState();
    // 三格内容、可切标记与横滑手势；切歌在途时 panes.center 是将切到的那首
    const { panes, base, canSkip, pan, pitch, trackStyle, onMainLayout } =
        useMusicBarSwipe(current);

    const openDetail = useCallback(
        () => navigation.navigate('MusicDetail'),
        [navigation],
    );
    const skipNext = useCallback(() => {
        player.skipToNext().catch(() => {});
    }, []);
    const skipPrev = useCallback(() => {
        player.skipToPrevious().catch(() => {});
    }, []);
    const openQueue = useCallback(() => {
        showPlayQueuePanel();
    }, []);

    // 点按经 scheduleOnRN 回 JS 进详情；横滑与点按互斥
    const tap = useTapGesture({
        maxDistance: 8,
        onActivate: () => {
            'worklet';
            scheduleOnRN(openDetail);
        },
    });
    const gesture = useExclusiveGestures(pan, tap);

    if (!current || !panes) {
        return null;
    }

    // 播放意图（含缓冲 / 加载）→ 主按钮走暂停；仅暂停 / 停止 / 空闲 / 错误才走播放
    const inPlayback =
        state === PlaybackState.Playing ||
        state === PlaybackState.Buffering ||
        state === PlaybackState.Loading;
    const isBuffering =
        state === PlaybackState.Buffering || state === PlaybackState.Loading;
    const title = titleOf(panes.center) ?? t('media.unknownTitle');
    const playIcon = state === PlaybackState.Playing ? 'pause' : 'play';
    const mainLabel = isBuffering
        ? t('musicBar.a11y.buffering', { title })
        : state === PlaybackState.Playing
        ? t('musicBar.a11y.playing', { title })
        : state === PlaybackState.Paused
        ? t('musicBar.a11y.paused', { title })
        : t('musicBar.a11y.current', { title });

    return (
        <View
            style={{
                backgroundColor: colors.surface,
                paddingBottom: insets.bottom,
            }}
        >
            <MusicBarProgress />
            <View style={rowLayout ? [rowBase, rowLayout] : rowBase}>
                <GestureDetector gesture={gesture}>
                    <View
                        style={styles.main}
                        onLayout={onMainLayout}
                        accessible
                        accessibilityRole="button"
                        accessibilityLabel={mainLabel}
                        accessibilityActions={[
                            {
                                name: 'activate',
                                label: t('musicBar.a11y.openPlayer'),
                            },
                            ...(canSkip
                                ? [
                                      {
                                          name: 'previous',
                                          label: t('musicBar.a11y.previous'),
                                      },
                                      {
                                          name: 'next',
                                          label: t('musicBar.a11y.next'),
                                      },
                                  ]
                                : []),
                        ]}
                        onAccessibilityAction={e => {
                            const action = e.nativeEvent.actionName;
                            if (action === 'next') {
                                skipNext();
                            } else if (action === 'previous') {
                                skipPrev();
                            } else {
                                openDetail();
                            }
                        }}
                    >
                        {/* 邻格在主区之外，滑动时由主区裁切 */}
                        <Animated.View style={[styles.swipeTrack, trackStyle]}>
                            {panes.prev ? (
                                <MusicBarPane
                                    key={base - 1}
                                    item={panes.prev}
                                    slot={base - 1}
                                    pitch={pitch}
                                />
                            ) : null}
                            <MusicBarPane
                                key={base}
                                item={panes.center}
                                slot={base}
                                pitch={pitch}
                            />
                            {panes.next ? (
                                <MusicBarPane
                                    key={base + 1}
                                    item={panes.next}
                                    slot={base + 1}
                                    pitch={pitch}
                                />
                            ) : null}
                        </Animated.View>
                    </View>
                </GestureDetector>
                {/* 投放中才出现，放在横滑区之外：点它开设备面板，不和切歌手势抢 */}
                <CastButton tone="text" activeTone="primary" onlyWhenActive />
                <IconButton
                    icon={playIcon}
                    busy={isBuffering}
                    accessibilityLabel={
                        inPlayback ? t('musicBar.a11y.pause') : t('common.play')
                    }
                    onPress={() => {
                        if (inPlayback) {
                            player.pause().catch(() => {});
                        } else {
                            player.play().catch(() => {});
                        }
                    }}
                />
                <IconButton
                    icon="list-music"
                    accessibilityLabel={t('musicBar.a11y.queue')}
                    onPress={openQueue}
                />
            </View>
        </View>
    );
}

/**
 * 平板上播放条内容行的对齐（纯计算）：与媒体行列表同一列（840 + 2×32），
 * 左右各在手机内距（md / 贴边图标外推）之上再补「平板内容线 − 手机内容线」的差额。
 * 用 paddingLeft / paddingRight 而非 paddingHorizontal：RN 里前者优先级更高，
 * 否则 styles.row 的 paddingLeft 会把 paddingHorizontal 盖掉。手机恒 undefined
 */
export function musicBarRowLayoutFor(
    layoutClass: LayoutClass,
): ViewStyle | undefined {
    if (layoutClass === 'phone') {
        return undefined;
    }
    const extra = layout.gutter.tablet - layout.gutter.compact;
    return {
        width: '100%',
        maxWidth: layout.listMaxWidth + layout.gutter.tablet * 2,
        alignSelf: 'center',
        paddingLeft: space.md + extra,
        paddingRight: iconButtonEdgeInset(space.md) + extra,
    };
}

const styles = StyleSheet.create({
    track: {
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        height: PROGRESS_HEIGHT,
        zIndex: 1,
    },
    trackFill: {
        height: '100%',
    },
    row: { ...ROW_BASE, height: layout.miniPlayerHeight },
    /** 矮窗档：只换高度，内容线与排布不变 */
    rowCompact: { ...ROW_BASE, height: layout.miniPlayerCompactHeight },
    main: {
        flex: 1,
        alignSelf: 'stretch',
        minWidth: 0,
        overflow: 'hidden',
    },
    /** 横滑轨道：与主区同宽，各格叠在原位、按绝对格位平移，平移整条轨道 */
    swipeTrack: {
        flex: 1,
    },
    pane: {
        ...StyleSheet.absoluteFill,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        minWidth: 0,
    },
    textCol: {
        flex: 1,
        minWidth: 0,
        rowGap: space.xs,
    },
});
