package `fun`.upup.musicfree.cast

import `fun`.upup.musicfree.cast.stream.PcmConverter
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs

class PcmConverterTest {
    @Test
    fun passthroughKeepsSamplesAndPositions() {
        val c = PcmConverter(44100, 2)
        val input = ShortArray(200) { it.toShort() }
        val out = c.convert(input, 100)
        assertEquals(0.0, out.wStart, 0.0)
        assertEquals(100.0, out.wEnd, 0.0)
        assertTrue(input.contentEquals(out.pcm))
        val next = c.convert(input, 100)
        assertEquals(100.0, next.wStart, 0.0)
    }

    @Test
    fun monoIsDuplicatedToStereo() {
        val out = PcmConverter(44100, 1).convert(shortArrayOf(5, 7), 2)
        assertTrue(shortArrayOf(5, 5, 7, 7).contentEquals(out.pcm))
    }

    @Test
    fun resamplesContinuouslyAcrossCalls() {
        val c = PcmConverter(48000, 2)
        var produced = 0
        var lastEnd = -1.0
        val frames = 480
        repeat(100) { call ->
            // 线性斜坡：插值结果也应单调、无跳变
            val input = ShortArray(frames * 2) { i -> ((call * frames + i / 2) % 30000).toShort() }
            val out = c.convert(input, frames)
            if (lastEnd >= 0) assertEquals(lastEnd, out.wStart, 1e-6)
            lastEnd = out.wEnd
            produced += out.pcm.size / 2
        }
        // 48000 帧输入 → 约 44100 帧输出
        assertTrue("produced $produced", abs(produced - 44100) <= 2)
        assertTrue(abs(lastEnd - 48000) <= 2)
    }

    @Test
    fun appliesVolume() {
        val c = PcmConverter(44100, 2)
        c.volume = 0.5f
        val out = c.convert(shortArrayOf(1000, -1000), 1)
        assertTrue(shortArrayOf(500, -500).contentEquals(out.pcm))
    }
}
