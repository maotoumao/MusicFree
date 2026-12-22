package `fun`.upup.musicfree.floatingLyric

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.TextView
import java.text.BreakIterator
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * 状态栏条：贴顶的单行歌词，纯展示。
 * 窗口恒穿透（窗口侧按 alwaysPassthrough 处理），所以这里没有任何手势与控件；
 * 窗口本身占满可用宽以便左右摆放，底色只画在文字上、不铺满整行；
 * 文字与挖孔同高且会撞上时，从挖孔处断开、分到两侧
 */
@SuppressLint("ViewConstructor")
class FloatingLyricBarView(context: Context) : FrameLayout(context), FloatingLyricContent {

    override val view: View get() = this

    /** 纯展示形态：一次触摸都不接收 */
    override val alwaysPassthrough: Boolean = true

    /** 位置按整屏算：positionY=0 要能落到系统状态栏那一带，而不是它的下沿 */
    override val usesFullBounds: Boolean = true

    private val surface = GradientDrawable().apply {
        cornerRadius = context.dpToPx(RADIUS_DP)
    }

    private val lyricView = TextView(context).apply {
        maxLines = 1
        ellipsize = TextUtils.TruncateAt.END
        gravity = Gravity.CENTER
        includeFontPadding = false
        background = surface
        // 无歌词时也留一段底，否则背景块塌成一个点、看着像残影
        minWidth = context.dpToPxInt(MIN_WIDTH_DP)
        val padH = context.dpToPxInt(TEXT_PADDING_H_DP)
        val padV = context.dpToPxInt(TEXT_PADDING_V_DP)
        setPadding(padH, padV, padH, padV)
    }

    private var backgroundOpacity = 0.0

    /** 归一化横向位置：0 靠左、0.5 居中、1 靠右 */
    private var positionX = 0.5f

    private var line = ""

    private var cutout: CutoutRange? = null
    private var windowWidth = 0

    /** 绕开挖孔时文字左缘在窗口内的位置；null = 没撞上挖孔，按 [positionX] 摆放 */
    private var splitTextLeft: Float? = null

    /** 断开后的内容宽（文字 + 挖孔空白） */
    private var splitContentWidth = 0f

    init {
        addView(
            lyricView,
            LayoutParams(
                LayoutParams.WRAP_CONTENT,
                LayoutParams.WRAP_CONTENT,
                Gravity.CENTER_HORIZONTAL,
            ),
        )
        renderSurface()
    }

    override fun applyStyle(config: FloatingLyricConfig) {
        backgroundOpacity = config.backgroundOpacity
        lyricView.setTextColor(cssToArgb(config.textColor))
        // 字号用 dp 而非 sp：App 受控字号，档位即最终视觉大小，不再叠系统字体缩放
        lyricView.setTextSize(TypedValue.COMPLEX_UNIT_DIP, config.fontSize.toFloat())
        // 默认无底色时靠阴影在浅色壁纸上保可读；深色字用不上，用户可关
        if (config.textShadow) {
            lyricView.setShadowLayer(context.dpToPx(SHADOW_RADIUS_DP), 0f, context.dpToPx(1f), SHADOW_COLOR)
        } else {
            lyricView.setShadowLayer(0f, 0f, 0f, Color.TRANSPARENT)
        }
        positionX = config.positionX.coerceIn(0f, 1f)
        arrangeText()
        renderSurface()
    }

    /** 文字宽度随歌词变化，每次布局后都要按新宽度重新摆放 */
    override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
        super.onLayout(changed, left, top, right, bottom)
        placeHorizontally()
    }

    /** 布局恒居中，这里只算相对居中的偏移：可移动范围 = 窗口宽 − 文字宽，长句占满时自然不动 */
    private fun placeHorizontally() {
        val splitLeft = splitTextLeft
        lyricView.translationX = if (splitLeft == null) {
            (positionX - 0.5f) * (width - lyricView.width)
        } else {
            // 文字块有最小宽度，短句在块内居中，左侧会多出一截
            val inset = max((lyricView.width - splitContentWidth) / 2, lyricView.paddingLeft.toFloat())
            splitLeft - inset - lyricView.left
        }
    }

    override fun setCutout(cutout: CutoutRange?, windowWidth: Int) {
        if (cutout == this.cutout && windowWidth == this.windowWidth) {
            return
        }
        this.cutout = cutout
        this.windowWidth = windowWidth
        arrangeText()
    }

    /** 按挖孔、字号、位置重排当前句：撞上挖孔就在断点处插一段与孔同宽的空白 */
    private fun arrangeText() {
        val split = splitForCutout()
        splitTextLeft = split?.textLeft
        if (split == null) {
            lyricView.maxWidth = Int.MAX_VALUE
            lyricView.gravity = Gravity.CENTER
            lyricView.text = line
        } else {
            val paddingH = 2 * lyricView.paddingLeft
            lyricView.maxWidth =
                (split.textRight - split.textLeft + ROUNDING_SLACK_PX).roundToInt() + paddingH
            // 省略后的行比可用宽度窄，居中会让整行右移、压进挖孔；只有填不满最小宽度的短句才居中
            lyricView.gravity = if (split.contentWidth + paddingH > lyricView.minWidth) {
                Gravity.START or Gravity.CENTER_VERTICAL
            } else {
                Gravity.CENTER
            }
            lyricView.text = split.text
            splitContentWidth = split.contentWidth
        }
        // 文字没变、只挪位置时不会触发布局，这里直接摆一次
        placeHorizontally()
    }

    private class SplitLine(
        val text: CharSequence,
        val textLeft: Float,
        val textRight: Float,
        val contentWidth: Float,
    )

    private fun splitForCutout(): SplitLine? {
        val hole = cutout
        if (hole == null || line.isEmpty()) {
            return null
        }
        val breaks = lineBreaks(line)
        val charWidths = FloatArray(line.length)
        lyricView.paint.getTextWidths(line, charWidths)
        val prefixWidths = charWidths.runningFold(0f, Float::plus)
        val widths = FloatArray(breaks.size) { prefixWidths[breaks[it]] }
        val textWidth = widths.last()
        val padding = lyricView.paddingLeft.toFloat()
        val blockWidth = (textWidth + 2 * padding)
            .coerceIn(lyricView.minWidth.toFloat(), max(lyricView.minWidth, windowWidth).toFloat())
        val margin = context.dpToPx(CUTOUT_MARGIN_DP)
        val range = CutoutRange(hole.left - margin, hole.right + margin)
        val split = splitAroundCutout(
            breakWidths = widths,
            cutout = range,
            plainLeft = positionX * (windowWidth - blockWidth) +
                max((blockWidth - textWidth) / 2, padding),
            minLeft = padding,
            // 留出取整误差：正好放得下时不能因为差 1px 变成省略号
            maxRight = windowWidth - padding - ROUNDING_SLACK_PX,
            ellipsisWidth = lyricView.paint.measureText(ELLIPSIS),
            positionX = positionX,
        ) ?: return null
        val index = breaks[split.breakIndex]
        if (index == 0 || index == line.length) {
            return SplitLine(line, split.textLeft, split.textRight, textWidth)
        }
        val gap = range.width.roundToInt()
        val text = SpannableStringBuilder(line).insert(index, " ")
        text.setSpan(CutoutGapSpan(gap), index, index + 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        return SplitLine(text, split.textLeft, split.textRight, textWidth + gap)
    }

    /** 可断开的位置（含首尾）：中文逐字，英文在词间 */
    private fun lineBreaks(text: String): List<Int> {
        val iterator = BreakIterator.getLineInstance().apply { setText(text) }
        return generateSequence(iterator.first()) { iterator.next() }
            .takeWhile { it != BreakIterator.DONE }
            .toList()
    }

    /** 恒 1 行、只显示原文——放不下译文，也不做「原文 · 译文」拼接 */
    override fun setLine(original: String, translation: String?) {
        line = original
        arrangeText()
    }

    override fun resetTransientState() {
        line = ""
        arrangeText()
    }

    override fun dispose() {}

    /** 占满可用宽（左右各留 12dp），文字在其中左右摆放；底色只跟文字走，不会铺满 */
    override fun windowWidth(safeWidth: Int): Int =
        (safeWidth - 2 * context.dpToPxInt(SIDE_MARGIN_DP)).coerceAtLeast(0)

    override fun anchorHeight(): Int = if (height > 0) height else measuredHeight

    private fun renderSurface() {
        val alpha = (backgroundOpacity.coerceIn(0.0, 1.0) * 255).toInt()
        surface.setColor(Color.argb(alpha, 0, 0, 0))
    }

    companion object {
        private const val SIDE_MARGIN_DP = 12f
        private const val MIN_WIDTH_DP = 120f
        private const val RADIUS_DP = 10f
        private const val TEXT_PADDING_H_DP = 10f
        private const val TEXT_PADDING_V_DP = 3f
        /** 文字与挖孔之间的留白 */
        private const val CUTOUT_MARGIN_DP = 4f
        private const val ROUNDING_SLACK_PX = 2f
        private const val ELLIPSIS = "…"
        private const val SHADOW_RADIUS_DP = 3f
        private const val SHADOW_COLOR = 0x64000000.toInt()
    }
}
