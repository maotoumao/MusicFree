/** 歌词内容：插件返回 / 关联歌词共用（原始未解析形态） */
export interface RawLyric {
    /** 原文：标准行级 LRC 或纯文本 */
    rawLrc?: string;
    /** 译文：标准行级 LRC 或纯文本 */
    translation?: string;
    /** 音译：标准行级 LRC 或纯文本 */
    romanization?: string;
    /** 结构化歌词（可带逐字时间）；校验后仍有有效行时优先于 rawLrc */
    lines?: RawLyricLine[];
    /** @deprecated 用 rawLrc；歌词 URL */
    lrc?: string;
}

/**
 * 插件协议里的一行歌词：一次演唱的时间区间，以及这句话的各种写法
 * 时间一律是毫秒、从曲目开头算起的绝对时刻（内部按秒计的是 LyricLine）
 */
export interface RawLyricLine {
    /** 开始时刻（毫秒） */
    start: number;
    /** 结束时刻（毫秒）；不知道就不填 */
    end?: number;
    /** 原文 */
    original: RawLyricText;
    /** 译文 */
    translation?: RawLyricText;
    /** 音译（不限于拉丁字母） */
    romanization?: RawLyricText;
    /** 演唱者标识：不透明字符串，只表示「相同 / 不同」 */
    voice?: string;
    /** 是否为背景人声（和声、叠句），与 voice 无关：同一演唱者也可以有背景行 */
    isBackground?: boolean;
}

/** 插件协议里的一段文本：整串字符串，或一组带时间的片段；原文 / 译文 / 音译共用 */
export type RawLyricText = string | RawLyricSegment[];

/** 插件协议里的一个带时间的文字片段；各片段按顺序直接拼接就是完整文本 */
export interface RawLyricSegment {
    /** 开始时刻（毫秒） */
    start: number;
    /** 结束时刻（毫秒）；不知道就不填 */
    end?: number;
    /** 这一段文字 */
    text: string;
}

/** 一行带时间戳的歌词 */
export interface LyricLine {
    /** 时间（秒） */
    time: number;
    /** 歌词正文（整行文字，始终存在） */
    text: string;
    /** 对应翻译（整行文字），仅在有译文时存在 */
    translation?: string;
    /** 对应音译（整行文字），仅在有音译时存在 */
    romanization?: string;
    /** 在有序歌词中的下标 */
    index?: number;
    /** 结束时刻（秒）；来源没给就没有，不拿下一行的开始时刻代替 */
    end?: number;
    /** 正文的逐字片段，拼起来等于 text；只有来源给了逐字时间才有 */
    textSegments?: LyricSegment[];
    /** 译文的逐字片段，拼起来等于 translation */
    translationSegments?: LyricSegment[];
    /** 音译的逐字片段，拼起来等于 romanization */
    romanizationSegments?: LyricSegment[];
    /** 背景人声（和声、叠句）：不当当前行，按自身时间独立高亮 */
    isBackground?: boolean;
    /** 演唱者标识：不透明字符串，只表示「相同 / 不同」 */
    voice?: string;
}

/** 一行歌词里带时间的文字片段（逐字 / 逐词） */
export interface LyricSegment {
    /** 开始时刻（秒） */
    time: number;
    /** 结束时刻（秒）；来源没给就没有 */
    end?: number;
    /** 这一段文字 */
    text: string;
}

/** 解析后的歌词（按时间升序的歌词行） */
export type ParsedLyric = LyricLine[];
