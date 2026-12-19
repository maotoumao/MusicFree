package `fun`.upup.musicfree.cast.stream

/** 投放流的固定格式：44.1 kHz / 16 bit / 立体声。切歌换采样率时在写入端重采样，流本身不断 */
internal object StreamFormat {
    const val SAMPLE_RATE = 44100
    const val CHANNELS = 2

    /** 发送粒度（帧）：FLAC 固定块长，其余格式沿用，约 93 ms */
    const val BLOCK_FRAMES = 4096

    fun msToFrames(ms: Int): Long = ms.toLong() * SAMPLE_RATE / 1000
    fun framesToMs(frames: Double): Long = (frames * 1000 / SAMPLE_RATE).toLong()
}

/**
 * 投放会话的时间线（预研原型）：待发队列 + 墙钟驱动的播放时钟 + 发送端限速。
 * - clock：音箱「应该」播到的会话帧；有连接且未暂停时按墙钟前进
 * - sent：已发给音箱的会话帧；发送端只领先 clock 至多 lead，避免音箱预读几十秒导致延迟失控
 * - 写入方（每个 NetworkAudioOutput 一个 writer）的数据被发出时记下「会话帧 ↔ 写入帧」映射，
 *   用 clock - latency 反查写入方播到哪了，作为 ExoPlayer 的播放时钟
 * - 队列里没数据、发送又快追上 clock 时补静音，保证音箱不断流
 * 线程：写入在播放线程、取块在 HTTP 连接线程、暂停与参数在主线程 / 控制线程，全部经 [lock] 串行
 */
internal class CastStream(
    leadMs: Int,
    latencyMs: Int,
    ringMs: Int = 500,
    private val nowNanos: () -> Long = System::nanoTime,
) {
    private class Chunk(val writer: Long, val wStart: Double, val wEnd: Double, val pcm: ShortArray) {
        val frames get() = pcm.size / StreamFormat.CHANNELS
        var offset = 0
    }

    /** 一段已发出的写入方数据：会话帧 [sStart, sEnd) 对应写入帧 [wStart, wEnd) */
    private class Segment(val sStart: Long, var sEnd: Long, val wStart: Double, var wEnd: Double)

    /** 推流增益（0..1）：设备不认 SetVolume 时由会话设，写入方在转换时乘上 */
    @Volatile var gain = 1f

    private val lock = Any()
    private val queue = ArrayDeque<Chunk>()
    private var queuedFrames = 0L
    private val queuedByWriter = HashMap<Long, Int>()
    private val segments = HashMap<Long, ArrayDeque<Segment>>()
    private val capacityFrames = StreamFormat.msToFrames(ringMs)
    private var leadFrames = StreamFormat.msToFrames(leadMs.coerceAtMost(MAX_LEAD_MS))
    private var latencyFrames = StreamFormat.msToFrames(latencyMs).coerceAtMost(maxLatencyFrames())
    private val marginFrames = StreamFormat.msToFrames(UNDERRUN_MARGIN_MS)

    private var clock = 0.0
    private var lastTick = nowNanos()
    private var paused = false
    private var clientActive = false
    private var sent = 0L

    /** 已写出并 flush 到当前连接的位置（会话帧）；[sent] 在写出前就累加，成功判定用这个 */
    private var flushed = 0L
    private var nextWriterId = 1L
    private var silenceFrames = 0L

    /** 最近一个提前量内发出去的块（会话帧起点 → 数据），新连接从时钟处重放，不丢已发给旧连接的那段 */
    private val history = ArrayDeque<Pair<Long, ShortArray>>()
    private val replay = ArrayDeque<Pair<Long, ShortArray>>()

    fun newWriter(): Long = synchronized(lock) { nextWriterId++ }

    /** 写入方释放：丢掉它还没发出的数据和映射（已发出的仍在音箱缓冲里播完） */
    fun releaseWriter(writer: Long) = synchronized(lock) {
        if (queuedByWriter.remove(writer) != null) {
            val it = queue.iterator()
            while (it.hasNext()) {
                val c = it.next()
                if (c.writer == writer) {
                    queuedFrames -= c.frames - c.offset
                    it.remove()
                }
            }
        }
        segments.remove(writer)
        // 换歌 / seek：已发出的历史里有这条时间线的旧内容，不能再重放给之后的新连接
        history.clear()
        replay.clear()
        if (!clientActive) {
            // 没有音箱在收：时钟之后发出去的都没人播，退回到包含时钟的那一块，新内容从这里接上
            val block = StreamFormat.BLOCK_FRAMES
            val back = (kotlin.math.floor(clock / block).toLong() * block).coerceAtMost(sent)
            if (back < sent) {
                sent = back
                flushed = minOf(flushed, back)
                segments.values.forEach { segs -> segs.removeAll { it.sStart >= back }; segs.lastOrNull()?.let { trim(it, back) } }
            }
        }
        Unit
    }

    /** 把一段截到会话帧 [end] 为止，写入帧按比例截 */
    private fun trim(seg: Segment, end: Long) {
        if (seg.sEnd <= end) return
        val frac = (end - seg.sStart).toDouble() / (seg.sEnd - seg.sStart)
        seg.wEnd = seg.wStart + (seg.wEnd - seg.wStart) * frac
        seg.sEnd = end
    }

    fun freeFrames(): Long = synchronized(lock) { (capacityFrames - queuedFrames).coerceAtLeast(0) }

    fun capacityFrames(): Long = capacityFrames

    /** 追加一段已转成会话格式的数据；[wStart, wEnd) 是它覆盖的写入帧区间 */
    fun push(writer: Long, wStart: Double, wEnd: Double, pcm: ShortArray) = synchronized(lock) {
        if (pcm.isEmpty()) return@synchronized
        val c = Chunk(writer, wStart, wEnd, pcm)
        queue.addLast(c)
        queuedFrames += c.frames
        queuedByWriter[writer] = (queuedByWriter[writer] ?: 0) + 1
    }

    /**
     * 写入方当前播到的写入帧。stopped（已收到 EOS）且数据全部播完时直接报 written，
     * 否则重采样残留的零头会让 sink 永远等不到结束
     */
    fun writerPosition(writer: Long, written: Long, stopped: Boolean): Long = synchronized(lock) {
        tick()
        val at = clock - latencyFrames
        val segs = segments[writer]
        val queued = (queuedByWriter[writer] ?: 0) > 0
        if (stopped && !queued && (segs.isNullOrEmpty() || at >= segs.last().sEnd)) return@synchronized written
        if (segs.isNullOrEmpty() || at <= segs.first().sStart) return@synchronized 0L
        // 从后往前找最后一段已开始播的，丢掉它之前的旧段
        var idx = segs.size - 1
        while (idx > 0 && segs[idx].sStart > at) idx--
        repeat(idx) { segs.removeFirst() }
        val s = segs.first()
        val frac = ((at - s.sStart) / (s.sEnd - s.sStart).toDouble()).coerceIn(0.0, 1.0)
        (s.wStart + frac * (s.wEnd - s.wStart)).toLong().coerceIn(0L, written)
    }

    /** 发送端取下一块（BLOCK_FRAMES 帧，交错立体声）；返回 null 表示现在不该发 */
    fun nextBlock(): ShortArray? = synchronized(lock) {
        tick()
        if (paused || !clientActive) return@synchronized null
        val block = StreamFormat.BLOCK_FRAMES
        if (sent + block > clock + leadFrames) return@synchronized null
        replay.removeFirstOrNull()?.let { (start, pcm) ->
            sent = start + block
            return@synchronized pcm
        }
        // 写出被阻塞（音箱停读）落后超过一个提前量：音箱其实没在播，把时钟拉回已发位置，免得之后一直补静音
        if (clock - sent > leadFrames) clock = sent.toDouble()
        val urgent = sent < clock + marginFrames
        if (queuedFrames < block && !urgent) return@synchronized null
        val out = ShortArray(block * StreamFormat.CHANNELS)
        var filled = 0
        while (filled < block && queue.isNotEmpty()) {
            val c = queue.first()
            val n = minOf(block - filled, c.frames - c.offset)
            System.arraycopy(c.pcm, c.offset * 2, out, filled * 2, n * 2)
            val span = c.wEnd - c.wStart
            val wa = c.wStart + span * c.offset / c.frames
            val wb = c.wStart + span * (c.offset + n) / c.frames
            record(c.writer, sent + filled, sent + filled + n, wa, wb)
            c.offset += n
            filled += n
            queuedFrames -= n
            if (c.offset == c.frames) {
                queue.removeFirst()
                val left = (queuedByWriter[c.writer] ?: 1) - 1
                if (left <= 0) queuedByWriter.remove(c.writer) else queuedByWriter[c.writer] = left
            }
        }
        silenceFrames += block - filled
        history.addLast(sent to out)
        while (history.isNotEmpty() && history.first().first + block <= clock) history.removeFirst()
        sent += block
        out
    }

    /**
     * 新连接接入（含同一 URL 被重新 GET）：已发到旧连接、还没到时钟的那段对新连接来说丢了，
     * 从包含当前时钟的那一块起重放，音箱和本地进度保持一致
     */
    fun onClientConnected() = synchronized(lock) {
        tick()
        replay.clear()
        val block = StreamFormat.BLOCK_FRAMES
        history.filterTo(replay) { it.first + block > clock }
        replay.firstOrNull()?.let { sent = it.first }
        flushed = sent
        Unit
    }

    /** 发送端把已取的块都写出并 flush 成功之后调用（在该连接的线程上） */
    fun markFlushed() = synchronized(lock) {
        flushed = sent
    }

    private fun record(writer: Long, sStart: Long, sEnd: Long, wStart: Double, wEnd: Double) {
        val segs = segments.getOrPut(writer) { ArrayDeque() }
        val last = segs.lastOrNull()
        if (last != null && last.sEnd == sStart && kotlin.math.abs(last.wEnd - wStart) < 1e-6) {
            last.sEnd = sEnd
            last.wEnd = wEnd
        } else {
            segs.addLast(Segment(sStart, sEnd, wStart, wEnd))
        }
    }

    /** 用户暂停：时钟冻结、停止发送 */
    val isPaused: Boolean get() = synchronized(lock) { paused }

    fun setPaused(value: Boolean) = synchronized(lock) {
        tick()
        paused = value
    }

    /** 有音箱连接在取流时时钟才走 */
    fun setClientActive(value: Boolean) = synchronized(lock) {
        tick()
        clientActive = value
    }

    fun setLeadMs(ms: Int) = synchronized(lock) {
        leadFrames = StreamFormat.msToFrames(ms.coerceAtMost(MAX_LEAD_MS))
        latencyFrames = latencyFrames.coerceAtMost(maxLatencyFrames())
    }

    fun setLatencyMs(ms: Int) = synchronized(lock) {
        latencyFrames = StreamFormat.msToFrames(ms).coerceAtMost(maxLatencyFrames())
    }

    /** 换歌 / seek 后本地进度会停「提前量 + 补偿」这么久，两者合计不能逼近 Media3 的 10 秒卡死判定 */
    private fun maxLatencyFrames() = (StreamFormat.msToFrames(MAX_STALL_MS) - leadFrames).coerceAtLeast(0)

    fun snapshot(): Snapshot = synchronized(lock) {
        tick()
        Snapshot(
            clockMs = StreamFormat.framesToMs(clock),
            sentMs = StreamFormat.framesToMs(sent.toDouble()),
            flushedMs = StreamFormat.framesToMs(flushed.toDouble()),
            queuedMs = StreamFormat.framesToMs(queuedFrames.toDouble()),
            silenceMs = StreamFormat.framesToMs(silenceFrames.toDouble()),
            latencyMs = StreamFormat.framesToMs(latencyFrames.toDouble()),
            leadMs = StreamFormat.framesToMs(leadFrames.toDouble()),
            paused = paused,
            clientActive = clientActive,
        )
    }

    private fun tick() {
        val now = nowNanos()
        if (clientActive && !paused) clock += (now - lastTick) * StreamFormat.SAMPLE_RATE / 1e9
        lastTick = now
    }

    data class Snapshot(
        val clockMs: Long,
        val sentMs: Long,
        val flushedMs: Long,
        val queuedMs: Long,
        val silenceMs: Long,
        val latencyMs: Long,
        val leadMs: Long,
        val paused: Boolean,
        val clientActive: Boolean,
    )

    private companion object {
        /** 发送端落后 clock 不到这么多时，队列里不够一块也先补静音发出去 */
        const val UNDERRUN_MARGIN_MS = 300

        const val MAX_LEAD_MS = 5000

        /** 提前量 + 延迟补偿的上限：Media3 真机 10 秒进度不动即判卡死，留 2 秒余量 */
        const val MAX_STALL_MS = 8000
    }
}
