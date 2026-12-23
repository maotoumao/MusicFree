package `fun`.upup.musicfree.floatingLyric

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** 窗口宽 100、文字可用范围 0～100、挖孔占 45～55；中文每字宽 10，可在任意字间断开 */
class CutoutSplitTest {
    private val cutout = CutoutRange(45f, 55f)

    private fun chars(n: Int) = FloatArray(n + 1) { it * 10f }

    private fun split(widths: FloatArray, positionX: Float = 0.5f, hole: CutoutRange = cutout) =
        splitAroundCutout(
            widths, hole,
            plainLeft = positionX * (100f - widths.last()).coerceAtLeast(0f),
            minLeft = 0f, maxRight = 100f, ellipsisWidth = 10f, positionX = positionX,
        )

    @Test
    fun `居中的歌词从孔两侧对半断开`() {
        // 左 3 字占 15～45，右 3 字占 55～85
        assertEquals(CutoutSplit(3, 15f, 100f), split(chars(6)))
    }

    @Test
    fun `没碰到挖孔就不处理`() {
        assertNull(split(chars(4), positionX = 0f))
        assertNull(split(chars(4), positionX = 1f))
    }

    @Test
    fun `靠左的长句先填满左侧再从孔右边接上`() {
        assertEquals(CutoutSplit(4, 5f, 100f), split(chars(7), positionX = 0f))
    }

    @Test
    fun `两侧都放不下时填满左侧，右侧留给省略号`() {
        assertEquals(CutoutSplit(4, 5f, 100f), split(chars(20)))
    }

    @Test
    fun `断不开的词整个挪到一侧`() {
        // 单词宽 30：断点只有首尾，靠左偏好时整词贴在孔左边
        assertEquals(CutoutSplit(1, 15f, 100f), split(floatArrayOf(0f, 30f), positionX = 0.4f))
        assertEquals(CutoutSplit(0, 55f, 100f), split(floatArrayOf(0f, 30f), positionX = 0.6f))
    }

    @Test
    fun `首个词左侧放不下时整句从孔右边开始`() {
        assertEquals(CutoutSplit(0, 55f, 100f), split(floatArrayOf(0f, 60f, 90f)))
    }

    @Test
    fun `挖孔在左上角时文字让到右边`() {
        assertEquals(
            CutoutSplit(0, 15f, 100f),
            split(chars(4), positionX = 0f, hole = CutoutRange(-5f, 15f)),
        )
    }

    @Test
    fun `挖孔在右上角、右边放不下省略号时只用左侧`() {
        // 孔占 80～95，右边只剩 5：20 字从头排到孔左边为止，在那里省略
        assertEquals(
            CutoutSplit(20, 0f, 80f),
            split(chars(20), hole = CutoutRange(80f, 95f)),
        )
    }
}
