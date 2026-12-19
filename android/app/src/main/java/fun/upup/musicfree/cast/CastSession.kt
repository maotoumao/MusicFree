package `fun`.upup.musicfree.cast

import android.content.Context
import android.net.Network
import androidx.annotation.OptIn
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import `fun`.upup.musicfree.audio.AudioEngine
import `fun`.upup.musicfree.audio.output.AudioOutputSwitch
import `fun`.upup.musicfree.cast.dlna.UpnpDevice
import `fun`.upup.musicfree.cast.dlna.UpnpException
import `fun`.upup.musicfree.cast.dlna.UpnpSoap
import `fun`.upup.musicfree.cast.stream.CastStream
import `fun`.upup.musicfree.cast.stream.NetworkAudioOutputProvider
import `fun`.upup.musicfree.cast.stream.StreamCodec
import `fun`.upup.musicfree.cast.stream.StreamFraming
import `fun`.upup.musicfree.cast.stream.StreamServer
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/**
 * 一次投放连接的全部：换输出、协议探测、SOAP、推流服务、播放意图监听、轮询、延迟补偿、停滞保护、释放。
 * 生命周期由 [CastController] 管：所有回调先核对 [alive]（未释放且仍是当前代次），迟到的一律丢弃。
 * 线程：SOAP 指令在自己的 [io]（串行）；轮询在自己的 [poller]；停滞看门狗与连接超时在共享 timer（只看本地，不被 SOAP 拖住）；
 * ExoPlayer 经 AudioEngine 回主线程；取流回调在 HTTP 连接线程
 */
@OptIn(UnstableApi::class)
internal class CastSession(
    private val context: Context,
    val device: UpnpDevice,
    private val preferredFormat: String,
    val network: Network,
    private val host: Host,
    private val diag: CastDiagnostics,
    private val timer: ScheduledExecutorService,
) {
    interface Host {
        fun isCurrent(session: CastSession): Boolean

        /** 第一次进入 prepared / casting（connect 可以 resolve 了） */
        fun onReady(session: CastSession)

        /** 状态字段可能变了（由 controller 比对后决定发不发） */
        fun onChanged(session: CastSession)

        fun onFailed(session: CastSession, code: String, message: String)

        /** 同一台设备上已经连了更新的会话（旧会话的清理 Stop 不能再发） */
        fun isDeviceTakenOver(session: CastSession): Boolean
    }

    enum class Phase(val key: String) { CONNECTING("connecting"), PREPARED("prepared"), CASTING("casting") }

    private val io = Executors.newSingleThreadExecutor { Thread(it, "MusicFreeCastIo").apply { isDaemon = true } }
    private val poller = Executors.newSingleThreadScheduledExecutor { Thread(it, "MusicFreeCastPoll").apply { isDaemon = true } }
    private val stream = CastStream(CastRules.LEAD_MS, CastRules.INITIAL_LATENCY_MS)
    private val server = StreamServer(diag::log)
    private val provider = NetworkAudioOutputProvider(stream)
    private val released = AtomicBoolean(false)
    private val failed = AtomicBoolean(false)
    private val playerListener = object : Player.Listener {
        override fun onEvents(player: Player, events: Player.Events) {
            if (events.containsAny(Player.EVENT_PLAY_WHEN_READY_CHANGED, Player.EVENT_PLAYBACK_STATE_CHANGED)) {
                onPlayIntent(wantsToPlay(player))
            }
        }
    }

    @Volatile var phase = Phase.CONNECTING
        private set

    /** connect 已结算（进入过 prepared / casting） */
    @Volatile private var ready = false

    /** 输出已切到网络 */
    @Volatile private var switched = false

    /** 已向设备发过指令（之后释放要补 Stop）；prepared 阶段一直为 false */
    @Volatile private var remoteTouched = false

    /** SetAVTransportURI 已被接受，开始轮询 */
    @Volatile private var remoteStarted = false

    /** 这次会话里设备取过流 */
    @Volatile private var everFetched = false

    @Volatile private var playIntent = false
    @Volatile private var streamHost = ""
    @Volatile private var codec: StreamCodec? = null
    @Volatile private var mime = ""
    @Volatile private var token = ""
    @Volatile private var url = ""
    private var sinkProtocolInfo: String? = null

    /** 当前这条流第一次被取时的已发位置（ms），成功判定从这里起算 */
    @Volatile private var tokenStartSentMs = -1L

    /** 当前这条流的首字节在会话时间线上的位置（ms）；实测延迟 = 时钟 − 基准 − RelTime */
    @Volatile private var baseMs = -1L

    /** 同一 URL 被再次 GET 时的候选基准：音箱的 RelTime 归零才换上 */
    @Volatile private var pendingBaseMs = -1L
    @Volatile private var routeGets = 0
    @Volatile private var lastRelMs = -1L
    private var lastPollClockMs = -1L
    private var lastPollWallMs = -1L
    private var transportState = ""
    private val latencySamples = ArrayDeque<Long>()

    @Volatile var remoteVolume = -1
        private set

    /** 上报给 JS 的总延迟（提前量 + 实测设备延迟），-1 = 还没测出；一个会话里只从 -1 变一次 */
    @Volatile var reportedLatencyMs = -1
        private set

    private var stalledSince = 0L
    private var lastSentMs = -1L
    private var soapFailSince = 0L
    @Volatile private var watchTask: ScheduledFuture<*>? = null
    @Volatile private var deadlineTask: ScheduledFuture<*>? = null

    /** 最近一次 setVolume 的时刻（nanoTime，0 = 没设过）：之后一小段时间里轮询读到的音量不回写 */
    @Volatile private var volumeSetAt = 0L

    /** 暂停后恢复时记下的流 token（null = 不在核对）；另三个是恢复那一刻的取流次数、已发位置与断开起点，见 [checkResume] */
    @Volatile private var resumeToken: String? = null
    private var resumeGets = 0
    private var resumeSentMs = 0L
    private var resumeLostAt = 0L

    /** 对 JS 上报的格式：设备接受了 URI 才算定下 */
    val format: String get() = if (remoteStarted) codec?.key.orEmpty() else ""

    private fun alive(): Boolean = !released.get() && host.isCurrent(this)

    /** 在调用线程上启动：本机地址与推流服务先就绪，再到主线程换输出；失败经 [Host.onFailed] 报告 */
    fun start() {
        streamHost = CastNetwork.ipv4(network) ?: return fail(CastCode.LAN_LOST, "no IPv4 on LAN")
        try {
            server.start(0)
        } catch (e: Exception) {
            return fail(CastCode.NOT_READY, "stream server: $e")
        }
        diag.log("session ${device.name}: stream host $streamHost:${server.port}")
        deadlineTask = timer.schedule({ onDeadline() }, CONNECT_TIMEOUT_MS, TimeUnit.MILLISECONDS)
        AudioEngine.withPlayer { p -> attach(p) }
    }

    /** 主线程：读播放意图、挂监听、换输出 */
    private fun attach(p: ExoPlayer?) {
        if (!alive()) return
        if (p == null) return fail(CastCode.NOT_READY, "player not created")
        playIntent = wantsToPlay(p)
        stream.setPaused(!playIntent)
        p.addListener(playerListener)
        AudioEngine.setCastActive(true)
        AudioOutputSwitch.switchTo(p, context, provider) { result -> runIo { onSwitched(result) } }
    }

    private fun onSwitched(result: Result<Unit>) {
        result.exceptionOrNull()?.let { return fail(CastCode.NOT_READY, "switch output: $it") }
        switched = true
        diag.log("output switched to network, playIntent=$playIntent")
        // 切到网络输出那一刻本地进度就可能停住，看门狗从这里起算
        watchTask = timer.scheduleWithFixedDelay({ watch() }, WATCH_MS, WATCH_MS, TimeUnit.MILLISECONDS)
        // 与 release 竞争：释放已经发生就立刻取消，免得周期任务永不停、拽住会话
        if (released.get()) watchTask?.cancel(false)
        if (playIntent) {
            startRemote()
        } else {
            // 本地暂停：只准备，不向设备发任何指令，首次播放时再开始
            phase = Phase.PREPARED
            markReady()
        }
    }

    private fun markReady() {
        if (ready) return host.onChanged(this)
        ready = true
        deadlineTask?.cancel(false)
        host.onReady(this)
    }

    private fun onDeadline() {
        if (!alive() || ready) return
        fail(CastRules.stallCode(switched, remoteStarted, everFetched), "connect timeout")
    }

    /** io 线程：协议探测 → Stop → SetAVTransportURI（设备明确拒绝时换下一种格式）→ Play */
    private fun startRemote() {
        val av = device.avTransport ?: return fail(CastCode.UNSUPPORTED, "no AVTransport")
        val order = CastRules.formatOrder(preferredFormat, protocolInfo())
        // 每条阻塞的 SOAP 返回后都要核对：会话已结束就不再发有副作用的指令（旧会话的指令不能越过取消边界）
        if (!alive()) return
        diag.log("format order: ${order.joinToString { "${it.first.key}(${it.second})" }}")
        // 从这里起才动设备的播放；之前就取消的，释放时不补 Stop，免得停掉设备原本在放的内容
        remoteTouched = true
        runCatching { soap(av, "Stop") }
        var accepted = false
        for ((c, m) in order) {
            if (!alive()) return
            openRoute(c, m)
            try {
                setUri(av)
                accepted = true
                break
            } catch (e: Exception) {
                if (!CastRules.isDeviceRejection(e)) return fail(CastCode.UNREACHABLE, "SetAVTransportURI: $e")
                diag.log("device rejected ${c.key}: $e")
            }
        }
        if (!alive()) return
        if (!accepted) return fail(CastCode.UNSUPPORTED, "all formats rejected")
        if (playIntent) {
            try {
                soap(av, "Play", "Speed" to "1")
            } catch (e: Exception) {
                if (!CastRules.isDeviceRejection(e)) return fail(CastCode.UNREACHABLE, "Play: $e")
                diag.log("Play rejected: $e")
            }
        }
        if (!alive()) return
        remoteStarted = true
        host.onChanged(this)
        try {
            poller.scheduleWithFixedDelay({ poll() }, POLL_MS, POLL_MS, TimeUnit.MILLISECONDS)
        } catch (_: RejectedExecutionException) { // 核对之后才被释放：poller 已关，不再轮询
        }
    }

    /** 设备声明的可接收格式（GetProtocolInfo 的 Sink）；查不到为空串，按都没声明处理 */
    private fun protocolInfo(): String {
        sinkProtocolInfo?.let { return it }
        val sinks = device.connectionManager?.let { cm ->
            runCatching { UpnpSoap.call(cm, UpnpDevice.CONNECTION_MANAGER, "GetProtocolInfo", emptyList())["Sink"] }
                .onFailure { diag.log("GetProtocolInfo failed: $it") }
                .getOrNull()
        }.orEmpty()
        diag.log("GetProtocolInfo sink: ${sinks.take(1500)}")
        sinkProtocolInfo = sinks
        return sinks
    }

    /** 新开一条流（新 token）：选格式、首播、音箱断开后恢复都走这里 */
    private fun openRoute(c: StreamCodec, m: String) {
        val t = UUID.randomUUID().toString().replace("-", "").take(12)
        codec = c
        mime = m
        token = t
        routeGets = 0
        tokenStartSentMs = -1
        lastRelMs = -1
        rebase(-1)
        server.setRoute(StreamServer.Route(t, c, m, StreamFraming.CHUNKED, stream) { onStreamGet(t) })
        url = "http://$streamHost:${server.port}/cast/$t.${c.ext}"
    }

    private fun setUri(av: String) {
        val c = codec ?: return
        val meta = UpnpSoap.didl(url, "http-get:*:$mime:${c.dlnaFeatures}")
        soap(av, "SetAVTransportURI", "CurrentURI" to url, "CurrentURIMetaData" to meta)
    }

    /** 继续播放时设备的取流连接已断（暂停太久被设备关掉）：重开一条流 */
    private fun restartStream(av: String) {
        val c = codec ?: return
        diag.log("resume: device connection gone, restarting stream")
        openRoute(c, mime)
        try {
            setUri(av)
            if (!alive()) return
            soap(av, "Play", "Speed" to "1")
        } catch (e: Exception) {
            fail(if (CastRules.isDeviceRejection(e)) CastCode.STOPPED_BY_DEVICE else CastCode.UNREACHABLE, "restart: $e")
        }
    }

    /** HTTP 连接线程：设备开始取当前这条流 */
    private fun onStreamGet(t: String) {
        if (!alive() || token != t) return
        everFetched = true
        val sent = stream.snapshot().sentMs
        if (routeGets++ == 0) {
            tokenStartSentMs = sent
            rebase(sent)
        } else {
            pendingBaseMs = sent
        }
    }

    private fun rebase(ms: Long) = synchronized(latencySamples) {
        baseMs = ms
        pendingBaseMs = -1
        latencySamples.clear()
    }

    /** 主线程：本地播放意图变化 */
    private fun onPlayIntent(play: Boolean) {
        if (!alive() || playIntent == play) return
        playIntent = play
        stream.setPaused(!play)
        runIo { applyIntent() }
    }

    /** io 线程：把最新的播放意图同步给设备（排在连接指令之后，读的是执行时的最新值） */
    private fun applyIntent() {
        if (!switched) return
        val av = device.avTransport ?: return
        if (!remoteStarted) {
            // prepared 后第一次播放：现在才开始向设备发指令
            if (playIntent && !remoteTouched) startRemote()
            return
        }
        try {
            when {
                !playIntent -> soap(av, "Pause")
                !server.connected -> restartStream(av)
                else -> {
                    armResumeCheck()
                    soap(av, "Play", "Speed" to "1")
                }
            }
        } catch (e: Exception) {
            diag.log("${if (playIntent) "Play" else "Pause"} failed: $e")
        }
    }

    /**
     * timer 线程，只看本地：成功判定 + 停滞保护。
     * 本地想播、设备却没在取流（一直没来、断开、连着不读）时时钟不走，本地进度停住；停太久 Media3 会判卡死，
     * 所以在那之前结束会话（回本机并暂停）
     */
    private fun watch() {
        if (!alive()) return
        val snap = stream.snapshot()
        val sent = snap.sentMs
        if (phase != Phase.CASTING && remoteStarted) {
            // 本地在播：已写出（flush 成功）超过阈值且连接还在才算成功
            if (everFetched && server.connected && CastRules.reachedCasting(snap.flushedMs, tokenStartSentMs)) {
                phase = Phase.CASTING
                diag.log("casting: ${codec?.key} flushed=${snap.flushedMs - tokenStartSentMs}ms since first GET")
                markReady()
            } else if (!playIntent && !ready) {
                // 连接中本地暂停，数据不会再走：取过流且连接还在直接算连上；否则（多数设备不收 Play 不来取流）按 prepared 结算，
                // 之后播放时没有连接，走重开流（SetURI + Play）
                phase = if (everFetched && server.connected) Phase.CASTING else Phase.PREPARED
                diag.log("paused while connecting: ${phase.key}")
                markReady()
            }
        }
        checkResume(sent)
        val moving = server.connected && sent != lastSentMs
        lastSentMs = sent
        if (!playIntent || moving) {
            stalledSince = 0
            return
        }
        val now = System.nanoTime()
        if (stalledSince == 0L) stalledSince = now
        if (now - stalledSince < STALL_MS * 1_000_000) return
        fail(CastRules.stallCode(switched, remoteStarted, everFetched), "stalled ${STALL_MS}ms, gets=$routeGets")
    }

    /** io 线程：暂停后恢复、连接看起来还在时开始核对（见 [resumeToken]） */
    private fun armResumeCheck() {
        resumeGets = routeGets
        resumeSentMs = stream.snapshot().sentMs
        resumeLostAt = 0L
        resumeToken = token
    }

    /**
     * timer 线程：长暂停期间设备可能已关掉取流连接、服务端不知道（不写就发现不了）。
     * 恢复后这条连接断开、设备又没重新来取（过 [RESUME_REGET_GRACE_MS] 宽限）→ 补一次重开流
     */
    private fun checkResume(sentMs: Long) {
        val t = resumeToken ?: return
        when {
            // 又暂停了 / 已换流 / 设备重新来取了：不用管
            !playIntent || token != t || routeGets != resumeGets -> resumeToken = null
            server.connected -> {
                resumeLostAt = 0L
                // 恢复后数据确实在走：原连接是好的
                if (sentMs - resumeSentMs > CastRules.LEAD_MS + 1000) resumeToken = null
            }
            resumeLostAt == 0L -> resumeLostAt = System.nanoTime()
            System.nanoTime() - resumeLostAt >= RESUME_REGET_GRACE_MS * 1_000_000 -> {
                resumeToken = null
                diag.log("resume: connection dropped without re-GET")
                runIo {
                    val av = device.avTransport
                    if (av != null && token == t && playIntent && !server.connected) restartStream(av)
                }
            }
        }
    }

    /** poller 线程：进度、音量、延迟采样、失联判定 */
    private fun poll() {
        if (!alive()) return
        val av = device.avTransport ?: return
        // 只有网络层失败（连不上、超时）才算失联；设备回 UPnP 错误说明它还在
        var reachable = false
        val ts = soapOrNull {
            UpnpSoap.call(av, UpnpDevice.AV_TRANSPORT, "GetTransportInfo", listOf("InstanceID" to "0"))["CurrentTransportState"]
        }?.also { reachable = true }.orEmpty()
        if (ts != transportState) diag.log("transport state: $ts")
        transportState = ts
        val clockMs = stream.snapshot().clockMs
        // 墙钟和会话时钟同一刻取，同速判据才不受 SOAP 往返抖动影响
        val wallMs = System.nanoTime() / 1_000_000
        val rel = soapOrNull {
            UpnpSoap.parseTime(UpnpSoap.call(av, UpnpDevice.AV_TRANSPORT, "GetPositionInfo", listOf("InstanceID" to "0"))["RelTime"])
                .also { reachable = true }
        }
        sampleLatency(rel, clockMs, wallMs)
        device.renderingControl?.let { rc ->
            // 每轮都读：设备实体按键也会改音量
            val issued = System.nanoTime()
            val v = soapOrNull {
                UpnpSoap.call(rc, UpnpDevice.RENDERING_CONTROL, "GetVolume", listOf("InstanceID" to "0", "Channel" to "Master"))["CurrentVolume"]
                    .also { reachable = true }?.toIntOrNull()
            }
            // setVolume 之后一小段时间里读到的多半是旧值（请求在途或设备还没生效），不回写，免得滑条回弹、连按丢步
            val setAt = volumeSetAt
            if (v != null && (setAt == 0L || issued - setAt > VOLUME_HOLD_MS * 1_000_000)) remoteVolume = v.coerceIn(0, 100)
        }
        if (reachable) soapFailSince = 0
        if (soapFailSince != 0L && System.nanoTime() - soapFailSince >= LOST_MS * 1_000_000) {
            return fail(CastCode.UNREACHABLE, "SOAP unreachable for ${LOST_MS}ms")
        }
        host.onChanged(this)
    }

    private fun sampleLatency(rel: Long?, clockMs: Long, wallMs: Long) {
        val prevRel = lastRelMs
        val prevClock = lastPollClockMs
        val prevWall = lastPollWallMs
        // 这一轮没读到位置就记为无效，免得下一轮把更早的跳秒算进来
        lastPollClockMs = if (rel != null) clockMs else -1
        lastPollWallMs = wallMs
        if (rel == null) return
        // 设备对同一 URL 重新 GET 且 RelTime 归零：换成新连接的基准，旧样本作废
        val pending = pendingBaseMs
        if (pending >= 0 && prevRel >= 0 && rel + REL_RESET_MS < prevRel) {
            diag.log("RelTime restarted after re-GET, rebase latency")
            rebase(pending)
        }
        lastRelMs = rel
        // 本地暂停时时钟冻结、设备还在消耗缓冲，这时的样本偏小
        if (!playIntent || reportedLatencyMs >= 0) return
        val sample = CastRules.latencySample(
            rel, prevRel, clockMs, prevClock, wallMs, prevWall, baseMs, transportState == "PLAYING",
        ) ?: return
        val median = synchronized(latencySamples) {
            latencySamples.addLast(sample)
            if (latencySamples.size < CastRules.MIN_LATENCY_SAMPLES) null else CastRules.median(latencySamples)
        } ?: return
        // 样本够了一次性换成实测值：进度可能回跳约 2 秒，接受；之后不再随样本跳动
        val comp = CastRules.compensationMs(median)
        stream.setLatencyMs(comp)
        reportedLatencyMs = (CastRules.LEAD_MS + median.coerceAtLeast(0)).toInt()
        diag.log("latency measured: median=${median}ms compensation=${comp}ms")
    }

    /** 跑一次轮询 SOAP：UPnP 错误只记日志；网络层失败开始计失联时间 */
    private fun <T> soapOrNull(block: () -> T): T? = try {
        block()
    } catch (e: UpnpException) {
        soapFailSince = 0
        null
    } catch (e: Exception) {
        if (soapFailSince == 0L) {
            soapFailSince = System.nanoTime()
            diag.log("poll failed: $e")
        }
        null
    }

    /** io 线程：设远端音量（先记下目标值，连续按音量键时以它为基准） */
    fun setVolume(volume: Int, done: (Throwable?) -> Unit) {
        val rc = device.renderingControl
        if (rc == null || !remoteStarted) return done(CastFailure(CastCode.NOT_READY, "volume not available"))
        val v = volume.coerceIn(0, 100)
        remoteVolume = v
        volumeSetAt = System.nanoTime()
        host.onChanged(this)
        val task = Runnable {
            // 会话已释放：排着的请求直接结算，不发 SOAP、不让 Promise 悬着
            if (!alive()) return@Runnable done(CastFailure(CastCode.NOT_READY, "session ended"))
            done(
                runCatching {
                    UpnpSoap.call(rc, UpnpDevice.RENDERING_CONTROL, "SetVolume", listOf(
                        "InstanceID" to "0", "Channel" to "Master", "DesiredVolume" to v.toString(),
                    ))
                    Unit
                }.exceptionOrNull()?.also { diag.log("SetVolume failed: $it") },
            )
        }
        try {
            io.execute(task)
        } catch (e: RejectedExecutionException) {
            done(CastFailure(CastCode.NOT_READY, "session ended"))
        }
    }

    private fun soap(controlUrl: String, action: String, vararg args: Pair<String, String>) {
        val t0 = System.nanoTime()
        try {
            UpnpSoap.call(controlUrl, UpnpDevice.AV_TRANSPORT, action, listOf("InstanceID" to "0") + args)
            diag.log("SOAP $action ok ${(System.nanoTime() - t0) / 1_000_000}ms")
        } catch (e: Exception) {
            diag.log("SOAP $action failed ${(System.nanoTime() - t0) / 1_000_000}ms: $e")
            throw e
        }
    }

    private fun fail(code: String, message: String) {
        if (released.get() || !failed.compareAndSet(false, true)) return
        diag.log("session ${device.name} failed: $code ($message)")
        host.onFailed(this, code, message)
    }

    private fun runIo(block: () -> Unit) {
        try {
            io.execute {
                // 任务体整体兜底：异常逃出线程池线程会让进程崩溃
                try {
                    if (alive()) block()
                } catch (e: Exception) {
                    diag.log("io task failed: $e")
                }
            }
        } catch (_: RejectedExecutionException) {
        }
    }

    /**
     * 释放（任意线程，幂等，不阻塞）：摘监听、关推流服务。切回本机由 [CastController] 负责（要核对代次）。
     * 向设备发过指令的补一个 Stop：排在本会话在途的 SOAP 之后、在 io 线程尽力发、不等；
     * 同一台设备已连上新会话时不发，免得晚到停掉新投放
     */
    fun release() {
        if (!released.compareAndSet(false, true)) return
        watchTask?.cancel(false)
        deadlineTask?.cancel(false)
        poller.shutdownNow()
        AudioEngine.withPlayer { p -> p?.removeListener(playerListener) }
        server.close()
        val av = device.avTransport
        if (av != null) {
            try {
                io.execute { if (remoteTouched && !host.isDeviceTakenOver(this)) runCatching { soap(av, "Stop") } }
            } catch (_: RejectedExecutionException) {
            }
        }
        // shutdown 而非 shutdownNow：排着的任务照常跑到，见到已释放就跳过或结算（音量请求不悬着）
        io.shutdown()
        diag.log("session ${device.name} released")
    }

    /** 等本会话的 io 收尾（含释放时补的 Stop），最多 [ms]；退出应用前用，不要在主线程调 */
    fun awaitStopSent(ms: Long): Boolean = io.awaitTermination(ms, TimeUnit.MILLISECONDS)

    private companion object {
        /** 停止、出错（IDLE）和队列放完（ENDED）时 playWhenReady 可能仍为 true，这几种都不该推流 */
        fun wantsToPlay(p: Player) =
            p.playWhenReady && p.playbackState != Player.STATE_IDLE && p.playbackState != Player.STATE_ENDED

        /** 连接总上限 */
        const val CONNECT_TIMEOUT_MS = 15_000L

        /** 停滞保护：与 Media3 真机 10 秒卡死检测错开 */
        const val STALL_MS = 6_000L

        /** SOAP 网络层持续失败多久算失联 */
        const val LOST_MS = 5_000L
        const val WATCH_MS = 500L
        const val POLL_MS = 700L
        const val REL_RESET_MS = 1500L

        /** 恢复后原连接断开、等设备自己重新来取的宽限 */
        const val RESUME_REGET_GRACE_MS = 2000L

        /** setVolume 之后忽略轮询音量的时长 */
        const val VOLUME_HOLD_MS = 1500L
    }
}
