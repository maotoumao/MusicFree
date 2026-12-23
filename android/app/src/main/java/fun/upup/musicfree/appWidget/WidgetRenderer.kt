package `fun`.upup.musicfree.appWidget

import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.res.ColorStateList
import android.os.Build
import android.provider.Settings
import android.util.Log
import android.util.SizeF
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.widget.RemoteViews
import androidx.annotation.ColorInt
import androidx.annotation.ColorRes
import androidx.annotation.DrawableRes
import androidx.annotation.IdRes
import androidx.annotation.LayoutRes
import `fun`.upup.musicfree.R

/** 颜色来源：资源色交给桌面按深浅模式现解析，固定色用于封面取色等与深浅无关的配色 */
internal sealed interface ColorSpec {
    data class Res(@ColorRes val id: Int) : ColorSpec
    data class Fixed(@ColorInt val color: Int) : ColorSpec
}

/**
 * 一套配色：background 为 null 时用布局自带的随系统深浅底色（浅色带细描边），否则铺这个纯色
 * 播放键圆底：随系统深浅时黑白反转，固定深色底时用白圆 + 底色图标
 * onDark = 进度条用深底版本、占位封面用深色版本
 * backgroundAlpha 只作用于底色（2×2 整块是封面，不用它）
 */
internal data class WidgetPalette(
    @ColorInt val background: Int?,
    val primary: ColorSpec,
    val secondary: ColorSpec,
    val onDark: Boolean,
    val backgroundAlpha: Int = OPAQUE,
) {
    /** 资源色配色：颜色全写在布局里，低版本不远程设置，交给桌面按自己的深浅配置解析 */
    val usesLayoutColors: Boolean get() = background == null

    companion object {
        private val SYSTEM = WidgetPalette(
            background = null,
            primary = ColorSpec.Res(R.color.widget_text_primary),
            secondary = ColorSpec.Res(R.color.widget_text_secondary),
            onDark = false,
        )

        /** 封面取色但当前没有封面：固定深色，不随系统深浅 */
        private val DARK = WidgetPalette(
            background = DARK_BACKGROUND,
            primary = ColorSpec.Fixed(CoverTint.PRIMARY_TEXT),
            secondary = ColorSpec.Fixed(DARK_SECONDARY),
            onDark = true,
        )

        /** 封面取色：底色已压暗到白字与浅灰字都达标 */
        private fun cover(@ColorInt tint: Int) = WidgetPalette(
            background = tint,
            primary = ColorSpec.Fixed(CoverTint.PRIMARY_TEXT),
            secondary = ColorSpec.Fixed(CoverTint.SECONDARY_TEXT),
            onDark = true,
        )

        fun of(
            style: WidgetBackgroundStyle,
            @ColorInt coverTint: Int?,
            hasCover: Boolean,
            opacityPercent: Int,
        ): WidgetPalette {
            val opaque = when (style) {
                WidgetBackgroundStyle.SYSTEM -> SYSTEM
                WidgetBackgroundStyle.COVER -> if (hasCover && coverTint != null) cover(coverTint) else DARK
            }
            if (opacityPercent >= WidgetBackgroundOpacity.MAX) return opaque
            // 透出壁纸后次要色的对比度不够（70% 时最差约 2.5），改用主文字色
            return opaque.copy(secondary = opaque.primary, backgroundAlpha = OPAQUE * opacityPercent / 100)
        }

        private const val OPAQUE = 255
        private const val DARK_BACKGROUND = 0xFF1A1A1E.toInt()
        private const val DARK_SECONDARY = 0xFFA8A8B2.toInt()
    }
}

/**
 * 把一次状态画成四种小部件的 RemoteViews；Android 12+ 按尺寸断点给多套，低版本按实例最小尺寸给一套
 * 哪些元素显示只看尺寸与字号（[WidgetLayoutPlanner]），文字缺项时留空行占位，切歌时版面不动
 */
internal class WidgetRenderer(private val ctx: Context) {

    private val isS = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
    private val planner = WidgetLayoutPlanner(canResize = isS, emDp = ::emDp)

    /** 送达返回 true；桌面进程挂了等失败返回 false，调用方据此决定要不要重发 */
    fun update(
        manager: AppWidgetManager,
        kind: WidgetKind,
        ids: IntArray,
        p: WidgetPresentation,
        controllable: Boolean,
        cover: PlaybackWidgets.CoverImages?,
        palette: WidgetPalette,
        key: TrackKey?,
    ): Boolean = try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val sized = breakpointsOf(kind).associate { (w, h) ->
                SizeF(w, h) to build(kind, planner.plan(kind, w, h), w, h, p, controllable, cover, palette, key)
            }
            manager.updateAppWidget(ids, RemoteViews(sized))
        } else {
            // 低版本没有按尺寸切换：取该实例报告的最小宽高（竖屏宽 × 横屏高）作保守估计
            for (id in ids) {
                val options = manager.getAppWidgetOptions(id)
                val (fallbackW, fallbackH) = breakpointsOf(kind).first()
                val w = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH).takeIf { it > 0 }?.toFloat() ?: fallbackW
                val h = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT).takeIf { it > 0 }?.toFloat() ?: fallbackH
                manager.updateAppWidget(id, build(kind, planner.plan(kind, w, h), w, h, p, controllable, cover, palette, key))
            }
        }
        true
    } catch (e: RuntimeException) {
        Log.w(TAG, "updateAppWidget failed for $kind", e)
        false
    }

    private fun build(
        kind: WidgetKind,
        plan: WidgetLayoutPlan,
        widthDp: Float,
        heightDp: Float,
        p: WidgetPresentation,
        controllable: Boolean,
        cover: PlaybackWidgets.CoverImages?,
        palette: WidgetPalette,
        key: TrackKey?,
    ): RemoteViews {
        val v = RemoteViews(ctx.packageName, layoutOf(kind, palette, plan.wide))
        applyBackground(v, kind, palette)
        applyCover(v, kind, plan, widthDp, heightDp, cover, palette)
        applyTexts(v, kind, plan, p, palette)
        applyControls(v, kind, plan, p, palette)
        applyProgress(v, kind, plan, p, palette)
        applyClicks(v, kind, p, controllable, key)
        return v
    }

    private fun applyBackground(v: RemoteViews, kind: WidgetKind, palette: WidgetPalette) {
        val color = palette.background
        if (color == null) {
            v.setViewVisibility(R.id.bg_tinted, View.GONE)
        } else {
            v.setViewVisibility(R.id.bg_tinted, View.VISIBLE)
            tintImage(v, R.id.bg_tinted, ColorSpec.Fixed(color))
        }
        if (kind == WidgetKind.SQUARE) return
        // 固定色底要独自决定透出多少壁纸，下面那层随系统的底色收起
        v.setViewVisibility(R.id.bg_system, if (color == null) View.VISIBLE else View.GONE)
        v.setInt(R.id.bg_system, "setImageAlpha", palette.backgroundAlpha)
        v.setInt(R.id.bg_tinted, "setImageAlpha", palette.backgroundAlpha)
    }

    private fun applyCover(
        v: RemoteViews,
        kind: WidgetKind,
        plan: WidgetLayoutPlan,
        widthDp: Float,
        heightDp: Float,
        cover: PlaybackWidgets.CoverImages?,
        palette: WidgetPalette,
    ) {
        if (kind != WidgetKind.SQUARE) {
            // 低版本改不了封面尺寸，按布局里的原尺寸判断放不放得下
            val fits = plan.showCover && (isS || plan.coverSizeDp >= layoutCoverDp(kind))
            v.setViewVisibility(R.id.cover_frame, if (fits) View.VISIBLE else View.GONE)
            if (!fits) return
            if (isS) {
                v.setViewLayoutWidth(R.id.cover_frame, plan.coverSizeDp.toFloat(), TypedValue.COMPLEX_UNIT_DIP)
                v.setViewLayoutHeight(R.id.cover_frame, plan.coverSizeDp.toFloat(), TypedValue.COMPLEX_UNIT_DIP)
            }
        }
        if (plan.wide) {
            v.setViewLayoutHeight(R.id.content, plan.coverSizeDp.toFloat(), TypedValue.COMPLEX_UNIT_DIP)
            v.setInt(
                R.id.cover_frame,
                "setBackgroundResource",
                if (palette.onDark) R.drawable.widget_cover_frame_dark else R.drawable.widget_cover_frame,
            )
        }
        if (cover != null) {
            v.setViewVisibility(R.id.cover, View.VISIBLE)
            v.setViewVisibility(R.id.cover_placeholder, View.GONE)
            // 低版本没有系统裁圆角：2×2 按实例宽高比裁好再给
            val bitmap = when {
                kind == WidgetKind.SQUARE && !isS ->
                    CoverBitmaps.fillRounded(cover.raw, widthDp, heightDp, SQUARE_RADIUS_DP)
                kind == WidgetKind.SQUARE || plan.wide -> cover.raw
                else -> cover.thumb
            }
            v.setImageViewBitmap(R.id.cover, bitmap)
        } else {
            v.setViewVisibility(R.id.cover, View.GONE)
            v.setViewVisibility(R.id.cover_placeholder, View.VISIBLE)
            v.setImageViewResource(R.id.cover_placeholder, placeholderOf(kind, palette.onDark))
        }
        if (kind == WidgetKind.SQUARE) {
            v.setViewVisibility(R.id.cover_glyph, if (cover == null && plan.showGlyph) View.VISIBLE else View.GONE)
            v.setImageViewResource(
                R.id.cover_glyph,
                if (palette.onDark) R.drawable.widget_placeholder_glyph_dark else R.drawable.widget_placeholder_glyph,
            )
        }
    }

    private fun applyTexts(v: RemoteViews, kind: WidgetKind, plan: WidgetLayoutPlan, p: WidgetPresentation, palette: WidgetPalette) {
        if (kind == WidgetKind.LYRIC) {
            applyLyric(v, plan, p, palette)
            if (p.isEmpty) return
        }
        val title = if (p.isEmpty) ctx.getString(R.string.app_widget_empty_title) else p.title
        val secondLine = when {
            p.isEmpty -> ctx.getString(R.string.app_widget_empty_hint)
            kind == WidgetKind.SQUARE || kind == WidgetKind.LYRIC -> p.artist
            else -> p.subtitle
        }
        v.setTextViewText(R.id.title, title.ifEmpty { BLANK_LINE })
        v.setTextViewTextSize(R.id.title, TypedValue.COMPLEX_UNIT_SP, plan.titleSp)
        // 缺歌手 / 专辑时留一行空白占位：行数只由尺寸决定，标题不因内容上下移动
        v.setTextViewText(R.id.subtitle, secondLine.ifEmpty { BLANK_LINE })
        // 方块空状态只留主句：提示行在 2 格宽里放不全，整块点按本就打开 App
        val showSecondLine = plan.showSubtitle && !(p.isEmpty && kind == WidgetKind.SQUARE)
        v.setViewVisibility(R.id.subtitle, if (showSecondLine) View.VISIBLE else View.GONE)
        if (kind == WidgetKind.STANDARD) {
            // 空状态没有控制行：内容整体纵向居中；有曲时上排顶对齐、余量放在两排之间
            v.setInt(R.id.content, "setGravity", if (p.isEmpty) Gravity.CENTER_VERTICAL else Gravity.TOP)
            v.setViewVisibility(R.id.row_gap, if (p.isEmpty) View.GONE else View.VISIBLE)
        }
        // 2×2 的压条是固定深色，文字色写死在布局里
        if (kind != WidgetKind.SQUARE) {
            textColor(v, R.id.title, palette.primary)
            textColor(v, R.id.subtitle, palette.secondary)
        }
    }

    /**
     * 当前句最多两行、下一句一行，左对齐，整体在中部纵向居中
     * 无词 / 间奏时当前句换成回退行「歌手 · 专辑」（布局里写的次要色）、下一句留空；空状态收起顶部行，中部放「主句 + 提示」
     */
    private fun applyLyric(v: RemoteViews, plan: WidgetLayoutPlan, p: WidgetPresentation, palette: WidgetPalette) {
        v.setViewVisibility(R.id.top_row, if (p.isEmpty) View.GONE else View.VISIBLE)
        // 空状态主句只占一行，「主句 + 提示」整体在中部居中
        val lines = if (p.isEmpty) 1 else plan.lyricLines
        v.setViewVisibility(R.id.lyric_area, if (lines > 0) View.VISIBLE else View.INVISIBLE)
        if (lines == 0) return
        val current = if (p.isEmpty) ctx.getString(R.string.app_widget_empty_title) else p.lyricCurrent
        val next = if (p.isEmpty) ctx.getString(R.string.app_widget_empty_hint) else p.lyricNext
        val fallback = !p.isEmpty && !p.hasLyric
        val shownId = if (fallback) R.id.lyric_fallback else R.id.lyric
        v.setViewVisibility(R.id.lyric, if (fallback) View.GONE else View.VISIBLE)
        v.setViewVisibility(R.id.lyric_fallback, if (fallback) View.VISIBLE else View.GONE)
        v.setTextViewText(shownId, current.ifEmpty { BLANK_LINE })
        v.setInt(shownId, "setMaxLines", lines)
        v.setTextViewTextSize(shownId, TypedValue.COMPLEX_UNIT_SP, plan.lyricSp)
        v.setTextViewTextSize(R.id.lyric_next, TypedValue.COMPLEX_UNIT_SP, plan.lyricNextSp)
        textColor(v, shownId, if (fallback) palette.secondary else palette.primary)
        v.setViewVisibility(R.id.lyric_next, if (p.isEmpty || plan.showLyricNext) View.VISIBLE else View.GONE)
        v.setTextViewText(R.id.lyric_next, next.ifEmpty { BLANK_LINE })
        textColor(v, R.id.lyric_next, palette.secondary)
    }

    private fun applyControls(
        v: RemoteViews,
        kind: WidgetKind,
        plan: WidgetLayoutPlan,
        p: WidgetPresentation,
        palette: WidgetPalette,
    ) {
        val showControls = !p.isEmpty
        applyPlay(v, kind, p.playback, palette)
        if (kind == WidgetKind.SQUARE) {
            v.setViewVisibility(R.id.btn_play, if (showControls) View.VISIBLE else View.GONE)
            return
        }
        if (kind == WidgetKind.MINI) {
            val density = ctx.resources.displayMetrics.density
            val padV = if (plan.compact) 0 else (MINI_PADDING_V_DP * density).toInt()
            val padStart = (MINI_PADDING_START_DP * density).toInt()
            val padEnd = (MINI_PADDING_END_DP * density).toInt()
            v.setViewPadding(R.id.row, padStart, padV, padEnd, padV)
            for (id in intArrayOf(R.id.btn_prev, R.id.btn_play, R.id.btn_next)) {
                v.setViewVisibility(id, if (showControls) View.VISIBLE else View.GONE)
            }
        } else {
            // 空状态整排收起，把高度让给引导文案
            v.setViewVisibility(R.id.controls, if (showControls) View.VISIBLE else View.GONE)
            if (isS) {
                val gap = plan.controlGapDp.toFloat()
                v.setViewLayoutMargin(R.id.btn_play, RemoteViews.MARGIN_START, gap, TypedValue.COMPLEX_UNIT_DIP)
                v.setViewLayoutMargin(R.id.btn_play, RemoteViews.MARGIN_END, gap, TypedValue.COMPLEX_UNIT_DIP)
            }
        }
        tintImage(v, R.id.btn_prev, palette.primary)
        tintImage(v, R.id.btn_next, palette.primary)

        if (kind == WidgetKind.STANDARD || kind == WidgetKind.LYRIC) {
            // 收藏键位置固定：有曲就在，已收藏使用暖珊瑚红高亮，未收藏为次要色描边
            // 空状态收起，宽度让给引导文案
            v.setViewVisibility(R.id.btn_favorite, if (showControls) View.VISIBLE else View.GONE)
            v.setImageViewResource(
                R.id.btn_favorite,
                if (p.favorited) R.drawable.ic_widget_favorite_filled else R.drawable.ic_widget_favorite,
            )
            val favoriteColor = when {
                p.favorited -> ColorSpec.Fixed(FAVORITE_ACTIVE_COLOR)
                isS -> palette.secondary
                palette.secondary is ColorSpec.Res -> ColorSpec.Fixed(ctx.getColor(palette.secondary.id))
                else -> palette.secondary
            }
            tintImage(v, R.id.btn_favorite, favoriteColor)
            v.setContentDescription(
                R.id.btn_favorite,
                ctx.getString(if (p.favorited) R.string.app_widget_unfavorite else R.string.app_widget_favorite),
            )
        }
    }

    /** 播放 / 暂停 / 缓冲共用同一个控件框，只换框里的图标或转圈 */
    private fun applyPlay(
        v: RemoteViews,
        kind: WidgetKind,
        playback: WidgetPlayback,
        palette: WidgetPalette,
    ) {
        val buffering = playback == WidgetPlayback.BUFFERING
        val playing = playback != WidgetPlayback.PAUSED
        // 低版本改不了 ProgressBar 的 indeterminateTint：缓冲态回退随系统深浅的圆底，与布局里的转圈颜色成对
        val fixedBackground = palette.background?.takeIf { !buffering || isS }
        val (circleRes, iconColor) = when {
            kind == WidgetKind.SQUARE ->
                R.drawable.widget_play_circle_frosted to ColorSpec.Res(R.color.widget_cover_play_icon)
            fixedBackground != null ->
                R.drawable.widget_play_circle_on_cover to ColorSpec.Fixed(fixedBackground)
            else -> R.drawable.widget_play_circle to ColorSpec.Res(R.color.widget_on_accent)
        }
        v.setImageViewResource(R.id.play_circle, circleRes)
        v.setViewVisibility(R.id.play_icon, if (buffering) View.INVISIBLE else View.VISIBLE)
        v.setViewVisibility(R.id.play_spinner, if (buffering) View.VISIBLE else View.GONE)
        v.setImageViewResource(R.id.play_icon, if (playing) R.drawable.ic_widget_pause else R.drawable.ic_widget_play)
        tintImage(v, R.id.play_icon, iconColor)
        if (isS) {
            when (iconColor) {
                is ColorSpec.Res -> v.setColorStateList(R.id.play_spinner, "setIndeterminateTintList", iconColor.id)
                is ColorSpec.Fixed -> v.setColorStateList(
                    R.id.play_spinner,
                    "setIndeterminateTintList",
                    ColorStateList.valueOf(iconColor.color),
                )
            }
        }
        v.setContentDescription(
            R.id.btn_play,
            ctx.getString(if (playing) R.string.app_widget_pause else R.string.app_widget_play),
        )
    }

    private fun applyProgress(v: RemoteViews, kind: WidgetKind, plan: WidgetLayoutPlan, p: WidgetPresentation, palette: WidgetPalette) {
        if (kind != WidgetKind.STANDARD) return
        val show = !p.isEmpty && plan.showProgress
        // 进度条的轨道色改不了（低版本不能运行时换 tint），按底色挑两条预置好的之一
        val visibleId = if (palette.onDark) R.id.progress_on_dark else R.id.progress
        val hiddenId = if (palette.onDark) R.id.progress else R.id.progress_on_dark
        v.setViewVisibility(hiddenId, View.GONE)
        v.setViewVisibility(visibleId, if (show) View.VISIBLE else View.GONE)
        if (show) v.setProgressBar(visibleId, PROGRESS_MAX, p.progressPermille, false)
    }

    private fun applyClicks(v: RemoteViews, kind: WidgetKind, p: WidgetPresentation, controllable: Boolean, key: TrackKey?) {
        val open = if (p.isEmpty) WidgetIntents.openApp(ctx) else WidgetIntents.openNowPlaying(ctx)
        v.setOnClickPendingIntent(android.R.id.background, open)
        if (p.isEmpty) return
        // 引擎没接上（进程刚被拉起、JS 未运行）时按钮也只打开 App：队列与收藏都在 JS，原生做不了主
        fun command(@IdRes id: Int, command: WidgetCommand) {
            v.setOnClickPendingIntent(id, if (controllable) WidgetIntents.command(ctx, command, key) else open)
        }
        command(R.id.btn_play, WidgetCommand.PLAY_PAUSE)
        if (kind == WidgetKind.SQUARE) return
        command(R.id.btn_prev, WidgetCommand.PREVIOUS)
        command(R.id.btn_next, WidgetCommand.NEXT)
        if (kind == WidgetKind.STANDARD || kind == WidgetKind.LYRIC) command(R.id.btn_favorite, WidgetCommand.FAVORITE)
    }

    /** S+ 资源色交给桌面现解析；低版本只设固定色（资源色已写在布局里，远程设成解析值会在深浅切换后失效） */
    private fun textColor(v: RemoteViews, @IdRes id: Int, color: ColorSpec) {
        when (color) {
            is ColorSpec.Res -> if (isS) v.setColorStateList(id, "setTextColor", color.id)
            is ColorSpec.Fixed -> v.setTextColor(id, color.color)
        }
    }

    /** S+ 用 tint；低版本 tint 不可远程设置，只对固定色用 colorFilter（资源色写在布局的 android:tint 里） */
    private fun tintImage(v: RemoteViews, @IdRes id: Int, color: ColorSpec) {
        if (isS) {
            when (color) {
                is ColorSpec.Res -> v.setColorStateList(id, "setImageTintList", color.id)
                is ColorSpec.Fixed -> v.setColorStateList(id, "setImageTintList", ColorStateList.valueOf(color.color))
            }
        } else if (color is ColorSpec.Fixed) {
            v.setInt(id, "setColorFilter", color.color)
        }
    }

    /**
     * sp → dp：直接读系统设置里的字体缩放，按线性换算
     * 不用本进程的 Configuration：进程起来后系统改了字号，这里的配置未必跟上；
     * 14+ 的非线性缩放在大字号时比线性小，按线性算偏保守，只会多让出空间不会挤
     */
    private fun emDp(sp: Float): Float {
        val scale = runCatching {
            Settings.System.getFloat(ctx.contentResolver, Settings.System.FONT_SCALE, 1f)
        }.getOrDefault(1f)
        return sp * scale
    }

    companion object {
        private const val TAG = "PlaybackWidgets"
        const val PROGRESS_MAX = 1000

        /** 迷你条横排的内边距（与 widget_mini.xml 一致；紧凑档去掉上下） */
        const val MINI_PADDING_START_DP = 10f
        const val MINI_PADDING_END_DP = 6f
        const val MINI_PADDING_V_DP = 6f

        /** 已收藏高亮珊瑚红（与 widget_colors.xml 中 widget_favorite_active 一致） */
        const val FAVORITE_ACTIVE_COLOR = 0xFFF24C58.toInt()

        /** 低版本 2×2 封面的外圆角（S+ 由系统按自己的半径裁） */
        const val SQUARE_RADIUS_DP = 20f

        /** 空文字仍要占一行高度 */
        const val BLANK_LINE = " "

        /**
         * 低版本远程设过固定色的视图，换回资源色配色时没法「撤销」：两种配色用两个布局 id（同一份布局的别名），
         * 桌面见 id 变了会重新 inflate，资源色重新按桌面配置解析
         */
        @LayoutRes
        fun layoutOf(kind: WidgetKind, palette: WidgetPalette, wide: Boolean): Int {
            if (wide) return R.layout.widget_standard_wide
            val fixed = !palette.usesLayoutColors && Build.VERSION.SDK_INT < Build.VERSION_CODES.S
            return when (kind) {
                WidgetKind.MINI -> if (fixed) R.layout.widget_mini_fixed_colors else R.layout.widget_mini
                WidgetKind.SQUARE -> if (fixed) R.layout.widget_square_fixed_colors else R.layout.widget_square
                WidgetKind.STANDARD -> if (fixed) R.layout.widget_standard_fixed_colors else R.layout.widget_standard
                WidgetKind.LYRIC -> if (fixed) R.layout.widget_lyric_fixed_colors else R.layout.widget_lyric
            }
        }

        /** 布局里写死的封面边长（低版本不能运行时改） */
        fun layoutCoverDp(kind: WidgetKind): Int = when (kind) {
            WidgetKind.MINI -> 40
            WidgetKind.STANDARD -> 64
            else -> 40
        }

        @DrawableRes
        fun placeholderOf(kind: WidgetKind, onDark: Boolean): Int = when {
            kind == WidgetKind.SQUARE && onDark -> R.drawable.widget_square_placeholder_dark
            kind == WidgetKind.SQUARE -> R.drawable.widget_square_placeholder
            onDark -> R.drawable.widget_thumb_placeholder_dark
            else -> R.drawable.widget_thumb_placeholder
        }

        /**
         * 尺寸断点（dp，宽 × 高，每种不超过系统上限 16 档）：系统挑「放得进实际尺寸的最大一档」，
         * 放不进任何一档时用最小档；第一档兼作低版本取不到实例尺寸时的兜底
         */
        fun breakpointsOf(kind: WidgetKind): List<Pair<Float, Float>> = when (kind) {
            WidgetKind.MINI -> grid(listOf(250f, 280f, 320f), listOf(40f, 56f, 64f, 72f, 88f))
            WidgetKind.SQUARE -> grid(listOf(110f, 150f), listOf(110f, 130f, 150f, 180f))
            // 4 列桌面的 4×2 多为 320dp 左右宽、高过 170dp：单加一档，大封面不必按 300dp 收小
            // 窄于 340dp 不设 200dp 高的档：拉高后沿用 170dp 那档的大封面，上下留白
            WidgetKind.STANDARD -> grid(listOf(180f, 220f, 260f, 300f), listOf(110f, 140f, 170f)) +
                (320f to 170f) +
                grid(listOf(340f), listOf(140f, 170f, 200f))
            WidgetKind.LYRIC -> grid(listOf(180f, 220f, 260f, 300f), listOf(180f, 220f, 260f))
        }

        fun grid(widths: List<Float>, heights: List<Float>): List<Pair<Float, Float>> =
            widths.flatMap { w -> heights.map { h -> w to h } }
    }
}
