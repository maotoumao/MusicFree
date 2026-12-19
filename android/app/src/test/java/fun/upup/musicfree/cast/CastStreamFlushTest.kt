package `fun`.upup.musicfree.cast

import `fun`.upup.musicfree.cast.stream.CastStream
import `fun`.upup.musicfree.cast.stream.StreamFormat
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** 成功判定用的「已写出位置」：取块时不算，发送端 flush 成功后才前进；新连接从重放起点算起 */
class CastStreamFlushTest {
    private var now = 0L
    private val block = StreamFormat.BLOCK_FRAMES

    @Test
    fun flushedOnlyAdvancesAfterMarkFlushed() {
        val s = CastStream(2000, 0, ringMs = 500) { now }
        val w = s.newWriter()
        s.onClientConnected()
        s.setClientActive(true)
        var pushed = 0L
        repeat(10) {
            if (s.freeFrames() >= block) {
                s.push(w, pushed.toDouble(), (pushed + block).toDouble(), ShortArray(block * 2))
                pushed += block
            }
            s.nextBlock()
        }
        val taken = s.snapshot()
        assertTrue(taken.sentMs > 0)
        assertEquals(0L, taken.flushedMs)
        s.markFlushed()
        assertEquals(taken.sentMs, s.snapshot().flushedMs)
        // 新连接：从重放起点重新算
        s.onClientConnected()
        val after = s.snapshot()
        assertEquals(after.sentMs, after.flushedMs)
    }
}
