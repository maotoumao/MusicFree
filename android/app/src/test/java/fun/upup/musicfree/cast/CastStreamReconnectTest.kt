package `fun`.upup.musicfree.cast

import `fun`.upup.musicfree.cast.stream.CastStream
import `fun`.upup.musicfree.cast.stream.StreamFormat
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/** 新连接重放、音箱停读后的时钟回拉、提前量上限 */
class CastStreamReconnectTest {
    private var now = 0L
    private val block = StreamFormat.BLOCK_FRAMES

    private fun stream(lead: Int = 2000) = CastStream(lead, 0, ringMs = 500) { now }

    private fun advanceMs(ms: Long) {
        now += ms * 1_000_000
    }

    /** 每块填上自己的序号，方便认出重放的是哪一块 */
    private fun fill(s: CastStream, w: Long, from: Long, count: Int): Long {
        var pushed = from
        repeat(count) {
            val idx = (pushed / block).toShort()
            s.push(w, pushed.toDouble(), (pushed + block).toDouble(), ShortArray(block * 2) { idx })
            pushed += block
        }
        return pushed
    }

    @Test
    fun reconnectReplaysFromClockInsteadOfSkippingWhatTheOldConnectionGot() {
        val s = stream(lead = 2000)
        val w = s.newWriter()
        s.onClientConnected()
        s.setClientActive(true)
        // 探测连接拿走一个提前量的数据就断了，时钟几乎没走
        val got = ArrayList<ShortArray>()
        var pushed = 0L
        while (true) {
            if (s.freeFrames() >= block) pushed = fill(s, w, pushed, 1)
            got += s.nextBlock() ?: break
        }
        assertTrue(got.size >= 20)
        s.setClientActive(false)
        // 正式连接：应该从第 0 块重放，而不是从已发位置接着发
        s.onClientConnected()
        s.setClientActive(true)
        val first = s.nextBlock()!!
        assertSame(got[0], first)
        assertEquals(0L, s.snapshot().clockMs)
    }

    @Test
    fun replayOnlyCoversBlocksNotYetDueOnTheClock() {
        val s = stream(lead = 2000)
        val w = s.newWriter()
        s.onClientConnected()
        s.setClientActive(true)
        val got = ArrayList<ShortArray>()
        var pushed = 0L
        repeat(40) {
            if (s.freeFrames() >= block) pushed = fill(s, w, pushed, 1)
            s.nextBlock()?.let { got += it }
            advanceMs(25)
        }
        val clockFrames = StreamFormat.msToFrames(s.snapshot().clockMs.toInt())
        s.setClientActive(false)
        s.onClientConnected()
        s.setClientActive(true)
        val replayed = s.nextBlock()!!
        val idx = replayed[0].toLong()
        // 重放的第一块正好包含当前时钟
        assertTrue(idx * block <= clockFrames && (idx + 1) * block > clockFrames)
    }

    @Test
    fun blockedWriterPullsClockBackToWhatWasSent() {
        val s = stream(lead = 2000)
        val w = s.newWriter()
        s.onClientConnected()
        s.setClientActive(true)
        fill(s, w, 0, 4)
        repeat(4) { s.nextBlock() }
        // 音箱停读 10 秒：发送线程卡在写上，时钟照走
        advanceMs(10_000)
        val before = s.snapshot()
        assertTrue(before.clockMs - before.sentMs > 2000)
        s.nextBlock()
        val after = s.snapshot()
        assertTrue("clock ${after.clockMs} sent ${after.sentMs}", after.clockMs <= after.sentMs)
    }

    @Test
    fun leadIsCappedSoLocalProgressNeverStallsLongEnoughToLookStuck() {
        val s = stream(lead = 20_000)
        assertEquals(5000L, s.snapshot().leadMs)
        s.setLeadMs(9000)
        assertEquals(5000L, s.snapshot().leadMs)
        // 提前量 + 补偿合计不超过 8 秒
        s.setLatencyMs(6000)
        assertEquals(3000L, s.snapshot().latencyMs)
    }

    @Test
    fun releasedWriterIsNotReplayedToALaterConnection() {
        val s = stream(lead = 2000)
        val a = s.newWriter()
        s.onClientConnected()
        s.setClientActive(true)
        var pushed = 0L
        while (true) {
            if (s.freeFrames() >= block) pushed = fill(s, a, pushed, 1)
            s.nextBlock() ?: break
        }
        // 音箱断开期间切歌：旧歌已发未播的部分作废，发送位置退回时钟处
        s.setClientActive(false)
        s.releaseWriter(a)
        assertEquals(0L, s.snapshot().sentMs)
        val b = s.newWriter()
        s.push(b, 0.0, block.toDouble(), ShortArray(block * 2) { 777 })
        s.onClientConnected()
        s.setClientActive(true)
        assertEquals(777.toShort(), s.nextBlock()!![0])
    }
}
