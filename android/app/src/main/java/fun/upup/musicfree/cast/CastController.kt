package `fun`.upup.musicfree.cast

import android.content.Context
import android.net.Network
import `fun`.upup.musicfree.audio.AudioEngine
import `fun`.upup.musicfree.audio.MusicFreeForwardingPlayer
import `fun`.upup.musicfree.audio.output.AudioOutputSwitch
import `fun`.upup.musicfree.cast.dlna.SsdpDiscovery
import `fun`.upup.musicfree.cast.dlna.UpnpDevice
import `fun`.upup.musicfree.cast.dlna.UpnpSoap
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

/**
 * DLNA 投放的对外入口：设备表与扫描、当前会话与连接代次、事件发布、结束会话。
 * - 代次：connect / disconnect / switchToLocal / end 在调用线程同步作废旧代次；会话回调都经 [isCurrent] 核对，迟到的丢弃
 * - 断开先本地（暂停 → 回本机输出 → 还原焦点设置，主线程一次做完、核对代次），远端 Stop 由会话在后台尽力发、不等
 * - 阻塞 IO 都在会话自己的线程或扫描线程上，取消 / 断开从不排在它们后面
 */
internal object CastController {
    data class State(
        val phase: String,
        val device: UpnpDevice?,
        val format: String,
        val remoteVolume: Int,
        val latencyMs: Int,
    )

    interface Listener {
        fun onDevices(devices: List<UpnpDevice>, searching: Boolean)
        fun onState(state: State)
        fun onEnded(udn: String, name: String, code: String)
        fun onLanChange(available: Boolean)
    }

    private val IDLE = State("idle", null, "", -1, -1)

    val diag = CastDiagnostics()
    /** 只保护 [lastState] 的比对与发出 */
    private val lock = Any()
    private val holder = CastSessionHolder<CastSession>()
    private val timer = Executors.newSingleThreadScheduledExecutor { Thread(it, "MusicFreeCastTimer").apply { isDaemon = true } }
    private val scanner = Executors.newSingleThreadScheduledExecutor { Thread(it, "MusicFreeCastScan").apply { isDaemon = true } }

    @Volatile private var appContext: Context? = null
    @Volatile private var listener: Listener? = null

    private var lastState = IDLE

    /** 已交给会话播放器的远端音量控制及其会话（只在主线程读写） */
    private var volumeControl: Pair<CastSession, MusicFreeForwardingPlayer.RemoteVolume>? = null

    fun init(context: Context) {
        if (appContext != null) return
        appContext = context.applicationContext
        UpnpSoap.connector = CastNetwork::open
        CastNetwork.listener = CastNetwork.Listener { available, lost -> onNetworkChange(available, lost) }
        CastNetwork.init(context)
    }

    fun setListener(l: Listener) {
        listener = l
    }

    /** 只清自己：新 module 实例先设上、旧实例后 invalidate 时不误清 */
    fun clearListener(l: Listener) {
        if (listener === l) listener = null
    }

    val isLanAvailable: Boolean get() = CastNetwork.available

    // ---------- 连接 ----------

    private val host = object : CastSession.Host {
        override fun isCurrent(session: CastSession): Boolean = holder.isCurrent(session)

        override fun onReady(session: CastSession) {
            val taken = holder.takeAttempt(session)
            if (taken.session == null) return
            diag.log("connect ok: ${session.device.name} ${session.phase.key}")
            emitState()
            taken.attempt?.resolve()
        }

        override fun onChanged(session: CastSession) {
            if (holder.isCurrent(session)) emitState()
        }

        override fun onFailed(session: CastSession, code: String, message: String) {
            val taken = holder.remove(session) ?: return
            val a = taken.attempt
            // 回本机并暂停；还在连接中的 reject，已建立的发 onEnded
            session.release()
            restoreLocal(taken.generation, pause = true)
            emitState()
            if (a != null) {
                a.reject(code, message)
            } else {
                listener?.onEnded(session.device.udn, session.device.name, code)
            }
        }

        override fun isDeviceTakenOver(session: CastSession): Boolean =
            holder.current()?.let { it !== session && it.device.udn == session.device.udn } == true
    }

    /**
     * 连接 [udn]：已在投放另一台时在这一次调用里切换并延续播放意图，新设备失败则回本机并暂停。
     * [onResolve] / [onReject] 只会调一个、且只调一次
     */
    fun connect(udn: String, preferredFormat: String, onResolve: () -> Unit, onReject: (String, String) -> Unit) {
        val a = ConnectAttempt(onResolve, onReject)
        val ctx = appContext
        val network = CastNetwork.network()
        val device = synchronized(devices) { devices[udn]?.device }
        // 这几种在动当前会话之前就拒绝：投着 A 时点了一台已消失的 B，A 不受影响
        when {
            ctx == null -> a.reject(CastCode.NOT_READY, "not initialized")
            network == null -> a.reject(CastCode.LAN_LOST, "no LAN")
            device == null -> a.reject(CastCode.UNREACHABLE, "unknown device")
        }
        if (ctx == null || network == null || device == null) return
        diag.log("connect ${device.name} preferred=${preferredFormat.ifEmpty { "-" }}")
        val session = CastSession(ctx, device, preferredFormat, network, host, diag, timer)
        val old = holder.replace(session, a)
        old.attempt?.reject(CastCode.CANCELLED)
        // A 切 B：旧会话不切回本机、不暂停，新会话直接接管输出
        old.session?.release()
        emitState()
        session.start()
    }

    /** 断开 / 取消：回本机并暂停（幂等） */
    fun disconnect() {
        stop(pause = true, reason = "disconnect")
    }

    /** 切回本机，延续播放意图 */
    fun switchToLocal() {
        stop(pause = false, reason = "switch to local")
    }

    /** 结束会话（清空队列 / 退出）：静默回本机，不发 onEnded；须可在主线程调用、不阻塞 */
    fun end() {
        stop(pause = false, reason = "end")
    }

    /** 退出应用前结束投放：给设备的 Stop 至多 [timeoutMs] 发出去。会阻塞，不要在主线程调 */
    fun endBeforeExit(timeoutMs: Long) {
        // 先暂停：等 Stop 的这一秒里切回本机输出时，不能让手机外放
        val s = stop(pause = true, reason = "exit") ?: return
        if (!s.awaitStopSent(timeoutMs)) diag.log("exit: Stop not sent within ${timeoutMs}ms")
    }

    /** 返回被结束的会话（没有为 null） */
    private fun stop(pause: Boolean, reason: String): CastSession? {
        val taken = holder.clear()
        taken.attempt?.reject(CastCode.CANCELLED)
        val s = taken.session ?: return null
        diag.log("$reason: ${s.device.name}")
        s.release()
        restoreLocal(taken.generation, pause)
        emitState()
        return s
    }

    /**
     * 回本机：（[pause] 时）暂停 + 切回本机输出 + 还原焦点设置，在主线程一次做完。
     * 执行时代次已不是 [generation]（这期间连了新设备）就整个跳过，免得盖掉新会话的输出
     */
    private fun restoreLocal(generation: Long, pause: Boolean) = AudioEngine.withPlayer { p ->
        if (holder.generation != generation) return@withPlayer diag.log("restore local skipped: superseded")
        if (pause) AudioEngine.pauseFromNative()
        val ctx = appContext
        if (p != null && ctx != null) {
            AudioOutputSwitch.switchTo(p, ctx, null) { r -> r.exceptionOrNull()?.let { diag.log("restore local failed: $it") } }
        }
        AudioEngine.setCastActive(false)
    }

    fun setRemoteVolume(volume: Int, done: (Throwable?) -> Unit) {
        val s = holder.current() ?: return done(CastFailure(CastCode.NOT_READY, "not casting"))
        s.setVolume(volume, done)
    }

    fun state(): State = synchronized(lock) { lastState }

    private fun snapshot(s: CastSession?): State =
        if (s == null) IDLE else State(s.phase.key, s.device, s.format, s.remoteVolume, s.reportedLatencyMs)

    /** 只在字段有变化时发；比对与发出在同一把锁里，多线程下不会乱序 */
    private fun emitState() {
        val (state, session) = synchronized(lock) {
            val current = holder.current()
            val s = snapshot(current)
            if (s == lastState) return
            lastState = s
            listener?.onState(s)
            s to current
        }
        syncVolumeKeys(state, session)
    }

    /** 远端音量已知时，把系统音量键交给远端（会话播放器声明远程播放）；结束时还给本机 */
    private fun syncVolumeKeys(state: State, session: CastSession?) {
        val owner = session?.takeIf { state.remoteVolume >= 0 }
        AudioEngine.withPlayer {
            val player = AudioEngine.mediaSession?.player as? MusicFreeForwardingPlayer ?: return@withPlayer
            // 主线程上执行时会话可能已经换了：以执行时的当前会话为准
            val live = owner?.takeIf { holder.isCurrent(it) }
            val control = live?.let { s ->
                volumeControl?.takeIf { it.first === s }?.second ?: object : MusicFreeForwardingPlayer.RemoteVolume {
                    override val volume: Int get() = s.remoteVolume.coerceAtLeast(0)
                    override fun setVolume(volume: Int) = s.setVolume(volume) { }
                }
            }
            volumeControl = if (live != null && control != null) live to control else null
            player.setRemoteVolume(control)
        }
    }

    // ---------- 局域网 ----------

    private fun onNetworkChange(available: Boolean, lost: Network?) {
        diag.log("LAN ${if (available) "available" else "unavailable"}${lost?.let { ", lost $it" } ?: ""}")
        listener?.onLanChange(available)
        // 会话所在的网络断了（含换到另一个 Wi‑Fi）：结束会话，回本机并暂停
        val s = holder.current()
        if (s != null && (!available || (lost != null && s.network == lost))) host.onFailed(s, CastCode.LAN_LOST, "network lost")
        onDiscoveryNetworkChange(available)
    }

    // ---------- 发现 ----------

    private class Entry(val device: UpnpDevice, var missed: Int = 0)

    private val devices = LinkedHashMap<String, Entry>()

    /** 设备描述缓存：LOCATION → udn（null = 不是渲染器）；读描述失败的不缓存，下轮重试 */
    private val described = HashMap<String, String?>()
    private var scanTask: ScheduledFuture<*>? = null

    /** 每次（重新）开始扫描加一：被取消的旧任务正在跑的那一轮结束时不再改 searching */
    private var scanSeq = 0
    private var wantDiscovery = false

    @Volatile private var searching = false

    /** 开始持续搜索；已在搜时 = 立即重开一轮（当第一轮，设备表保留）；局域网不可用时不搜 */
    fun startDiscovery() = synchronized(devices) {
        wantDiscovery = true
        scheduleScan()
    }

    fun stopDiscovery() = synchronized(devices) {
        wantDiscovery = false
        scanTask?.cancel(false)
        scanTask = null
        searching = false
    }

    private fun scheduleScan() {
        scanTask?.cancel(false)
        scanTask = null
        if (!CastNetwork.available) {
            searching = false
            emitDevices()
            return
        }
        searching = true
        emitDevices()
        val seq = ++scanSeq
        var first = true
        scanTask = scanner.scheduleAtFixedRate({
            runCatching { scanRound() }.onFailure { diag.log("scan failed: $it") }
            if (first) {
                first = false
                val end = synchronized(devices) { (seq == scanSeq && searching).also { if (it) searching = false } }
                if (end) emitDevices()
            }
        }, 0, SCAN_INTERVAL_MS, TimeUnit.MILLISECONDS)
    }

    private fun onDiscoveryNetworkChange(available: Boolean) = synchronized(devices) {
        if (!available) {
            scanTask?.cancel(false)
            scanTask = null
            searching = false
            devices.clear()
            described.clear()
            emitDevices()
        } else if (wantDiscovery && scanTask == null) {
            scheduleScan()
        }
    }

    /** 一轮：先在搜索窗口里收齐地址，再逐个读没见过的描述；连续 [MAX_MISSED] 轮没应答的移除（正在投放的除外） */
    private fun scanRound() {
        val ctx = appContext ?: return
        val network = CastNetwork.network() ?: return
        val locations = LinkedHashSet<String>()
        SsdpDiscovery.search(ctx, SSDP_WINDOW_MS, network, CastNetwork.interfaceName(network)) { locations.add(it) }
        val seen = HashSet<String>()
        for (location in locations) {
            val known = synchronized(devices) { described[location] to described.containsKey(location) }
            if (known.second) {
                known.first?.let(seen::add)
                continue
            }
            // 读 / 解析失败不缓存，下轮重试（电视首次描述慢一次不能永远搜不到）；解析成功但不是渲染器的才记 null
            val dev = loadDevice(location) ?: continue
            val udn = dev.udn.takeIf { dev.avTransport != null }
            synchronized(devices) { described[location] = udn }
            if (udn == null) continue
            diag.log("found ${dev.name} (${dev.manufacturer} ${dev.model}) at $location rc=${dev.renderingControl != null}")
            seen.add(dev.udn)
            synchronized(devices) { devices[dev.udn] = Entry(dev) }
            emitDevices()
        }
        val castingUdn = holder.current()?.device?.udn
        val removed = synchronized(devices) {
            val gone = devices.values.filter { e ->
                if (e.device.udn in seen || e.device.udn == castingUdn) e.missed = 0 else e.missed++
                e.missed >= MAX_MISSED
            }
            gone.forEach { e ->
                devices.remove(e.device.udn)
                described.values.removeAll { it == e.device.udn }
            }
            gone.isNotEmpty()
        }
        if (removed) emitDevices()
    }

    /** 读并解析设备描述；读取或解析失败为 null（不是渲染器的也照常返回，由调用方判断） */
    private fun loadDevice(location: String): UpnpDevice? {
        val body = try {
            UpnpSoap.get(location, DESC_TIMEOUT_MS)
        } catch (e: Exception) {
            diag.log("desc $location failed: $e")
            return null
        }
        val dev = runCatching { UpnpDevice.parse(location, body.text()) }.getOrNull()
        if (dev == null) {
            diag.log("desc $location unparsable: ${body.summary()}")
            return null
        }
        return dev
    }

    private fun emitDevices() {
        val list = synchronized(devices) { devices.values.map { it.device } }
        listener?.onDevices(list, searching)
    }

    fun devicesSnapshot(): Pair<List<UpnpDevice>, Boolean> = synchronized(devices) { devices.values.map { it.device } to searching }

    // ---------- 诊断 ----------

    fun diagnostics(): String {
        val header = buildString {
            appendLine("lan: ${CastNetwork.available} generation=${holder.generation}")
            appendLine("state: ${state().let { "${it.phase} ${it.device?.name ?: "-"} format=${it.format} vol=${it.remoteVolume} latency=${it.latencyMs}" }}")
            appendLine("devices:")
            synchronized(devices) {
                devices.values.forEach { e ->
                    val d = e.device
                    appendLine("  ${d.name} | ${d.manufacturer} ${d.model} | ${d.udn} | ${d.location} | rc=${d.renderingControl != null} cm=${d.connectionManager != null}")
                }
            }
        }
        return diag.export(header)
    }

    private const val SCAN_INTERVAL_MS = 10_000L
    private const val SSDP_WINDOW_MS = 3500
    private const val DESC_TIMEOUT_MS = 2000
    private const val MAX_MISSED = 3
}
