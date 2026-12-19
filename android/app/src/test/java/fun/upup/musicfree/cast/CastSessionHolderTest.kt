package `fun`.upup.musicfree.cast

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class CastSessionHolderTest {
    private val results = ArrayList<String>()

    private fun attempt(name: String) = ConnectAttempt({ results.add("$name:ok") }, { code, _ -> results.add("$name:$code") })

    @Test
    fun replacingInvalidatesOldSessionAndHandsBackItsAttempt() {
        val holder = CastSessionHolder<String>()
        val a = "A"
        val b = "B"
        holder.replace(a, attempt("a"))
        val taken = holder.replace(b, attempt("b"))
        assertSame(a, taken.session)
        taken.attempt!!.reject(CastCode.CANCELLED)
        assertFalse(holder.isCurrent(a))
        assertTrue(holder.isCurrent(b))
        assertEquals(2L, holder.generation)
        // A 迟到的就绪 / 失败回调都不生效
        assertNull(holder.takeAttempt(a).session)
        assertNull(holder.remove(a))
        assertEquals(listOf("a:CANCELLED"), results)
    }

    @Test
    fun lateCallbacksAfterDisconnectAreIgnored() {
        val holder = CastSessionHolder<String>()
        val s = "S"
        holder.replace(s, attempt("s"))
        val taken = holder.clear()
        taken.attempt!!.reject(CastCode.CANCELLED)
        // 连接线程在取消之后才报告成功 / 失败
        assertNull(holder.takeAttempt(s).session)
        assertNull(holder.remove(s))
        assertNull(holder.current())
        assertEquals(listOf("s:CANCELLED"), results)
    }

    @Test
    fun attemptIsHandedOutOnlyOnce() {
        val holder = CastSessionHolder<String>()
        val s = "S"
        holder.replace(s, attempt("s"))
        val first = holder.takeAttempt(s)
        assertSame(s, first.session)
        first.attempt!!.resolve()
        val second = holder.takeAttempt(s)
        assertSame(s, second.session)
        assertNull(second.attempt)
        // 已建立的会话失败：拿不到 connect，调用方改发 onEnded
        val removed = holder.remove(s)!!
        assertSame(s, removed.session)
        assertNull(removed.attempt)
        assertEquals(listOf("s:ok"), results)
    }

    @Test
    fun connectAttemptSettlesOnce() {
        val a = attempt("x")
        assertTrue(a.reject(CastCode.NO_FETCH))
        assertFalse(a.resolve())
        assertFalse(a.reject(CastCode.CANCELLED))
        assertTrue(a.isSettled)
        assertEquals(listOf("x:NO_FETCH"), results)
    }

    @Test
    fun repeatedClearKeepsGenerationSoPendingRestoreStaysValid() {
        val holder = CastSessionHolder<String>()
        holder.replace("A", attempt("a"))
        val first = holder.clear()
        assertEquals(holder.generation, first.generation)
        // 再次 disconnect / end：没有会话可清，代次不变，第一次的回本机仍然有效
        val again = holder.clear()
        assertNull(again.session)
        assertEquals(first.generation, holder.generation)
        // 连了新设备：代次变了，旧的回本机作废
        holder.replace("B", attempt("b"))
        assertTrue(holder.generation != first.generation)
    }
}
