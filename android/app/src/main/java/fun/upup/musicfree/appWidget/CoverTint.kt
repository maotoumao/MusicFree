package `fun`.upup.musicfree.appWidget

import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow

/**
 * 「封面取色」背景：从封面像素挑代表色，再压暗到白色主文字与浅灰次要文字都满足对比度
 * 纯 ARGB 整数运算，不碰 android.graphics，便于 JVM 单测
 */
internal object CoverTint {
    /** 封面取色背景上的主文字（白）与次要文字（柔和亮灰） */
    const val PRIMARY_TEXT = 0xFFFFFFFF.toInt()
    const val SECONDARY_TEXT = 0xFFDCDCE2.toInt()

    /** 取色底需兼顾可读性与色彩氛围：白字 ≥ 5.2（高于 AA 4.5）、浅灰字 ≥ 4.5 */
    const val MIN_PRIMARY_CONTRAST = 5.2
    const val MIN_SECONDARY_CONTRAST = 4.5

    /** 播放键实心圆的强调色 */
    const val ACCENT = 0xFFE8590C.toInt()

    /**
     * 强调色与底色对比低于此值时，播放圆外加白描边才认得出（按 WCAG 1.4.11 非文本 3:1）
     * 不取 2：底色为让浅灰字 ≥ 4.5 已压到亮度 ≤ 0.095，与强调色的对比恒 ≥ 2.02，门槛 2 永远不触发
     */
    const val MIN_ACCENT_CONTRAST = 3.0

    private const val DARKEN_STEP = 0.92

    /**
     * 代表色：按饱和度加权平均，鲜艳像素权重大，免得大片灰白把主色冲淡成泥色
     * 全透明像素不计；没有可用像素时返回 null
     */
    fun dominantColor(pixels: IntArray): Int? {
        var r = 0.0
        var g = 0.0
        var b = 0.0
        var total = 0.0
        for (p in pixels) {
            if (alpha(p) < 128) continue
            val pr = red(p)
            val pg = green(p)
            val pb = blue(p)
            val hi = max(pr, max(pg, pb))
            val lo = min(pr, min(pg, pb))
            val saturation = if (hi == 0) 0.0 else (hi - lo).toDouble() / hi
            val weight = 0.15 + saturation * (hi / 255.0)
            r += pr * weight
            g += pg * weight
            b += pb * weight
            total += weight
        }
        if (total == 0.0) return null
        return rgb((r / total).toInt(), (g / total).toInt(), (b / total).toInt())
    }

    /** 逐步等比压暗 RGB（保色相）直到两档文字都达标；纯黑必然达标，循环有界 */
    fun backgroundFor(color: Int): Int {
        var c = rgb(red(color), green(color), blue(color))
        while (!isReadable(c)) {
            c = rgb(
                (red(c) * DARKEN_STEP).toInt(),
                (green(c) * DARKEN_STEP).toInt(),
                (blue(c) * DARKEN_STEP).toInt(),
            )
        }
        return c
    }

    fun accentNeedsOutline(background: Int): Boolean = contrast(ACCENT, background) < MIN_ACCENT_CONTRAST

    fun isReadable(background: Int): Boolean =
        contrast(PRIMARY_TEXT, background) >= MIN_PRIMARY_CONTRAST &&
            contrast(SECONDARY_TEXT, background) >= MIN_SECONDARY_CONTRAST

    /** WCAG 2.x 对比度 */
    fun contrast(a: Int, b: Int): Double {
        val la = luminance(a)
        val lb = luminance(b)
        return (max(la, lb) + 0.05) / (min(la, lb) + 0.05)
    }

    fun luminance(color: Int): Double =
        0.2126 * channel(red(color)) + 0.7152 * channel(green(color)) + 0.0722 * channel(blue(color))

    private fun channel(value: Int): Double {
        val c = value / 255.0
        return if (c <= 0.03928) c / 12.92 else ((c + 0.055) / 1.055).pow(2.4)
    }

    private fun alpha(c: Int) = (c ushr 24) and 0xFF
    private fun red(c: Int) = (c shr 16) and 0xFF
    private fun green(c: Int) = (c shr 8) and 0xFF
    private fun blue(c: Int) = c and 0xFF
    private fun rgb(r: Int, g: Int, b: Int) = (0xFF shl 24) or (r shl 16) or (g shl 8) or b
}
