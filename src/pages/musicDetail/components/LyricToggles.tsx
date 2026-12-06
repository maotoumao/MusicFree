/**
 * 歌词画布右下角的「音译」「翻译」开关：竖排一组、贴右，叠在歌词之上
 * 各自只在当前歌曲有对应内容时出现，都没有就什么都不渲染（纯文本歌词、无歌词、加载中自然落在这里）
 * 「翻译」写 lyric.showTranslation（歌词画布与悬浮歌词共读同一真相），「音译」写 lyric.showRomanization
 *
 * 顺序是音译在上、翻译在下：与歌词行里的堆叠一致（音译在原文上方、译文在下方），
 * 更常用的翻译也离拇指与工具行更近；只剩一个时它落在靠下的位置，不留空槽。
 *
 * 父级要给一层与歌词画布等大的容器（见 index.tsx / NowPlayingWide 的 lyricCanvas）；
 * 本组件绝对定位贴其右下，容器本身 box-none，只有两个开关接触摸，歌词其余部分照常拖动。
 * 画布右缘就是页面内容线（父级已留 screenGutter），所以对齐的是可见的圆底，而不是 44 的命中壳。
 * 整组最高到画布底以上 92（两个圆底 + 间距 8 + 底部留白 12）、宽 36：当前行恒居中，
 * 只有贴近视口底边且长到触及右侧的非当前行会从它下面穿过；歌词居中排版，短行碰不到
 *
 * 两态靠「有没有圆底」区分，颜色只是第二层：
 * 开 = 强调色低透明度圆底 + 强调色字形；关 = 只有一圈发丝描边 + coverTextSecondary 字形。
 * 用户把主色设成白色时 coverAccent 也是白，只靠「强调色 vs 正文色」分不清开关，
 * 实心底 / 空心圈这一层与颜色无关，那时仍然成立（关态因此不能改回 coverText）
 */
import { memo, useCallback, useMemo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { usePressAnimation } from '@/components/hooks/usePressAnimation';
import { Icon } from '@/components/ui/Icon';
import { config, useConfig } from '@/core/config';
import { useLyric } from '@/core/lyric';
import {
    borderWidth,
    iconSize,
    layout,
    pressScale,
    radius,
    space,
    useColors,
} from '@/design';
import { useT } from '@/i18n';
import { colord } from '@/utils/color';

import type { IconName } from '@/components/ui/icons.generated';

interface LyricToggleProps {
    icon: IconName;
    /** 字形边长（dp）：两个字形的墨量不同，各取各的才等重 */
    glyphSize: number;
    checked: boolean;
    accessibilityLabel: string;
    onPress: () => void;
}

/** 可见圆底的直径：小号控件的标称高（36）= 20 的字形四周各留 space.sm */
const DISC_SIZE = layout.controlHeight.sm;
/**
 * 命中壳比圆底每侧多出的一圈（4）：只接触摸、不可见
 * 两个壳上下紧挨，故两个圆底之间正好隔两圈 = 8（space.sm），命中区既不重叠也没有缝
 */
const SHELL_PAD = (layout.hitTarget - DISC_SIZE) / 2;
/**
 * 开启态圆底的不透明度：没有现成的 coverAccent 淡色 token（primarySoft 跟的是页面主色与浅深主题，
 * 而播放页恒深色、强调色另行派生），故就地从 coverAccent 派生。
 * 主色为白时靠「实心底 / 空心圈」区分开关，与透明度高低无关；
 * 取得偏淡：圆底会把背景往强调色方向抬，越实字形对比度掉得越多（亮封面上尤甚），也不与当前行抢视线。
 * 主题包给 coverAccent 本身带了透明度时取两者较小者，圆底永不比字形更实
 */
const ON_FILL_ALPHA = 0.16;
/** 字形与工具行图标同档（ToolButton 用 md = 20） */
const GLYPH_SIZE = iconSize.md;
/**
 * speech 的光学补偿：它的墨迹只占 24 格里的 20 × 17、且只有三笔，
 * languages 占满 20 × 20、六笔。同尺寸并排时 speech 明显偏小偏轻，放大一成（20 → 22）
 * 后墨迹高度相近（15.7 对 16.7），描边也随之略粗；两者仍在 Icon 的同一档描边内
 */
const SPEECH_GLYPH_SIZE = GLYPH_SIZE + 2;

/** 开启态圆底色：强调色的淡色，不透明度取 ON_FILL_ALPHA 与强调色自身 alpha 的较小者 */
function onFill(accent: string): string {
    const color = colord(accent);
    return color.alpha(Math.min(color.alpha(), ON_FILL_ALPHA)).toRgbString();
}

/** 单个开关：44 的命中壳里居中一个 36 的圆底，按压只缩圆底 */
function LyricToggle({
    icon,
    glyphSize,
    checked,
    accessibilityLabel,
    onPress,
}: LyricToggleProps) {
    const colors = useColors();
    const { animatedStyle, onPressIn, onPressOut } = usePressAnimation(
        pressScale.compact,
    );
    const stateStyle = useMemo(
        () =>
            checked
                ? { backgroundColor: onFill(colors.coverAccent) }
                : {
                      borderWidth: borderWidth.hairline,
                      borderColor: colors.coverBorder,
                  },
        [checked, colors.coverAccent, colors.coverBorder],
    );
    return (
        // checked：与工具行的开关同口径，读屏按 togglebutton 报开 / 关，标签不随状态变
        <Pressable
            onPress={onPress}
            onPressIn={onPressIn}
            onPressOut={onPressOut}
            accessibilityRole="togglebutton"
            accessibilityLabel={accessibilityLabel}
            accessibilityState={{ checked }}
            style={styles.shell}
        >
            <Animated.View style={[styles.disc, stateStyle, animatedStyle]}>
                <Icon
                    name={icon}
                    size={glyphSize}
                    color={checked ? 'coverAccent' : 'coverTextSecondary'}
                />
            </Animated.View>
        </Pressable>
    );
}

const LyricToggles = memo(function LyricTogglesBase() {
    const t = useT();
    const { hasTranslation, hasRomanization } = useLyric();
    const showTranslation = useConfig('lyric.showTranslation') ?? false;
    const showRomanization = useConfig('lyric.showRomanization') ?? false;
    const toggleTranslation = useCallback(() => {
        config.set('lyric.showTranslation', !showTranslation);
    }, [showTranslation]);
    const toggleRomanization = useCallback(() => {
        config.set('lyric.showRomanization', !showRomanization);
    }, [showRomanization]);
    if (!hasTranslation && !hasRomanization) {
        return null;
    }
    return (
        <View pointerEvents="box-none" style={styles.group}>
            {hasRomanization ? (
                <LyricToggle
                    icon="speech"
                    glyphSize={SPEECH_GLYPH_SIZE}
                    checked={showRomanization}
                    accessibilityLabel={t(
                        'musicDetail.lyricTools.romanization',
                    )}
                    onPress={toggleRomanization}
                />
            ) : null}
            {hasTranslation ? (
                <LyricToggle
                    icon="languages"
                    glyphSize={GLYPH_SIZE}
                    checked={showTranslation}
                    accessibilityLabel={t('musicDetail.lyricTools.translate')}
                    onPress={toggleTranslation}
                />
            ) : null}
        </View>
    );
});

const styles = StyleSheet.create({
    /**
     * 竖排贴右下，定位都按圆底算、再减掉壳多出的那一圈：
     * 右：圆底右缘落在画布右缘（页面内容线）；
     * 下：圆底离画布底 space.md，画布与工具行之间父级另有一段 space.md 的组间距，
     * 组内 8、组外 24，读起来是一组而不是工具行的延伸
     */
    group: {
        position: 'absolute',
        right: -SHELL_PAD,
        bottom: space.md - SHELL_PAD,
    },
    shell: {
        width: layout.hitTarget,
        height: layout.hitTarget,
        alignItems: 'center',
        justifyContent: 'center',
    },
    disc: {
        width: DISC_SIZE,
        height: DISC_SIZE,
        borderRadius: radius.full,
        alignItems: 'center',
        justifyContent: 'center',
    },
});

export { LyricToggles };
