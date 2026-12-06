/**
 * 歌词画布：随播放高亮 + 居中滚动；拖动列表滑到某行、点右侧定位键跳转（唯一 seek 入口）
 * 内容 / 当前行来自 core/lyric；纯文本歌词无时间轴、只静态展示不可定位
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    Pressable,
    ScrollView,
    StyleSheet,
    View,
    type NativeScrollEvent,
    type NativeSyntheticEvent,
    type ScrollViewInstance,
} from 'react-native';

import { IconButton, iconButtonEdgeInset } from '@/components/ui/IconButton';
import { Spinner } from '@/components/ui/Spinner';
import { Text } from '@/components/ui/Text';
import { useConfig } from '@/core/config';
import { useCurrentLyricLine, useLyric, useLyricOffset } from '@/core/lyric';
import { player, useCurrentMusic, useDuration } from '@/core/player';
import { layout, radius, space, useColors } from '@/design';
import { useT } from '@/i18n';
import { colord } from '@/utils/color';
import { formatDuration } from '@/utils/time';
import { showLyricSearchPanel } from '@/widgets/overlays/LyricSearchPanel';

import { useLyricClock } from '../hooks/useLyricClock';
import { bottomsAscending, findLineAt, type LineBox } from '../lib/lineAt';
import { lyricTextSizes } from '../lib/lyricFontSize';
import { isStructuredLyric, planClockedWindow } from '../lib/lyricTiming';
import { rgbaString, toRgba } from '../lib/rgba';

import { ClockedLyricLine, PlainLyricLine } from './LyricLineView';

// 顶/底透明度渐隐长度（Android fadingEdgeLength；几何字面量）
const FADE_EDGE_LENGTH = 64;
// 拖拽停止后 scrub 指示条保留时长，随后恢复自动居中
const SCRUB_LINGER_MS = 1800;
// seek 后等待当前行追上的兑底超时（接近末尾等永追不上时解除抑制）
const SEEK_SETTLE_MS = 1200;

/**
 * 背景人声（和声、叠句）比主行淡：普通色与高亮色各自的不透明度再乘这个系数
 * 组件自有的视觉量，不进 token：只此一处在用
 */
const BACKGROUND_DIM_ALPHA = 0.6;
const BACKGROUND_ACTIVE_ALPHA = 0.8;

export const LyricView = memo(function LyricViewBase({
    visible = true,
}: {
    /** 歌词画布此刻是否在屏幕上；翻页版停在封面页时传 false，逐字高亮随之停止逐帧推进 */
    visible?: boolean;
}) {
    const t = useT();
    const colors = useColors();
    const fontSizeLevel = useConfig('lyric.fontSize') ?? 'standard';
    // 字号档位对应行字号和固定行高；档位变化后由 onContentSizeChange 重新测量并居中
    const sizes = useMemo(() => lyricTextSizes(fontSizeLevel), [fontSizeLevel]);
    const showTranslation = useConfig('lyric.showTranslation') ?? false;
    const showRomanization = useConfig('lyric.showRomanization') ?? false;
    const { status, lines, timed } = useLyric();
    const { index: activeIndex } = useCurrentLyricLine();
    // 背景人声的两个颜色：由主行的颜色调淡得到
    const backgroundDimColor = useMemo(
        () =>
            rgbaString(toRgba(colors.coverTextSecondary, BACKGROUND_DIM_ALPHA)),
        [colors.coverTextSecondary],
    );
    const backgroundActiveColor = useMemo(
        () => rgbaString(toRgba(colors.coverAccent, BACKGROUND_ACTIVE_ALPHA)),
        [colors.coverAccent],
    );
    /*
     * 带结构化信息的歌词：当前行附近的几行交给歌词时钟驱动（按各行自己的起止高亮、有片段就逐字），
     * 其余的行、以及所有不带结构化信息的歌词，仍是原来的整行渲染。
     * 窗口只随当前行变化重算，大小固定，与全曲行数无关
     */
    const structured = useMemo(
        () => timed && isStructuredLyric(lines),
        [timed, lines],
    );
    const clockedWindow = useMemo(
        () =>
            structured
                ? planClockedWindow(lines, activeIndex, showRomanization)
                : null,
        [structured, lines, activeIndex, showRomanization],
    );
    const clock = useLyricClock(
        clockedWindow === null
            ? 'off'
            : clockedWindow.animated
            ? 'smooth'
            : 'coarse',
        visible,
    );
    const { effective: offset } = useLyricOffset();
    const totalDuration = useDuration();
    // 纯文本歌词无时间轴：可滚动浏览但不弹 scrub、不可定位
    const canSeek =
        timed &&
        lines.length > 0 &&
        Number.isFinite(totalDuration) &&
        totalDuration > 0;

    const scrollRef = useRef<ScrollViewInstance>(null);
    const [viewportH, setViewportH] = useState(0);
    // 各行内容坐标（y + 高）：居中滚动与拖拽定位用，ref 避免布局回调触发重渲
    const lineLayouts = useRef<LineBox[]>([]);
    // 用户是否正在滑动（含惯性 + 余韵）：区分自动滚动，自动滚动不弹 scrub
    const userScrolling = useRef(false);
    const dismissTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    // 拖拽命中的居中行号（null=不显示）：驱动 scrub 指示条
    const [scrubIndex, setScrubIndexState] = useState<number | null>(null);
    // 只在命中行真正变化时更新状态：拖动期间滚动回调很密，同一行不重复排更新
    const scrubIndexRef = useRef<number | null>(null);
    const setScrubIndex = useCallback((next: number | null) => {
        if (scrubIndexRef.current !== next) {
            scrubIndexRef.current = next;
            setScrubIndexState(next);
        }
    }, []);
    // seek 后停留的目标行：抑制自动居中回跳，等 core 当前行追上再解除
    const [pendingSeek, setPendingSeek] = useState<number | null>(null);

    const scrollToLine = useCallback(
        (i: number, animated: boolean) => {
            const l = lineLayouts.current[i];
            if (!l || viewportH === 0) {
                return;
            }
            const y = Math.max(0, l.y + l.height / 2 - viewportH / 2);
            scrollRef.current?.scrollTo({ y, animated });
        },
        [viewportH],
    );

    // 居中目标：拖拽中暂停；seek 后停在目标行等追上；否则跟当前行
    useEffect(() => {
        if (scrubIndex !== null) {
            return;
        }
        if (pendingSeek !== null) {
            scrollToLine(pendingSeek, true);
            return;
        }
        if (activeIndex >= 0) {
            scrollToLine(activeIndex, true);
        }
    }, [activeIndex, scrubIndex, pendingSeek, scrollToLine]);

    // 当前行追上 seek 目标 → 解除抑制
    useEffect(() => {
        if (pendingSeek !== null && activeIndex === pendingSeek) {
            setPendingSeek(null);
        }
    }, [activeIndex, pendingSeek]);

    useEffect(() => {
        return () => {
            if (dismissTimer.current) {
                clearTimeout(dismissTimer.current);
            }
            if (settleTimer.current) {
                clearTimeout(settleTimer.current);
            }
        };
    }, []);

    // 行底是否单调：每批测量后作废、首次定位时重算一次（拖动中的定位不再逐次 O(n) 校验）
    const ascendingRef = useRef<{ count: number; value: boolean } | null>(null);
    const onLineLayout = useCallback((i: number, y: number, height: number) => {
        lineLayouts.current[i] = { y, height };
        ascendingRef.current = null;
    }, []);

    // 拖动中约每 32ms 一次：行底单调时按已测行坐标二分 O(log n)，重新测量中坐标新旧混合时退回线性
    const findCenterIndex = useCallback(
        (scrollY: number): number => {
            const layouts = lineLayouts.current;
            const count = lines.length;
            if (ascendingRef.current?.count !== count) {
                ascendingRef.current = {
                    count,
                    value: bottomsAscending(layouts, count),
                };
            }
            return findLineAt(
                layouts,
                count,
                scrollY + viewportH / 2,
                ascendingRef.current.value,
            );
        },
        [lines.length, viewportH],
    );

    const scheduleScrubDismiss = useCallback(() => {
        if (dismissTimer.current) {
            clearTimeout(dismissTimer.current);
        }
        dismissTimer.current = setTimeout(() => {
            userScrolling.current = false;
            setScrubIndex(null);
        }, SCRUB_LINGER_MS);
    }, [setScrubIndex]);

    // 拖拽开始即建立 scrub（立刻暂停自动居中，堵住 begin→首帧 onScroll 的竞态窗口）
    const onScrollBeginDrag = useCallback(
        (e: NativeSyntheticEvent<NativeScrollEvent>) => {
            if (!canSeek) {
                return;
            }
            userScrolling.current = true;
            setPendingSeek(null);
            if (dismissTimer.current) {
                clearTimeout(dismissTimer.current);
                dismissTimer.current = null;
            }
            setScrubIndex(findCenterIndex(e.nativeEvent.contentOffset.y));
        },
        [canSeek, findCenterIndex, setScrubIndex],
    );

    const onScroll = useCallback(
        (e: NativeSyntheticEvent<NativeScrollEvent>) => {
            if (!userScrolling.current) {
                return;
            }
            if (dismissTimer.current) {
                clearTimeout(dismissTimer.current);
                dismissTimer.current = null;
            }
            setScrubIndex(findCenterIndex(e.nativeEvent.contentOffset.y));
        },
        [findCenterIndex, setScrubIndex],
    );

    // 内容尺寸变化（首次布局 / 切换译文）时把目标行居中；延一帧确保各行 onLayout 已更新
    // lineLayouts（onContentSizeChange 可能早于子行 onLayout 派发），再按最新交互态复核
    const onContentSizeChange = useCallback(() => {
        const target = pendingSeek ?? activeIndex;
        if (target < 0) {
            return;
        }
        requestAnimationFrame(() => {
            if (userScrolling.current || scrubIndex !== null) {
                return;
            }
            scrollToLine(target, false);
        });
    }, [scrubIndex, pendingSeek, activeIndex, scrollToLine]);

    const scrubTarget = scrubIndex != null ? lines[scrubIndex] ?? null : null;
    const scrubPosition =
        canSeek && scrubTarget && Number.isFinite(scrubTarget.time + offset)
            ? Math.min(totalDuration, Math.max(0, scrubTarget.time + offset))
            : null;

    // 定位：跳到 scrub 命中行并播放；停在目标行等当前行追上（不回跳）
    const handleScrubSeek = useCallback(() => {
        if (scrubIndex == null || scrubPosition == null) {
            return;
        }
        const line = lines[scrubIndex];
        if (line) {
            setPendingSeek(scrubIndex);
            player.seekTo(scrubPosition).catch(() => {});
            player.play().catch(() => {});
            if (settleTimer.current) {
                clearTimeout(settleTimer.current);
            }
            settleTimer.current = setTimeout(
                () => setPendingSeek(null),
                SEEK_SETTLE_MS,
            );
        }
        if (dismissTimer.current) {
            clearTimeout(dismissTimer.current);
            dismissTimer.current = null;
        }
        userScrolling.current = false;
        setScrubIndex(null);
    }, [scrubIndex, lines, scrubPosition, setScrubIndex]);

    const currentMusic = useCurrentMusic();
    const openSearchLyric = useCallback(() => {
        if (currentMusic) {
            showLyricSearchPanel({ item: currentMusic });
        }
    }, [currentMusic]);

    const spacer = viewportH / 2;
    const pillBg = colord(colors.coverVeil).alpha(0.72).toRgbString();
    const scrubTime =
        scrubPosition != null ? formatDuration(scrubPosition) : '';
    const empty =
        status === 'unavailable' || (status === 'loaded' && lines.length === 0);
    // wrap 恒挂载测量 viewportH：viewportH 未就绪(=0)就渲歌词会以 spacer=0 顶对齐、随后闪一下才居中
    // loading/空态期间已把 viewportH 量好，切歌 remount 后歌词一出即居中
    const ready = status === 'loaded' && lines.length > 0 && viewportH > 0;
    return (
        <View
            style={styles.wrap}
            onLayout={e => setViewportH(e.nativeEvent.layout.height)}
        >
            {empty ? (
                <View style={styles.center}>
                    <Text size="lg" color="coverText">
                        {t('musicDetail.noLyric')}
                    </Text>
                    <Pressable
                        onPress={openSearchLyric}
                        accessibilityRole="button"
                        accessibilityLabel={t('musicDetail.searchLyric')}
                        style={styles.searchHint}
                    >
                        <Text size="md" color="coverAccent">
                            {t('musicDetail.searchLyric')}
                        </Text>
                    </Pressable>
                </View>
            ) : ready ? (
                <>
                    <ScrollView
                        ref={scrollRef}
                        showsVerticalScrollIndicator={false}
                        overScrollMode="never"
                        fadingEdgeLength={FADE_EDGE_LENGTH}
                        scrollEventThrottle={32}
                        onScrollBeginDrag={onScrollBeginDrag}
                        onScroll={onScroll}
                        onScrollEndDrag={scheduleScrubDismiss}
                        onMomentumScrollEnd={scheduleScrubDismiss}
                        onContentSizeChange={onContentSizeChange}
                    >
                        <View style={{ height: spacer }} />
                        {lines.map((line, i) => {
                            const background = line.isBackground === true;
                            const common = {
                                index: i,
                                line,
                                showTranslation,
                                showRomanization,
                                active: i === activeIndex,
                                dimColor: background
                                    ? backgroundDimColor
                                    : colors.coverTextSecondary,
                                activeColor: background
                                    ? backgroundActiveColor
                                    : colors.coverAccent,
                                textSize: background
                                    ? sizes.background
                                    : sizes.main,
                                romanizationSize: background
                                    ? sizes.backgroundRomanization
                                    : sizes.romanization,
                                attached: background && i > 0,
                                onLayout: onLineLayout,
                            };
                            const clocked =
                                clockedWindow?.lines[i - clockedWindow.from];
                            return clocked ? (
                                <ClockedLyricLine
                                    key={i}
                                    {...common}
                                    clock={clock}
                                    start={clocked.start}
                                    liveEnd={clocked.liveEnd}
                                    textEnd={clocked.textEnd}
                                    karaoke={clocked.karaoke}
                                />
                            ) : (
                                <PlainLyricLine key={i} {...common} />
                            );
                        })}
                        <View style={{ height: spacer }} />
                    </ScrollView>
                    {scrubPosition != null ? (
                        <View
                            pointerEvents="box-none"
                            style={[
                                styles.scrub,
                                { top: (viewportH - layout.hitTarget) / 2 },
                            ]}
                        >
                            <Text
                                size="sm"
                                color="coverText"
                                pointerEvents="none"
                                style={[
                                    styles.scrubTime,
                                    { backgroundColor: pillBg },
                                ]}
                            >
                                {scrubTime}
                            </Text>
                            <View
                                pointerEvents="none"
                                style={[
                                    styles.scrubTrack,
                                    { backgroundColor: colors.coverBorder },
                                ]}
                            />
                            <IconButton
                                icon="play"
                                size="sm"
                                tone="coverText"
                                onPress={handleScrubSeek}
                                accessibilityLabel={`${t(
                                    'musicDetail.a11y.seekToLine',
                                )} ${scrubTime}`}
                            />
                        </View>
                    ) : null}
                </>
            ) : (
                <View style={styles.center}>
                    <Spinner size="lg" color="coverTextSecondary" />
                </View>
            )}
        </View>
    );
});

const styles = StyleSheet.create({
    wrap: {
        flex: 1,
    },
    center: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        gap: space.md,
    },
    searchHint: {
        minHeight: layout.hitTarget,
        justifyContent: 'center',
        paddingHorizontal: space.md,
    },
    scrub: {
        position: 'absolute',
        /** 负 left/right 抵消歌词页 gutter，令行内容满幅铺开 */
        left: -layout.screenGutter,
        right: -layout.screenGutter,
        height: layout.hitTarget,
        flexDirection: 'row',
        alignItems: 'center',
        /** 时间 pill 是实心内容，落在内容线上；右端定位键按 sm 图标外推 */
        paddingLeft: layout.screenGutter,
        paddingRight: iconButtonEdgeInset(layout.screenGutter, 'sm'),
        gap: space.sm,
    },
    scrubTime: {
        fontVariant: ['tabular-nums'],
        paddingHorizontal: space.sm,
        paddingVertical: space.xs,
        borderRadius: radius.sm,
        overflow: 'hidden',
    },
    scrubTrack: {
        flex: 1,
        height: StyleSheet.hairlineWidth,
    },
});
