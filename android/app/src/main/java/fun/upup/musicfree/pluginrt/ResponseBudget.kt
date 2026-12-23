package `fun`.upup.musicfree.pluginrt

import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

/**
 * 在途响应的内存额度：基础额度人人先拿一份，读满后再拿一份大的
 * 大额度一次给足，持有者之后不再申请，所以不会出现「各占一部分、互相等」的死锁
 */
internal class ResponseBudget(private var small: Int = 64, private var large: Int = 6) {
    companion object {
        /** 一份基础额度能装的字节 */
        const val SMALL_BYTES = 1L shl 20
        /** 单个响应的上限，也是一份大额度 */
        const val LARGE_BYTES = 32L shl 20
    }

    private val lock = ReentrantLock()
    private val changed = lock.newCondition()

    /** 一个请求占用的额度；close 可重复调用，之后（包括正在等的）acquire 都返回 false */
    inner class Lease {
        private var holdsSmall = false
        private var holdsLarge = false
        private var closed = false

        fun acquireSmall(): Boolean = lock.withLock {
            while (!closed && small == 0) changed.await()
            if (closed) return false
            small--
            holdsSmall = true
            true
        }

        fun acquireLarge(): Boolean = lock.withLock {
            while (!closed && large == 0) changed.await()
            if (closed) return false
            large--
            holdsLarge = true
            true
        }

        fun close() = lock.withLock {
            if (closed) return
            closed = true
            if (holdsSmall) small++
            if (holdsLarge) large++
            changed.signalAll()
        }
    }
}
