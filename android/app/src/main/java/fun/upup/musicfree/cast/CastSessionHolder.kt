package `fun`.upup.musicfree.cast

import java.util.concurrent.atomic.AtomicBoolean

/**
 * 当前会话 + 连接代次：connect 换上新会话、disconnect / 失败清掉，都在调用线程上同步作废旧代次。
 * 会话的一切回调先问 [isCurrent]（按实例身份），旧代次的迟到回调因此不生效；未结算的 connect 只交出去一次
 */
internal class CastSessionHolder<S : Any> {
    /** 被换下 / 清掉的会话与它未结算的 connect，由调用方去释放、去 reject；[generation] 是换下 / 清掉之后的代次 */
    class Taken<S>(val session: S?, val attempt: ConnectAttempt?, val generation: Long = 0)

    private var current: S? = null
    private var attempt: ConnectAttempt? = null

    /** 每次换上 / 清掉加一（本来就空时 clear 不加）：回本机等延后执行的操作据此判断是否已被新会话取代 */
    @get:Synchronized
    var generation = 0L
        private set

    @Synchronized fun current(): S? = current

    @Synchronized fun isCurrent(session: S): Boolean = current === session

    @Synchronized fun replace(session: S, connect: ConnectAttempt): Taken<S> {
        generation++
        val taken = Taken(current, attempt, generation)
        current = session
        attempt = connect
        return taken
    }

    @Synchronized fun clear(): Taken<S> {
        // 空的时候不加代次：重复 disconnect / end 不能把上一次还没执行的回本机作废
        if (current == null) return Taken(null, null, generation)
        generation++
        val taken = Taken(current, attempt, generation)
        current = null
        attempt = null
        return taken
    }

    /** [session] 仍是当前时取走它的 connect（第二次取为 null）；不是当前返回 null 的 Taken.session */
    @Synchronized fun takeAttempt(session: S): Taken<S> {
        if (current !== session) return Taken(null, null)
        return Taken(session, attempt).also { attempt = null }
    }

    /** [session] 仍是当前时把它清掉并交回；否则（已被换下 / 清掉）返回 null */
    @Synchronized fun remove(session: S): Taken<S>? = if (current === session) clear() else null
}

/** connect 的结果只结算一次：成功、失败、取消谁先到算谁 */
internal class ConnectAttempt(
    private val onResolve: () -> Unit,
    private val onReject: (code: String, message: String) -> Unit,
) {
    private val settled = AtomicBoolean(false)

    val isSettled: Boolean get() = settled.get()

    fun resolve(): Boolean = settled.compareAndSet(false, true).also { if (it) onResolve() }

    fun reject(code: String, message: String = code): Boolean =
        settled.compareAndSet(false, true).also { if (it) onReject(code, message) }
}
