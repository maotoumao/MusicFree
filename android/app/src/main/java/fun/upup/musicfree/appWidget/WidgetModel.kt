package `fun`.upup.musicfree.appWidget

/** 四种桌面小部件；尺寸断点与可选元素的取舍见 [WidgetLayoutPlanner] */
internal enum class WidgetKind { MINI, SQUARE, STANDARD, LYRIC }

/** 播放键的三种呈现：缓冲中用不定进度圈占住播放键的位置，控件尺寸不变 */
internal enum class WidgetPlayback { PLAYING, PAUSED, BUFFERING }

/** 背景风格：持久化值是对外契约（SharedPreferences），改名要兼容旧值 */
internal enum class WidgetBackgroundStyle(val storedValue: String) {
    /** 按系统深浅在深色 / 浅色两套配色间切换 */
    SYSTEM("system"),

    /** 底色取自当前封面并压暗；无封面时退回深色 */
    COVER("cover"),
    ;

    companion object {
        fun fromStored(value: String?): WidgetBackgroundStyle =
            entries.firstOrNull { it.storedValue == value } ?: SYSTEM
    }
}

/** 背景不透明度（百分比）：低于下限时文字在部分壁纸上看不清；范围与设置页滑杆一致 */
internal object WidgetBackgroundOpacity {
    const val MIN = 40
    const val MAX = 100

    fun coerce(percent: Int): Int = percent.coerceIn(MIN, MAX)
}

/** 曲目身份：与 JS 的 MediaRef 同口径（platform + id） */
internal data class TrackKey(val platform: String, val id: String)

/**
 * 按曲目身份存的小表（收藏态、歌词两行）：满了先淘汰最久没用到的，但调用方指定要留的身份（显示中 / 等待中）不淘汰
 * 只在主线程用
 */
internal class TrackTable<V>(private val capacity: Int) {
    private val entries = LinkedHashMap<TrackKey, V>(capacity + 1, LOAD_FACTOR, true)

    val size: Int get() = entries.size

    operator fun get(key: TrackKey?): V? = key?.let { entries[it] }

    fun put(key: TrackKey, value: V, keep: Set<TrackKey>) {
        entries[key] = value
        val iterator = entries.keys.iterator()
        while (entries.size > capacity && iterator.hasNext()) {
            val eldest = iterator.next()
            if (eldest != key && eldest !in keep) iterator.remove()
        }
    }

    fun retainOnly(keep: Set<TrackKey>) {
        entries.keys.retainAll(keep)
    }

    fun clear() = entries.clear()

    private companion object {
        const val LOAD_FACTOR = 0.75f
    }
}

/** 换代与封面提交的判定（纯函数，便于 JVM 单测） */
internal object FrameRules {
    /**
     * 能否就地更新已显示的那一代：只有本进程确认过身份的帧（key 非空）才行——
     * 磁盘快照的代次是上个进程的槽号，可能与本进程的新槽撞号
     */
    fun continues(frameKey: TrackKey?, frameGeneration: Long?, key: TrackKey, generation: Long): Boolean =
        frameKey != null && frameKey == key && frameGeneration == generation

    /** 提交时记下的封面来源：超时或加载失败都不记，之后的刷新会再试 */
    fun committedCoverKey(settled: Boolean, coverLoaded: Boolean, coverKey: String?): String? =
        if (settled && coverLoaded) coverKey else null
}

/**
 * 封面加载失败后的重试：同一代对同一来源最多重试一次，且只在元数据变化时重试（换句、进度拍不算）。
 * 元数据变化记成一个挂起的信号，留到真正发起重试或换代为止：它可能先于失败到达（首次加载还在途中，
 * 或与失败落在同一个合并窗口里），不能随某次重画清掉。
 * 首次加载走会话共用的加载器（在途与成功结果与通知栏共享）；重试要绕开它对「最近一次同一地址」的失败缓存，
 * 走小部件自己的加载器
 */
internal class CoverRetry {
    enum class Route { SHARED, FRESH, NONE }

    private var failed: Pair<Long, String>? = null
    private var retried = false
    private var metadataPending = false
    private var generation: Long? = null

    /** 同一首歌的元数据变了（换代时的那次不算，由 [onNewGeneration] 清掉） */
    fun noteMetadataChanged() {
        metadataPending = true
    }

    /** 换了一代：上一代挂起的信号作废，此后上一代迟到的加载结果不再记账 */
    fun onNewGeneration(generation: Long) {
        this.generation = generation
        metadataPending = false
    }

    /** 已失败、信号已到、还没重试过：调用方此刻应再刷新一次去发起重试 */
    fun retryReady(generation: Long, sourceKey: String): Boolean =
        failed == generation to sourceKey && metadataPending && !retried

    fun route(generation: Long, sourceKey: String): Route {
        if (failed != generation to sourceKey) return Route.SHARED
        if (!retryReady(generation, sourceKey)) return Route.NONE
        retried = true
        metadataPending = false
        return Route.FRESH
    }

    fun onResult(generation: Long, sourceKey: String, loaded: Boolean) {
        if (this.generation.let { it != null && it != generation }) return
        val id = generation to sourceKey
        if (loaded) {
            if (failed == id) failed = null
        } else if (failed != id) {
            failed = id
            retried = false
        }
    }
}

/** 当前曲的展示信息；全为空串也算有曲（无标题的歌照样能播） */
internal data class WidgetTrack(
    val title: String,
    val artist: String,
    val album: String,
)

/** 渲染一次所需的全部状态（不含位图）；收藏与歌词已按曲目身份筛过，对不上的不会出现在这里 */
internal data class WidgetState(
    val track: WidgetTrack?,
    val playback: WidgetPlayback,
    val favorited: Boolean,
    val lyricCurrent: String,
    val lyricNext: String,
    val positionMs: Long,
    val durationMs: Long,
    /** 引擎与 JS 都在：按钮直接驱动播放；否则按钮一律打开 App */
    val controllable: Boolean,
)

/** 状态 → 文案与按钮形态，与尺寸无关 */
internal data class WidgetPresentation(
    val isEmpty: Boolean,
    val title: String,
    /** 「歌手 · 专辑」，缺哪项省哪项 */
    val subtitle: String,
    /** 方块与歌词卡顶部只放歌手 */
    val artist: String,
    /** 歌词卡中部两行；无词时当前句回退为「歌手 · 专辑」、下一句留空 */
    val lyricCurrent: String,
    val lyricNext: String,
    /** 当前句是不是真歌词（决定颜色）；回退文字用次要色 */
    val hasLyric: Boolean,
    val playback: WidgetPlayback,
    val favorited: Boolean,
    /** 0–1000；时长未知时为 0（进度条常驻，不因内容出现或消失） */
    val progressPermille: Int,
)

/** 某一尺寸、某一字号下各元素的取舍与尺寸；只看尺寸与系统字号，与歌曲内容无关 */
internal data class WidgetLayoutPlan(
    val showCover: Boolean,
    /** 封面边长 dp（仅 S+ 能在运行时改尺寸；低版本固定用布局里的值） */
    val coverSizeDp: Int,
    val titleSp: Float,
    val showSubtitle: Boolean,
    val showProgress: Boolean,
    /** 控制行里播放键左右的间距 dp（仅 S+ 可运行时调整） */
    val controlGapDp: Int,
    /** 歌词卡当前句最多几行；0 = 中部放不下，整块隐藏 */
    val lyricLines: Int,
    val showLyricNext: Boolean,
    val lyricSp: Float,
    val lyricNextSp: Float,
    /** 4×2 用「左侧大封面 + 右栏」的布局；此时 [coverSizeDp] 也是右栏的高 */
    val wide: Boolean,
    /** 迷你条低于常规高度（横屏或密集网格的一行）：去掉上下内边距、只留一行标题，44dp 控件居中、只裁透明边 */
    val compact: Boolean,
    /** 2×2 无封面时的唱片图标：播放键底边到压条顶边放得下（含上下间距）才显示，否则只留底色 */
    val showGlyph: Boolean,
)

internal object WidgetPresenter {
    private const val SUBTITLE_SEPARATOR = " · "

    /** 送进 RemoteViews 的文字上限：再长也显示不下，徒增 IPC 体积 */
    const val MAX_TEXT_CHARS = 120

    fun present(state: WidgetState): WidgetPresentation {
        val track = state.track
            ?: return WidgetPresentation(
                isEmpty = true,
                title = "",
                subtitle = "",
                artist = "",
                lyricCurrent = "",
                lyricNext = "",
                hasLyric = false,
                playback = WidgetPlayback.PAUSED,
                favorited = false,
                progressPermille = 0,
            )
        val subtitle = clip(subtitleOf(track.artist, track.album))
        val current = clip(state.lyricCurrent.trim())
        val hasLyric = current.isNotEmpty()
        return WidgetPresentation(
            isEmpty = false,
            title = clip(track.title.trim()),
            subtitle = subtitle,
            artist = clip(track.artist.trim()),
            lyricCurrent = if (hasLyric) current else subtitle,
            lyricNext = if (hasLyric) clip(state.lyricNext.trim()) else "",
            hasLyric = hasLyric,
            playback = state.playback,
            favorited = state.favorited,
            progressPermille = progressPermille(state.positionMs, state.durationMs),
        )
    }

    fun subtitleOf(artist: String, album: String): String =
        listOf(artist, album).map(String::trim).filter(String::isNotEmpty).joinToString(SUBTITLE_SEPARATOR)

    fun progressPermille(positionMs: Long, durationMs: Long): Int {
        if (durationMs <= 0) return 0
        return (positionMs.coerceIn(0, durationMs) * 1000 / durationMs).toInt()
    }

    /** 按字符（码点）截断，不把代理对切成半个 */
    fun clip(text: String, max: Int = MAX_TEXT_CHARS): String {
        if (text.codePointCount(0, text.length) <= max) return text
        return text.substring(0, text.offsetByCodePoints(0, max))
    }
}

/**
 * 按小部件实际尺寸与系统字号决定元素取舍与尺寸
 * emDp 把 sp 字号换成 dp（含系统字体缩放，14+ 为非线性），由调用方按当前配置提供；
 * 一个全角字宽约 1em；一行文字高按 [LINE_HEIGHT_FACTOR] em 计（布局关掉了 fallbackLineSpacing，中英行高一致）
 * 取舍顺序：先保标题至少放下 4 个字加省略号（收起封面），再依次让出副标题、进度条、下一句；按钮恒在
 */
internal class WidgetLayoutPlanner(
    /** 能否在运行时改视图尺寸（S+）；不能时 4×2 只用标准布局 */
    private val canResize: Boolean = true,
    private val emDp: (Float) -> Float,
) {

    private fun line(sp: Float) = emDp(sp) * LINE_HEIGHT_FACTOR

    private fun titleMinWidth(sp: Float, chars: Float = MIN_TITLE_CHARS) = chars * emDp(sp)

    fun plan(kind: WidgetKind, widthDp: Float, heightDp: Float): WidgetLayoutPlan = when (kind) {
        WidgetKind.MINI -> planMini(widthDp, heightDp)
        WidgetKind.SQUARE -> planSquare(heightDp)
        WidgetKind.STANDARD -> planStandardWide(widthDp, heightDp) ?: planStandard(widthDp, heightDp)
        WidgetKind.LYRIC -> planLyric(widthDp, heightDp)
    }

    private fun planMini(widthDp: Float, heightDp: Float): WidgetLayoutPlan {
        val compact = heightDp < MINI_REGULAR
        val inner = if (compact) heightDp else heightDp - 2 * MINI_PADDING_V
        // 高度够时先试大封面；宽度只差一点（如 5 列桌面的 280dp 档）就退回常规封面，不整个收起
        val candidates = if (heightDp >= MINI_TALL) listOf(MINI_COVER_LARGE, MINI_COVER) else listOf(MINI_COVER)
        val minTitle = titleMinWidth(TITLE_SP)
        val cover = candidates.firstOrNull { inner >= it && widthDp - MINI_FIXED - it - MINI_COVER_GAP >= minTitle }
        return base.copy(
            showCover = cover != null,
            coverSizeDp = (cover ?: candidates.first()).toInt(),
            showSubtitle = !compact && line(TITLE_SP) + TEXT_GAP + line(SUBTITLE_SP) <= inner,
            compact = compact,
        )
    }

    /** 播放键固定在封面右上角，压条整行给标题与歌手；两行压条会碰到播放键时只留标题 */
    private fun planSquare(heightDp: Float): WidgetLayoutPlan {
        val belowPlay = heightDp - SQUARE_PLAY_TOP - ICON_TOUCH
        val twoLines = line(SQUARE_TITLE_SP) + TEXT_GAP + line(SUBTITLE_SP) + 2 * SQUARE_STRIP_PADDING_V
        val showSubtitle = twoLines <= belowPlay
        val strip = maxOf(
            SQUARE_STRIP_MIN,
            if (showSubtitle) twoLines else line(SQUARE_TITLE_SP) + 2 * SQUARE_STRIP_PADDING_V,
        )
        return base.copy(
            titleSp = SQUARE_TITLE_SP,
            showSubtitle = showSubtitle,
            showGlyph = belowPlay - strip >= SQUARE_GLYPH + 2 * SQUARE_GLYPH_MARGIN,
        )
    }

    /**
     * 左侧大封面：边长取内高，但要给右栏留出三个按钮的宽度；为此缩得太多（封面明显矮于卡片）或标题放不下时返回 null
     */
    private fun planStandardWide(widthDp: Float, heightDp: Float): WidgetLayoutPlan? {
        if (!canResize) return null
        val inner = heightDp - 2 * CARD_PADDING
        val beside = widthDp - 2 * CARD_PADDING - WIDE_COVER_GAP
        val cover = minOf(inner, beside - 3 * ICON_TOUCH - 2 * WIDE_MIN_CONTROL_GAP)
        if (cover < WIDE_COVER_MIN || cover < inner * WIDE_COVER_MIN_FILL) return null
        val column = beside - cover
        val titleSp = if (cover >= WIDE_COVER_LARGE) TITLE_SP_LARGE else TITLE_SP
        val title = line(titleSp)
        val top = cover - ICON_TOUCH
        if (title > top || column - FAVORITE_WIDTH < titleMinWidth(titleSp)) return null
        val showProgress = title + PROGRESS_BLOCK <= top
        return base.copy(
            wide = true,
            coverSizeDp = cover.toInt(),
            titleSp = titleSp,
            showProgress = showProgress,
            showSubtitle = title + TEXT_GAP + line(SUBTITLE_SP) + (if (showProgress) PROGRESS_BLOCK else 0f) <= top,
            controlGapDp = ((column - 3 * ICON_TOUCH) / 3).coerceIn(WIDE_MIN_CONTROL_GAP, WIDE_MAX_CONTROL_GAP).toInt(),
        )
    }

    private fun planStandard(widthDp: Float, heightDp: Float): WidgetLayoutPlan {
        // 放大档要宽度也够：最窄档放大标题会把小封面挤掉
        val large = heightDp >= STANDARD_TALL && widthDp >= STANDARD_NARROW
        val titleSp = if (large) TITLE_SP_LARGE else TITLE_SP
        val top = heightDp - 2 * CARD_PADDING - CONTROLS_HEIGHT - STANDARD_ROW_GAP
        val title = line(titleSp)
        val subtitle = line(SUBTITLE_SP)
        val showProgress = title + PROGRESS_BLOCK <= top
        val topRowHeight = if (showProgress) top - PROGRESS_BLOCK else top
        // 顶部行右侧是收藏键
        val textWidth = widthDp - 2 * CARD_PADDING - ICON_TOUCH - COVER_GAP
        val candidates = if (large) {
            listOf(STANDARD_COVER_LARGE, STANDARD_COVER, STANDARD_COVER_SMALL, STANDARD_COVER_TINY)
        } else {
            listOf(STANDARD_COVER, STANDARD_COVER_SMALL, STANDARD_COVER_TINY)
        }
        // 最窄档（约 3 格）标题让到 4 个字也要留住小封面，免得上排只剩一行字、上松下紧
        val minTitle = titleMinWidth(titleSp, if (widthDp < STANDARD_NARROW) MIN_TITLE_CHARS_NARROW else MIN_TITLE_CHARS)
        val cover = candidates.firstOrNull { it <= topRowHeight && textWidth - it >= minTitle } ?: 0f
        return base.copy(
            showCover = cover > 0f,
            coverSizeDp = cover.toInt(),
            titleSp = titleSp,
            showProgress = showProgress,
            showSubtitle = title + TEXT_GAP + subtitle <= topRowHeight,
            controlGapDp = controlGap(widthDp),
        )
    }

    private fun planLyric(widthDp: Float, heightDp: Float): WidgetLayoutPlan {
        val title = line(TITLE_SP)
        val subtitle = line(SUBTITLE_SP)
        val showSubtitle = title + TEXT_GAP + subtitle <= LYRIC_TOP_ROW_MAX
        val topRow = maxOf(LYRIC_COVER, if (showSubtitle) title + TEXT_GAP + subtitle else title)
        val area = heightDp - 2 * CARD_PADDING - topRow - CONTROLS_HEIGHT - 2 * ROW_GAP
        // 两行当前句 + 下一句都放得下才用大字号；放不下时大字号只会让一行显示的字更少
        val large = widthDp >= STANDARD_NARROW &&
            2 * line(LYRIC_SP_LARGE) + line(LYRIC_NEXT_SP_LARGE) + LYRIC_NEXT_GAP <= area
        val lyricSp = if (large) LYRIC_SP_LARGE else LYRIC_SP
        val lyricNextSp = if (large) LYRIC_NEXT_SP_LARGE else LYRIC_NEXT_SP
        val current = line(lyricSp)
        val next = line(lyricNextSp) + LYRIC_NEXT_GAP
        val (lines, showNext) = when {
            area >= 2 * current + next -> 2 to true
            area >= current + next -> 1 to true
            area >= current -> 1 to false
            else -> 0 to false
        }
        val textWidth = widthDp - 2 * CARD_PADDING - ICON_TOUCH
        return base.copy(
            showCover = textWidth - LYRIC_COVER - COVER_GAP >= titleMinWidth(TITLE_SP),
            coverSizeDp = LYRIC_COVER.toInt(),
            showSubtitle = showSubtitle,
            controlGapDp = controlGap(widthDp),
            lyricLines = lines,
            showLyricNext = showNext,
            lyricSp = lyricSp,
            lyricNextSp = lyricNextSp,
        )
    }

    /** 三个 44dp 按钮居中，播放键两侧间距随宽度舒展；最窄档也保证三键加内边距放得下 */
    private fun controlGap(widthDp: Float): Int {
        val spare = (widthDp - 2 * CARD_PADDING - 3 * ICON_TOUCH).coerceAtLeast(0f)
        return (spare / 4).coerceIn(MIN_CONTROL_GAP, MAX_CONTROL_GAP).coerceAtMost(spare / 2).toInt()
    }

    companion object {
        const val TITLE_SP = 15f
        const val TITLE_SP_LARGE = 16f
        const val SUBTITLE_SP = 12f
        const val SQUARE_TITLE_SP = 14f
        const val LYRIC_SP = 18f
        const val LYRIC_NEXT_SP = 13.5f
        const val LYRIC_SP_LARGE = 22f
        const val LYRIC_NEXT_SP_LARGE = 15f

        /**
         * 单行文字的实际高度（em）：关掉 fallbackLineSpacing 后中英同高，含 includeFontPadding；
         * 在 API 36 / 480dpi 上实测 12、15、16sp 分别为 16.3、20.3、21.7dp，取 1.36 并向上留余量
         */
        const val LINE_HEIGHT_FACTOR = 1.36f

        /** 标题与副标题之间的间距（布局里的 marginTop） */
        const val TEXT_GAP = 2f

        /** 标题区至少放得下「4 个字 + 省略号」：再少就宁可收起封面 */
        const val MIN_TITLE_CHARS = 5f

        /** 图标按钮触控区 */
        const val ICON_TOUCH = 44f

        private const val MINI_PADDING_V = 6f

        /** 44dp 控件 + 上下内边距；更矮时进入紧凑档 */
        const val MINI_REGULAR = ICON_TOUCH + 2 * MINI_PADDING_V
        private const val MINI_COVER = 40f
        private const val MINI_COVER_LARGE = 48f
        private const val MINI_TALL = 64f
        private const val MINI_COVER_GAP = 10f

        /** 左右内边距 + 标题与按钮的间隔 + 上一首 / 播放 / 下一首三个触控区 */
        private const val MINI_FIXED = 10f + 6f + 3 * ICON_TOUCH + 4f

        private const val SQUARE_STRIP_PADDING_V = 10f

        /** 2×2 播放键距顶边（布局 marginTop） */
        private const val SQUARE_PLAY_TOP = 8f

        /** 2×2 压条最小高（布局 minHeight） */
        private const val SQUARE_STRIP_MIN = 56f

        /** 2×2 无封面的唱片图标边长与上下至少留的间距 */
        private const val SQUARE_GLYPH = 36f
        private const val SQUARE_GLYPH_MARGIN = 4f

        private const val CARD_PADDING = 12f
        private const val CONTROLS_HEIGHT = 48f
        private const val ROW_GAP = 6f
        private const val STANDARD_ROW_GAP = 4f
        private const val COVER_GAP = 12f

        private const val MIN_CONTROL_GAP = 8f
        private const val MAX_CONTROL_GAP = 28f

        /** 通栏进度条间距 + 进度条本身 */
        private const val PROGRESS_BLOCK = 9.5f
        private const val STANDARD_TALL = 170f
        private const val STANDARD_COVER_LARGE = 84f
        private const val STANDARD_COVER = 64f
        private const val STANDARD_COVER_SMALL = 48f
        private const val STANDARD_COVER_TINY = 40f
        private const val STANDARD_NARROW = 220f
        private const val MIN_TITLE_CHARS_NARROW = 4f

        private const val WIDE_COVER_GAP = 14f
        private const val WIDE_COVER_MIN = 80f

        /** 封面边长至少占卡片内高的比例，再小上下就空得明显 */
        private const val WIDE_COVER_MIN_FILL = 0.8f
        private const val WIDE_COVER_LARGE = 110f
        private const val WIDE_MIN_CONTROL_GAP = 4f
        private const val WIDE_MAX_CONTROL_GAP = 20f

        /** 收藏键占标题行的宽度：44dp 触控区 + 4dp 间隔 − 11dp 右侧外拉 */
        private const val FAVORITE_WIDTH = 37f

        private const val LYRIC_COVER = 40f
        private const val LYRIC_NEXT_GAP = 5f

        /** 顶部行允许被两行文字撑到的最大高度，再高就只留标题 */
        private const val LYRIC_TOP_ROW_MAX = 48f

        private val base = WidgetLayoutPlan(
            showCover = true,
            coverSizeDp = 64,
            titleSp = TITLE_SP,
            showSubtitle = true,
            showProgress = true,
            controlGapDp = MIN_CONTROL_GAP.toInt(),
            lyricLines = 2,
            showLyricNext = true,
            lyricSp = LYRIC_SP,
            lyricNextSp = LYRIC_NEXT_SP,
            wide = false,
            compact = false,
            showGlyph = true,
        )
    }
}
