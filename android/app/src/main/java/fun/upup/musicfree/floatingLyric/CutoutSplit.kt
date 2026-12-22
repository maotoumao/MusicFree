package `fun`.upup.musicfree.floatingLyric

import android.graphics.Canvas
import android.graphics.Paint
import android.text.style.ReplacementSpan
import kotlin.math.abs
import kotlin.math.max

/** 挖孔在窗口内占的横向范围（像素） */
data class CutoutRange(val left: Float, val right: Float) {
    val width: Float get() = right - left
}

/**
 * 单行文字绕开挖孔的结果
 * @property breakIndex 在第几个断点处断开（[splitAroundCutout] 入参 breakWidths 的下标）
 * @property textLeft 文字左缘在窗口内的位置
 * @property textRight 文字右缘上限，超出部分由调用方省略
 */
internal data class CutoutSplit(val breakIndex: Int, val textLeft: Float, val textRight: Float)

/**
 * 文字撞上挖孔时，选一个断点把它分到两侧：左半贴着孔的左缘，右半从孔的右缘接上
 * 断在首 / 尾即整句放到孔的右 / 左侧；两侧都放得下的断点里取最接近用户所选横向位置的，
 * 都放不下就尽量填满左侧、右侧末尾省略；右侧连省略号都放不下时只用左侧
 *
 * @param breakWidths 各可断位置之前的文字宽度，递增，首项为 0、末项为整句宽度
 * @param plainLeft 不考虑挖孔时文字的左缘
 * @param minLeft 文字左缘下限
 * @param maxRight 文字右缘上限
 * @param ellipsisWidth 省略号宽度
 * @return null = 没撞上，照常摆放
 */
internal fun splitAroundCutout(
    breakWidths: FloatArray,
    cutout: CutoutRange,
    plainLeft: Float,
    minLeft: Float,
    maxRight: Float,
    ellipsisWidth: Float,
    positionX: Float,
): CutoutSplit? {
    val textWidth = breakWidths.last()
    if (plainLeft + textWidth <= cutout.left || plainLeft >= cutout.right) {
        return null
    }
    val ideal = minLeft + positionX * max(0f, maxRight - minLeft - textWidth - cutout.width)
    fun leftAt(i: Int): Float =
        if (breakWidths[i] == 0f) cutout.right else cutout.left - breakWidths[i]

    fun fitsLeft(i: Int) = leftAt(i) >= minLeft
    fun fitsRight(i: Int): Boolean {
        val rest = textWidth - breakWidths[i]
        return rest == 0f || cutout.right + rest <= maxRight
    }

    val index = breakWidths.indices.filter { fitsLeft(it) && fitsRight(it) }
        .minByOrNull { abs(leftAt(it) - ideal) }
    if (index == null && cutout.right + ellipsisWidth > maxRight) {
        return CutoutSplit(breakWidths.lastIndex, minLeft, cutout.left)
    }
    val chosen = index ?: breakWidths.indices.last { fitsLeft(it) || it == 0 }
    return CutoutSplit(chosen, leftAt(chosen), maxRight)
}

/** 占住挖孔宽度的空白：替换掉插在断点处的那个空格 */
internal class CutoutGapSpan(private val widthPx: Int) : ReplacementSpan() {
    override fun getSize(
        paint: Paint,
        text: CharSequence?,
        start: Int,
        end: Int,
        fm: Paint.FontMetricsInt?,
    ): Int {
        // 不带上字体度量的话，这一段会按 0 高算
        fm?.let(paint::getFontMetricsInt)
        return widthPx
    }

    override fun draw(
        canvas: Canvas,
        text: CharSequence?,
        start: Int,
        end: Int,
        x: Float,
        top: Int,
        y: Int,
        bottom: Int,
        paint: Paint,
    ) = Unit
}
