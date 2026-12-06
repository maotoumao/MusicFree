/**
 * 歌词行的字号：主行按用户选的档位，音译与背景人声各小一档
 */
import { fontSize, lineHeightMultiplier } from '@/design';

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

function sizeOf(token: FontSizeToken, stepsDown: number): LyricTextSize {
    const at = FONT_SIZE_LADDER.indexOf(
        token as (typeof FONT_SIZE_LADDER)[number],
    );
    const stepped = FONT_SIZE_LADDER[Math.max(0, at - stepsDown)] ?? token;
    const size = fontSize[stepped];
    return { fontSize: size, lineHeight: size * lineHeightMultiplier.normal };
}

function lyricTextSizes(level: ConfigSchema['lyric.fontSize']): LyricTextSizes {
    const token = LYRIC_FONT_SIZE_TOKEN[level];
    return {
        main: sizeOf(token, 0),
        romanization: sizeOf(token, 1),
        background: sizeOf(token, 1),
        backgroundRomanization: sizeOf(token, 2),
    };
}

export { lyricTextSizes };
export type { LyricTextSize, LyricTextSizes };
