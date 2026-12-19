package `fun`.upup.musicfree.cast

import `fun`.upup.musicfree.cast.dlna.UpnpException
import `fun`.upup.musicfree.cast.stream.StreamCodec
import kotlin.math.abs

/** 投放失败 / 结束的原因码，与 src/native/specs/NativeCast.ts 一致（wire 字段，不改） */
internal object CastCode {
    const val NO_FETCH = "NO_FETCH"
    const val STOPPED_BY_DEVICE = "STOPPED_BY_DEVICE"
    const val UNREACHABLE = "UNREACHABLE"
    const val UNSUPPORTED = "UNSUPPORTED"
    const val LAN_LOST = "LAN_LOST"
    const val NOT_READY = "NOT_READY"
    const val CANCELLED = "CANCELLED"
}

/** 带原因码的失败，会话内部抛、在会话边界转成回调 */
internal class CastFailure(val code: String, message: String) : Exception(message)

/** 会话里可单测的判定规则（纯函数） */
internal object CastRules {
    /** 推流提前量：固定 2 秒（真机预研定值） */
    const val LEAD_MS = 2000

    /** 播放位置补偿的初值，样本够了再一次性换成实测中位数 */
    const val INITIAL_LATENCY_MS = 300

    /** 换成实测补偿需要的样本数 */
    const val MIN_LATENCY_SAMPLES = 10

    /** 补偿 + 提前量的上限：Media3 真机 10 秒进度不动即判卡死 */
    const val MAX_TOTAL_DELAY_MS = 8000

    /** 设备取流后，当前这条流已发出超过「提前量 + 1 秒」才算真的在播 */
    fun reachedCasting(sentMs: Long, startSentMs: Long, leadMs: Int = LEAD_MS): Boolean =
        startSentMs >= 0 && sentMs - startSentMs > leadMs + 1000

    /**
     * 设备明确拒绝了这条指令：回了带 UPnP 错误码的 SOAP fault（如 714 不支持的 MIME）。
     * 没有 fault 的 HTTP 错误（404 / 403 / 503、裸 500、响应过大）和网络层失败都不算，按控制请求失败处理、不换格式重试
     */
    fun isDeviceRejection(e: Throwable): Boolean = e is UpnpException && e.upnpCode != null

    /**
     * 会话在连接 / 播放中卡住时归因：输出没切过去 = 播放器没就绪；指令没发完 = 设备不响应；
     * 指令发完从没来取流 = NO_FETCH；取过流又不取了 = 设备自己停了
     */
    fun stallCode(switched: Boolean, remoteStarted: Boolean, everFetched: Boolean): String = when {
        !switched -> CastCode.NOT_READY
        everFetched -> CastCode.STOPPED_BY_DEVICE
        !remoteStarted -> CastCode.UNREACHABLE
        else -> CastCode.NO_FETCH
    }

    /**
     * 格式尝试顺序：上次在这台设备上稳定可用的格式优先；其余按设备声明的 FLAC → WAV → L16；
     * 设备什么都没声明（没有 ConnectionManager 或查询失败）时按 WAV → FLAC → L16 逐个试。
     * MIME 用设备自己写的那个变体（L16 例外：要带采样率参数）
     */
    fun formatOrder(preferred: String, sinkProtocolInfo: String): List<Pair<StreamCodec, String>> {
        val mimes = sinkProtocolInfo.split(',').mapNotNull { it.trim().split(':').getOrNull(2)?.trim() }
        fun advertised(codec: StreamCodec): String? = mimes.firstOrNull { m ->
            val lower = m.lowercase()
            when (codec) {
                StreamCodec.FLAC -> lower == "audio/flac" || lower == "audio/x-flac"
                StreamCodec.WAV -> lower == "audio/wav" || lower == "audio/x-wav" || lower == "audio/wave"
                StreamCodec.L16 -> lower.startsWith("audio/l16")
            }
        }?.let { if (codec == StreamCodec.L16) StreamCodec.L16.defaultMime else it }
        val declared = listOf(StreamCodec.FLAC, StreamCodec.WAV, StreamCodec.L16).mapNotNull { c -> advertised(c)?.let { c to it } }
        val rest = declared.ifEmpty { listOf(StreamCodec.WAV, StreamCodec.FLAC, StreamCodec.L16).map { it to it.defaultMime } }
        val first = StreamCodec.of(preferred)?.let { c -> c to (advertised(c) ?: c.defaultMime) }
        return listOfNotNull(first) + rest.filter { it.first != first?.first }
    }

    /**
     * 一轮轮询的延迟样本（音箱比会话时钟落后多少 ms），没有可信样本时为 null。
     * 带小数的 RelTime 直接用本轮时钟；整秒 RelTime（多数渲染器）只在跳秒那一轮、且两轮间会话时钟与墙钟同速时采样，
     * 跳秒时刻落在两轮之间、不早于本轮前 1 秒，取区间中点——每轮都用本轮时钟会因截断系统性偏高约半秒
     */
    fun latencySample(
        relMs: Long?,
        prevRelMs: Long,
        clockMs: Long,
        prevClockMs: Long,
        wallMs: Long,
        prevWallMs: Long,
        baseMs: Long,
        playing: Boolean,
    ): Long? {
        if (relMs == null || relMs <= 0 || baseMs < 0) return null
        val advancing = prevRelMs >= 0 && relMs > prevRelMs
        val steady = prevClockMs >= 0 && prevWallMs >= 0 &&
            abs((clockMs - prevClockMs) - (wallMs - prevWallMs)) < STEADY_TOLERANCE_MS
        return when {
            relMs % 1000 != 0L -> if (playing || advancing) clockMs - baseMs - relMs else null
            advancing && steady -> (maxOf(prevClockMs, clockMs - 1000) + clockMs) / 2 - baseMs - relMs
            else -> null
        }
    }

    /** 中位数；空表为 null */
    fun median(samples: Collection<Long>): Long? = samples.sorted().let { if (it.isEmpty()) null else it[it.size / 2] }

    /** 播放位置补偿：限制在「补偿 + 提前量 ≤ 8 秒」以内，且不为负 */
    fun compensationMs(median: Long, leadMs: Int = LEAD_MS): Int =
        median.coerceIn(0L, (MAX_TOTAL_DELAY_MS - leadMs).toLong()).toInt()

    private const val STEADY_TOLERANCE_MS = 50L
}
