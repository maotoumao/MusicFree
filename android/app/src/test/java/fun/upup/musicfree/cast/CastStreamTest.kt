package `fun`.upup.musicfree.cast

import `fun`.upup.musicfree.cast.stream.CastStream
import `fun`.upup.musicfree.cast.stream.StreamFormat
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CastStreamTest {
    private var now = 0L
    private val block = StreamFormat.BLOCK_FRAMES

    private fun stream(lead: Int = 2000, latency: Int = 0) = CastStream(lead, latency, ringMs = 500) { now }

    private fun advanceMs(ms: Long) {
        now += ms * 1_000_000
    }

    private fun pcm(frames: Int, value: Short = 1000) = ShortArray(frames * 2) { value }

    private fun drain(s: CastStream): Int {
        var n = 0
        while (s.nextBlock() != null) n++
        return n
    }

    @Test
    fun noDataFlowsWithoutClientOrWhilePaused() {
        val s = stream()
        val w = s.newWriter()
        s.push(w, 0.0, block.toDouble(), pcm(block))
        assertNull(s.nextBlock())
        s.setClientActive(true)
        s.setPaused(true)
        assertNull(s.nextBlock())
        advanceMs(5000)
        assertEquals(0L, s.snapshot().clockMs)
    }

    @Test
    fun senderStaysWithinLeadOfClock() {
        val s = stream(lead = 2000)
        val w = s.newWriter()
        s.setClientActive(true)
        var pushed = 0L
        // 写入方一直写满，模拟解码比实时快
        repeat(200) {
            while (s.freeFrames() > block) {
                s.push(w, pushed.toDouble(), (pushed + block).toDouble(), pcm(block))
                pushed += block
            }
            drain(s)
            val snap = s.snapshot()
            assertTrue("sent ${snap.sentMs} clock ${snap.clockMs}", snap.sentMs <= snap.clockMs + 2000 + 100)
            advanceMs(50)
        }
        val snap = s.snapshot()
        assertEquals(10_000L, snap.clockMs)
        assertEquals(0L, snap.silenceMs)
    }

    @Test
    fun fillsSilenceOnlyWhenAboutToUnderrun() {
        val s = stream(lead = 2000)
        s.newWriter()
        s.setClientActive(true)
        // 队列空、刚开始：sent(0) < clock + 300ms，补一块静音
        assertNotNull(s.nextBlock())
        // 已领先约 93ms 仍 < 300ms margin，继续补，直到越过 margin
        val n = drain(s)
        assertTrue(n in 1..3)
        assertTrue(s.snapshot().silenceMs in 300..500)
    }

    @Test
    fun writerPositionFollowsClockMinusLatency() {
        val s = stream(lead = 2000, latency = 500)
        val w = s.newWriter()
        s.setClientActive(true)
        s.push(w, 0.0, 10_000.0, pcm(10_000))
        drain(s)
        assertEquals(0L, s.writerPosition(w, 10_000, stopped = false))
        advanceMs(600) // clock 600ms → 音箱应在 100ms ≈ 4410 帧
        val pos = s.writerPosition(w, 10_000, stopped = false)
        assertTrue("pos $pos", pos in 4300..4500)
    }

    @Test
    fun stoppedWriterReportsWrittenOnlyAfterItsAudioPlayed() {
        val s = stream(lead = 2000, latency = 0)
        val w = s.newWriter()
        s.setClientActive(true)
        s.push(w, 0.0, 1000.0, pcm(1000))
        drain(s) // 第一块：1000 帧数据 + 静音补齐
        assertTrue(s.writerPosition(w, 1000, stopped = true) < 1000)
        advanceMs(30) // 1323 帧 > 1000
        assertEquals(1000L, s.writerPosition(w, 1000, stopped = true))
    }

    @Test
    fun releaseDropsUnsentDataOfThatWriterOnly() {
        val s = stream()
        val a = s.newWriter()
        val b = s.newWriter()
        s.push(a, 0.0, block.toDouble(), pcm(block, 1))
        s.push(b, 0.0, block.toDouble(), pcm(block, 2))
        s.releaseWriter(a)
        s.setClientActive(true)
        val first = s.nextBlock()!!
        assertEquals(2.toShort(), first[0])
    }

    @Test
    fun pauseFreezesClock() {
        val s = stream()
        s.setClientActive(true)
        advanceMs(1000)
        s.setPaused(true)
        advanceMs(5000)
        s.setPaused(false)
        advanceMs(500)
        assertEquals(1500L, s.snapshot().clockMs)
    }
}
