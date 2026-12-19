package `fun`.upup.musicfree.cast

import kotlin.math.abs

/**
 * 一个投放会话的远端音量：先走设备的 RenderingControl；设完读回仍是设之前的值
 * （设备不认 SetVolume，如输出音量锁死的电视盒子）就改调推流增益，之后不再读设备音量。
 * 线程：[set] / [sent] 在调用方与 io 线程、[onRead] 在轮询线程，状态转换经同一把锁串行；
 * [value] / [usingStreamGain] 另有 volatile 读，增益由回调写进推流（播放线程读）
 */
internal class CastVolume(
    private val applyGain: (Float) -> Unit,
    private val log: (String) -> Unit,
    private val nowNanos: () -> Long = System::nanoTime,
) {
    /** 对外的音量 0..100，-1 = 还没读到 */
    @Volatile var value = -1
        private set

    /** 已改调推流增益：不再读写设备音量 */
    @Volatile var usingStreamGain = false
        private set

    private val lock = Any()

    /** 还没结算的 SetVolume 个数：在途时读到的不采信 */
    private var inFlight = 0

    /** 最近一次 SetVolume 结算的时刻（nanoTime，0 = 没设过）：设备应答后可能还要一会儿才生效 */
    private var settledAt = 0L

    /** 最近一次采信的设备读数：判断设备认不认 SetVolume 的基准 */
    private var lastRead = -1

    /** 设过音量、还没用保持期之后的第一个读数核对过 */
    private var pendingCheck = false

    /** 轮询读到设备音量；[issuedNs] 是发出 GetVolume 的时刻 */
    fun onRead(read: Int, issuedNs: Long): Unit = synchronized(lock) {
        if (usingStreamGain) return@synchronized
        val v = read.coerceIn(0, 100)
        val at = settledAt
        // 请求在途或设备还没生效：不回写，免得滑条回弹、连按丢步；已读到目标值说明设备认，免核对
        if (inFlight > 0 || (at != 0L && issuedNs - at <= HOLD_MS * 1_000_000)) {
            if (v == value) pendingCheck = false
            return@synchronized
        }
        if (pendingCheck) {
            pendingCheck = false
            val target = value
            if (ignoresSet(lastRead, target, v)) {
                usingStreamGain = true
                applyGain(gainOf(target))
                log("device ignores SetVolume (still $v, wanted $target), using stream gain")
                return@synchronized
            }
        }
        lastRead = v
        value = v
    }

    /** 记下目标值；返回要向设备发的 SetVolume 值（发完无论成败都要调 [sent]），null = 已改推流增益、不用发 */
    fun set(volume: Int): Int? = synchronized(lock) {
        val v = volume.coerceIn(0, 100)
        value = v
        if (usingStreamGain) {
            applyGain(gainOf(v))
            return@synchronized null
        }
        inFlight++
        pendingCheck = true
        v
    }

    /**
     * 一次 SetVolume 结算（成功、失败或没发出去）：保持期从这里起算。
     * [checkable] = false（网络失败、没发出去）时取消这次核对：读回原值说明不了设备认不认
     */
    fun sent(checkable: Boolean = true) = synchronized(lock) {
        inFlight = (inFlight - 1).coerceAtLeast(0)
        settledAt = nowNanos()
        if (!checkable) pendingCheck = false
    }

    companion object {
        /** SetVolume 结算之后忽略轮询音量的时长 */
        const val HOLD_MS = 1500L

        /** 目标和原值至少差这么多才判断：设备音量多为 15 / 30 档，差得少时读回原值可能只是档位取整 */
        const val MIN_JUMP = 10

        /** 读回的仍是设之前的值、且目标和它差得够远 → 设备不认 SetVolume */
        fun ignoresSet(before: Int, target: Int, read: Int): Boolean =
            before >= 0 && read == before && abs(target - before) >= MIN_JUMP

        /** 推流增益：0..100 走平方曲线，听感比线性均匀 */
        fun gainOf(volume: Int): Float = (volume.coerceIn(0, 100) / 100f).let { it * it }
    }
}
