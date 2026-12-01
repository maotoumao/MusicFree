package `fun`.upup.musicfree.appWidget

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CoverTintTest {

    private fun rgb(r: Int, g: Int, b: Int) = (0xFF shl 24) or (r shl 16) or (g shl 8) or b

    @Test
    fun `对比度与 WCAG 参考值一致`() {
        assertEquals(21.0, CoverTint.contrast(rgb(255, 255, 255), rgb(0, 0, 0)), 0.01)
        assertEquals(1.0, CoverTint.contrast(rgb(120, 30, 200), rgb(120, 30, 200)), 1e-9)
        // #666666 on white ≈ 5.74
        assertEquals(5.74, CoverTint.contrast(rgb(0x66, 0x66, 0x66), rgb(255, 255, 255)), 0.01)
    }

    @Test
    fun `任意底色压暗后白字与浅灰字都达标`() {
        val samples = listOf(
            rgb(255, 255, 255),
            rgb(250, 240, 120),
            rgb(232, 89, 12),
            rgb(120, 200, 255),
            rgb(30, 30, 30),
            rgb(0, 0, 0),
            rgb(0, 255, 0),
        )
        for (c in samples) {
            val bg = CoverTint.backgroundFor(c)
            assertTrue(CoverTint.contrast(CoverTint.PRIMARY_TEXT, bg) >= CoverTint.MIN_PRIMARY_CONTRAST)
            assertTrue(CoverTint.contrast(CoverTint.SECONDARY_TEXT, bg) >= CoverTint.MIN_SECONDARY_CONTRAST)
        }
    }

    @Test
    fun `已经够暗的颜色原样保留`() {
        val dark = rgb(10, 20, 40)
        assertEquals(dark, CoverTint.backgroundFor(dark))
    }

    @Test
    fun `橙红封面压暗后与强调色撞色时需要描边，近黑底不需要`() {
        val orange = CoverTint.backgroundFor(rgb(232, 89, 12))
        assertTrue(CoverTint.contrast(CoverTint.PRIMARY_TEXT, orange) >= CoverTint.MIN_PRIMARY_CONTRAST)
        assertTrue(CoverTint.contrast(CoverTint.SECONDARY_TEXT, orange) >= CoverTint.MIN_SECONDARY_CONTRAST)
        assertTrue(CoverTint.contrast(CoverTint.ACCENT, orange) < CoverTint.MIN_ACCENT_CONTRAST)
        assertTrue(CoverTint.accentNeedsOutline(orange))
        // 近黑底上强调色本身就醒目，不加描边
        val nearBlack = rgb(12, 12, 16)
        assertTrue(CoverTint.contrast(CoverTint.ACCENT, nearBlack) >= CoverTint.MIN_ACCENT_CONTRAST)
        assertFalse(CoverTint.accentNeedsOutline(nearBlack))
    }

    @Test
    fun `压暗保色相：通道比例不变`() {
        val bg = CoverTint.backgroundFor(rgb(200, 100, 50))
        val r = (bg shr 16) and 0xFF
        val g = (bg shr 8) and 0xFF
        assertTrue(r > g)
        assertEquals(2.0, r.toDouble() / g, 0.15)
    }

    @Test
    fun `代表色偏向鲜艳像素而非大片灰白`() {
        val pixels = IntArray(100) { if (it < 80) rgb(240, 240, 240) else rgb(220, 30, 30) }
        val c = CoverTint.dominantColor(pixels)!!
        val r = (c shr 16) and 0xFF
        val g = (c shr 8) and 0xFF
        assertTrue("红应明显多于绿：r=$r g=$g", r - g > 60)
    }

    @Test
    fun `全透明像素不计入，全透明返回 null`() {
        assertNull(CoverTint.dominantColor(IntArray(16) { 0x00FF0000 }))
        val mixed = IntArray(10) { if (it == 0) rgb(0, 0, 255) else 0x00FF0000 }
        assertEquals(rgb(0, 0, 255), CoverTint.dominantColor(mixed))
    }

    @Test
    fun `可读底色与强调色的对比下限低于描边门槛，确保撞色检测能触发`() {
        var minContrast = Double.MAX_VALUE
        for (r in 0..255 step 15) for (g in 0..255 step 15) for (b in 0..255 step 15) {
            val bg = CoverTint.backgroundFor(rgb(r, g, b))
            minContrast = minOf(minContrast, CoverTint.contrast(CoverTint.ACCENT, bg))
        }
        assertTrue(minContrast > 1.0)
        assertTrue(minContrast < CoverTint.MIN_ACCENT_CONTRAST)
    }
}
