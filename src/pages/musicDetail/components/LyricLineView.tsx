/**
 * 歌词行的三种渲染
 *
 * - PlainLyricLine：整行高亮，由「是否当前行」驱动。不带结构化信息的歌词（所有只给 LRC 的插件）
 *   当前行附近的行走它，与加入逐字歌词之前的渲染一致
 * - StaticLyricLine：不带动画的整行，观感等同高亮进度停在 0 的 PlainLyricLine。
 *   离当前行远、此刻不会变的行都走它（见 lib/animatedLines），一份歌词几千行时绝大多数是它
 * - ClockedLyricLine：由歌词时钟驱动——按行自己的起止时刻高亮，有片段就逐字高亮。
 *   只有当前行附近的几行会用它（见 lib/lyricTiming 的 planClockedWindow）
 *
 * 三者的排版相同（同一段文字拆不拆成片段、挂不挂动画，折行结果一样），所以一行在几种渲染之间切换时高度不变
 */
import { Component, memo, useEffect, useMemo, type ReactNode } from 'react';
import { StyleSheet, Text, type LayoutChangeEvent } from 'react-native';
import Animated, {
    interpolate,
    interpolateColor,
    useAnimatedStyle,
    useDerivedValue,
    useSharedValue,
    withTiming,
    type SharedValue,
} from 'react-native-reanimated';

import { duration, easing, fontWeight, space } from '@/design';

import {
    lineClock,
    linePhase,
    resolveSegmentEnds,
    segmentProgress,
    usableSegments,
} from '../lib/lyricTiming';
import { mixRgba, toRgba, type Rgba } from '../lib/rgba';

import type { LyricTextSize } from '../lib/lyricFontSize';
import type { LyricLine, LyricSegment } from '@/types';

interface LyricLineProps {
    index: number;
    line: LyricLine;
    showTranslation: boolean;
    showRomanization: boolean;
    /** 是否当前行（自动居中的焦点）：驱动放大；整行渲染时也驱动高亮 */
    active: boolean;
    dimColor: string;
    activeColor: string;
    /** 原文与译文的字号 */
    textSize: LyricTextSize;
    /** 音译的字号 */
    romanizationSize: LyricTextSize;
    /** 贴近上一行（背景人声跟在它伴随的主行后面） */
    attached: boolean;
    onLayout: (index: number, y: number, height: number) => void;
}

interface PlainLyricLineProps extends LyricLineProps {
    /**
     * 挂载那一刻高亮进度从哪起步，只在挂载时读一次
     *
     * 默认（false）直接处于目标状态：打开页面时当前行已经是高亮的，不播淡入。
     * true = 从 0 起步再过渡到目标：这一行原本是静态行、这一帧才换成本组件（跳转到它、或它刚进当前行附近），
     * 而一直挂着的行在这里会播一次淡入，这样补上
     */
    fadeIn?: boolean;
}

interface ClockedLyricLineProps extends LyricLineProps {
    /** 歌词时间轴上的当前位置（秒） */
    clock: SharedValue<number>;
    /** 本行的起止，见 lib/lyricTiming 的 LineSpan */
    start: number;
    liveEnd: number;
    textEnd: number | undefined;
    /** 是否逐字渲染 */
    karaoke: boolean;
}

/**
 * 当前行的放大幅度
 *
 * 不进 design token：只此一处在用，而 `pressScale` 那两档是「按压反馈」的语义、方向相反
 * （0.97 / 0.9 是缩小）。组件自有的几何量不进 token，留在组件内
 */
const ACTIVE_LINE_SCALE = 1.05;

const HIGHLIGHT_TIMING = { duration: duration.base, easing: easing.standard };

/** 插件给的文字按不可信处理：不是字符串就当没有，免得把对象当子节点渲染而崩掉 */
function asText(value: unknown): string {
    return typeof value === 'string' ? value : '';
}

/**
 * 当前行的放大进度：0 = 非当前行，1 = 当前行，平滑过渡
 * @param fadeIn 挂载时从 0 起步（见 PlainLyricLineProps.fadeIn）；默认直接取目标值
 */
function useFocusProgress(
    active: boolean,
    fadeIn = false,
): SharedValue<number> {
    const progress = useSharedValue(active && !fadeIn ? 1 : 0);
    useEffect(() => {
        progress.value = withTiming(active ? 1 : 0, HIGHLIGHT_TIMING);
    }, [active, progress]);
    return progress;
}

/**
 * 整行渲染的文字：音译 / 原文 / 译文同一 Text 换行叠放（共享高亮与缩放，onLayout 量到合并高度）
 * PlainLyricLine 与 StaticLyricLine 共用：两者排版一致，换组件时行高才不变
 */
function wholeLineText(
    line: LyricLine,
    showTranslation: boolean,
    showRomanization: boolean,
    romanizationSize: LyricTextSize,
): ReactNode {
    const text = asText(line.text);
    const translation = showTranslation ? asText(line.translation) : '';
    const romanization = showRomanization ? asText(line.romanization) : '';
    return (
        <>
            {romanization ? (
                <Text allowFontScaling={false} style={romanizationSize}>
                    {`${romanization}\n`}
                </Text>
            ) : null}
            {translation ? `${text}\n${translation}` : text}
        </>
    );
}

const PlainLyricLine = memo(function PlainLyricLineBase({
    index,
    line,
    showTranslation,
    showRomanization,
    active,
    dimColor,
    activeColor,
    textSize,
    romanizationSize,
    attached,
    onLayout,
    fadeIn,
}: PlainLyricLineProps) {
    // 0=非激活（次文字色） 1=激活（强调色 + 轻微放大），平滑过渡
    const progress = useFocusProgress(active, fadeIn);
    /*
     * 当前行走 `coverAccent`（跟随主题主色），并**保留 1.05 缩放**
     *
     * 缩放不能删：`coverAccent` 的派生只调 HSL 明度、原样保留色相与饱和度
     * （见 resolveThemeColors 的 adjustForContrast），所以它**不承诺有色相**——
     * 用户把主色设成灰或近白，accent 就是灰或近白（实测 #e0e0e0 原样派生成 #e0e0e0），
     * 而全部歌词行共用同一个 fontWeight：只靠颜色的话，那一档连「哪一行在放」都指不出来
     * （区分度弱到什么程度随封面与位置而变）
     *
     * 缩放是 paint-time 的，跑 UI 线程、不参与 Yoga 布局，故 onLayout 量到的高度与
     * 居中滚动 / 拖拽定位那套坐标都不受影响——换来的是「色相**或**尺寸」二者必有其一生效
     */
    const animStyle = useAnimatedStyle(() => ({
        color: interpolateColor(
            progress.value,
            [0, 1],
            [dimColor, activeColor],
        ),
        transform: [
            {
                scale: interpolate(
                    progress.value,
                    [0, 1],
                    [1, ACTIVE_LINE_SCALE],
                ),
            },
        ],
    }));
    const handleLayout = (e: LayoutChangeEvent) => {
        const { y, height } = e.nativeEvent.layout;
        onLayout(index, y, height);
    };
    return (
        <Animated.Text
            allowFontScaling={false}
            onLayout={handleLayout}
            style={[
                styles.line,
                attached && styles.attached,
                textSize,
                animStyle,
            ]}
        >
            {wholeLineText(
                line,
                showTranslation,
                showRomanization,
                romanizationSize,
            )}
        </Animated.Text>
    );
});

/**
 * 不带动画的整行：普通色、不放大，即高亮进度为 0 的 PlainLyricLine；不挂任何 Reanimated 的东西
 * 当前行与它的强调色用不上（静态行不会是当前行）
 */
const StaticLyricLine = memo(function StaticLyricLineBase({
    index,
    line,
    showTranslation,
    showRomanization,
    dimColor,
    textSize,
    romanizationSize,
    attached,
    onLayout,
}: LyricLineProps) {
    const handleLayout = (e: LayoutChangeEvent) => {
        const { y, height } = e.nativeEvent.layout;
        onLayout(index, y, height);
    };
    return (
        <Text
            allowFontScaling={false}
            onLayout={handleLayout}
            style={[
                styles.line,
                attached && styles.attached,
                textSize,
                { color: dimColor },
            ]}
        >
            {wholeLineText(
                line,
                showTranslation,
                showRomanization,
                romanizationSize,
            )}
        </Text>
    );
});

/** 逐字行里的一个片段：没唱到是普通色，唱完是高亮色，正在唱的按片段内进度过渡 */
const SegmentSpan = memo(function SegmentSpanBase({
    text,
    start,
    end,
    lineTime,
    lit,
    from,
    to,
}: {
    text: string;
    start: number;
    end: number;
    /** 钳在本行区间内的时刻：出了本行就不再变，本样式也就不再重算 */
    lineTime: SharedValue<number>;
    /** 本行唱完后归 0，把已高亮的片段一起淡回普通色 */
    lit: SharedValue<number>;
    from: Rgba;
    to: Rgba;
}) {
    const style = useAnimatedStyle(() => ({
        color: mixRgba(
            from,
            to,
            segmentProgress(lineTime.value, start, end) * lit.value,
        ),
    }));
    return (
        <Animated.Text allowFontScaling={false} style={style}>
            {text}
        </Animated.Text>
    );
});

function renderSegments(
    segments: readonly LyricSegment[],
    textEnd: number | undefined,
    lineTime: SharedValue<number>,
    lit: SharedValue<number>,
    from: Rgba,
    to: Rgba,
): ReactNode {
    const ends = resolveSegmentEnds(segments, textEnd);
    return segments.map((segment, i) => (
        <SegmentSpan
            key={i}
            text={segment.text}
            start={segment.time}
            end={ends[i] ?? segment.time}
            lineTime={lineTime}
            lit={lit}
            from={from}
            to={to}
        />
    ));
}

const ClockedLyricLineBase = memo(function ClockedLyricLineInner({
    index,
    line,
    showTranslation,
    showRomanization,
    active,
    dimColor,
    activeColor,
    textSize,
    romanizationSize,
    attached,
    onLayout,
    clock,
    start,
    liveEnd,
    textEnd,
    karaoke,
}: ClockedLyricLineProps) {
    const focus = useFocusProgress(active);
    const from = useMemo(() => toRgba(dimColor), [dimColor]);
    const to = useMemo(() => toRgba(activeColor), [activeColor]);

    const text = asText(line.text);
    const translation = showTranslation ? asText(line.translation) : '';
    const romanization = showRomanization ? asText(line.romanization) : '';
    // 片段不合用（缺字段、拼不回整行）就按整行文字渲染
    const textSegments = useMemo(
        () => (karaoke ? usableSegments(line.textSegments, text) : null),
        [karaoke, line.textSegments, text],
    );
    const romanizationSegments = useMemo(
        () =>
            karaoke && romanization
                ? usableSegments(line.romanizationSegments, romanization)
                : null,
        [karaoke, line.romanizationSegments, romanization],
    );
    // 片段覆盖到的最晚时刻：过了它片段的颜色就不再变
    const segmentsEnd = useMemo(() => {
        let latest = start;
        for (const segments of [textSegments, romanizationSegments]) {
            for (const end of segments
                ? resolveSegmentEnds(segments, textEnd)
                : []) {
                latest = Math.max(latest, end);
            }
        }
        return latest;
    }, [start, textEnd, textSegments, romanizationSegments]);

    // 0 = 没唱到，1 = 正在唱，2 = 唱完；只在跨过起止时刻那一帧变化
    const phase = useDerivedValue(() => linePhase(clock.value, start, liveEnd));
    // 整行的高亮程度：正在唱为 1，其余为 0
    const live = useDerivedValue<number>(() =>
        withTiming(phase.value === 1 ? 1 : 0, HIGHLIGHT_TIMING),
    );
    // 片段用：唱完后归 0。不用 live，免得行刚开始的淡入把第一个片段的进度压暗
    const lit = useDerivedValue<number>(() =>
        withTiming(phase.value === 2 ? 0 : 1, HIGHLIGHT_TIMING),
    );
    const lineTime = useDerivedValue(() =>
        lineClock(clock.value, start, segmentsEnd),
    );

    // 放大仍跟「是否当前行」走，与整行渲染一致；颜色改由时钟按本行起止驱动
    const animStyle = useAnimatedStyle(() => ({
        color: mixRgba(from, to, live.value),
        transform: [
            { scale: interpolate(focus.value, [0, 1], [1, ACTIVE_LINE_SCALE]) },
        ],
    }));
    const handleLayout = (e: LayoutChangeEvent) => {
        const { y, height } = e.nativeEvent.layout;
        onLayout(index, y, height);
    };
    return (
        <Animated.Text
            allowFontScaling={false}
            onLayout={handleLayout}
            style={[
                styles.line,
                attached && styles.attached,
                textSize,
                animStyle,
            ]}
        >
            {romanization ? (
                <Text allowFontScaling={false} style={romanizationSize}>
                    {romanizationSegments
                        ? renderSegments(
                              romanizationSegments,
                              textEnd,
                              lineTime,
                              lit,
                              from,
                              to,
                          )
                        : romanization}
                    {'\n'}
                </Text>
            ) : null}
            {textSegments
                ? renderSegments(textSegments, textEnd, lineTime, lit, from, to)
                : text}
            {translation ? `\n${translation}` : null}
        </Animated.Text>
    );
});

/**
 * 时钟驱动的行出错时退回整行渲染
 *
 * 片段来自插件，渲染前已逐条检查过；这道边界兜的是检查之外的意外，
 * 坏的只是这一行的逐字效果，不让整页歌词跟着白屏
 */
class ClockedLyricLine extends Component<
    ClockedLyricLineProps,
    { failed: boolean }
> {
    override state = { failed: false };

    static getDerivedStateFromError() {
        return { failed: true };
    }

    override render() {
        return this.state.failed ? (
            <PlainLyricLine {...this.props} />
        ) : (
            <ClockedLyricLineBase {...this.props} />
        );
    }
}

const styles = StyleSheet.create({
    line: {
        fontWeight: fontWeight.medium,
        textAlign: 'center',
        paddingVertical: space.md,
        paddingHorizontal: space.lg,
        includeFontPadding: false,
    },
    // 背景人声贴着它伴随的主行：收掉自己的上内距，再往上一行的下内距里收一格
    attached: {
        paddingTop: 0,
        marginTop: -space.sm,
    },
});

export { ClockedLyricLine, PlainLyricLine, StaticLyricLine };
