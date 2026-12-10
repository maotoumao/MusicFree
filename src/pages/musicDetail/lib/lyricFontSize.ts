/**
 * 歌词行的字号：主行按用户选的档位，音译与背景人声各小一档；平板、车机等大屏再按屏幕整体放大
 */
import { breakpoints, fontSize, lineHeightMultiplier, space } from '@/design';

import type { ConfigSchema } from '@/core/config';

type FontSizeToken = keyof typeof fontSize;

/** 一段歌词文字的字号与固定行高 */
interface LyricTextSize {
    fontSize: number;
    lineHeight: number;
}

/** 一个字号档位下四种文字各自的尺寸 */
interface LyricTextSizes {
    /** 主行的原文与译文 */
    main: LyricTextSize;
    /** 主行上方的音译 */
    romanization: LyricTextSize;
    /** 背景人声的原文与译文 */
    background: LyricTextSize;
    /** 背景人声上方的音译 */
    backgroundRomanization: LyricTextSize;
}

/** 歌词行字号档位 → design 字号 token */
const LYRIC_FONT_SIZE_TOKEN = {
    small: 'md',
    standard: 'lg',
    large: 'xl',
    xlarge: '2xl',
} as const satisfies Record<ConfigSchema['lyric.fontSize'], FontSizeToken>;

/** 字号 token 从小到大；「小一档」就是在这条梯子上往下走一格，到底为止 */
const FONT_SIZE_LADDER = [
    'xs',
    'sm',
    'md',
    'lg',
    'xl',
    '2xl',
] as const satisfies readonly FontSizeToken[];

/** 手机的参考最小边（dp）：0.x 的歌词字号按屏幕最小边等比缩放，在这个宽度上与现在各档的字号基本一致 */
const PHONE_REFERENCE_EDGE = 412;
/** 最大档一行至少要放下的汉字数：大屏放大以此封顶，窄栏里不至于一行只剩几个字 */
const MIN_CHARS_PER_LINE = 11;
/** 歌词行两侧内距之和（与 LyricLineView 的 line 样式一致） */
const LYRIC_LINE_PADDING = 2 * space.lg;
/** 放大倍数上限：再大一行就放不下几个字了 */
const MAX_LYRIC_FONT_SCALE = 2;

/**
 * 歌词字号的屏幕放大倍数
 * - 手机（窗口最小边 < tabletMinEdge）恒为 1，与现在完全一致
 * - 平板、车机等大屏按最小边等比放大，恢复 0.x「屏幕越大字越大」（#750：车机上最大档只有 0.x 的约六成）。
 *   0.x 歌词占满全宽，1.0 横屏是封面、歌词分栏，所以再按歌词画布的宽度封顶：最大档一行至少放下 MIN_CHARS_PER_LINE 个字
 */
function lyricFontScaleFor(
    windowWidth: number,
    windowHeight: number,
    canvasWidth: number,
): number {
    const minEdge = Math.min(windowWidth, windowHeight);
    if (minEdge < breakpoints.tabletMinEdge) {
        return 1;
    }
    return Math.min(
        minEdge / PHONE_REFERENCE_EDGE,
        Math.max(
            1,
            (canvasWidth - LYRIC_LINE_PADDING) /
                (MIN_CHARS_PER_LINE * fontSize[LYRIC_FONT_SIZE_TOKEN.xlarge]),
        ),
        MAX_LYRIC_FONT_SCALE,
    );
}

function sizeOf(
    token: FontSizeToken,
    stepsDown: number,
    scale: number,
): LyricTextSize {
    const at = FONT_SIZE_LADDER.indexOf(
        token as (typeof FONT_SIZE_LADDER)[number],
    );
    const stepped = FONT_SIZE_LADDER[Math.max(0, at - stepsDown)] ?? token;
    const size = Math.round(fontSize[stepped] * scale);
    return { fontSize: size, lineHeight: size * lineHeightMultiplier.normal };
}

function lyricTextSizes(
    level: ConfigSchema['lyric.fontSize'],
    scale = 1,
): LyricTextSizes {
    const token = LYRIC_FONT_SIZE_TOKEN[level];
    return {
        main: sizeOf(token, 0, scale),
        romanization: sizeOf(token, 1, scale),
        background: sizeOf(token, 1, scale),
        backgroundRomanization: sizeOf(token, 2, scale),
    };
}

export { lyricFontScaleFor, lyricTextSizes };
export type { LyricTextSize, LyricTextSizes };
