package `fun`.upup.musicfree.audio.fx

import `fun`.upup.musicfree.audiofx.FxNative
import `fun`.upup.musicfree.audiofx.FxStats
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit

/**
 * 音效引擎的进程级持有者：一个原生 FxEngine 全程复用，播放器重建也不丢当前链，因此从不销毁
 * 建链在单线程后台 executor 上做（解析、分配、读 IR）；拖动参数也走同一个 executor，
 * 只保证这些调用按 JS 发出的顺序到达引擎（引擎内部换链与调参的生效先后由引擎负责）
 * 换链成功后约 [RECLAIM_DELAY_MS] 在同一 executor 上回收换下的旧链（音频线程从不 free，旧链等淡化结束后才可回收）
 * 播放管线一侧经 [newProcessor] 拿处理器，由 Media3 播放线程驱动
 * 原生库缺失（[available] = false）时不挂处理器、播放照常；建链 / 取清单由桥层 reject，调参静默忽略
 */
object AudioFx {
    /** 链 JSON 的长度上限（字符）：正常链远小于此，防异常输入在原生侧做无谓解析 */
    private const val MAX_CHAIN_JSON_CHARS = 256 * 1024

    /** 换链后多久回收旧链：长于引擎 30 ms 交叉淡化，留出余量 */
    private const val RECLAIM_DELAY_MS = 100L

    /** 原生音效库是否可用 */
    val available: Boolean get() = FxNative.available

    private val handle: Long by lazy { FxNative.create() }
    private val controlExecutor: ScheduledExecutorService =
        Executors.newSingleThreadScheduledExecutor { r -> Thread(r, "AudioFx-control") }

    /** 处理器已按支持的格式（16 位 PCM，单 / 双声道）接入管线；由播放线程写 */
    @Volatile internal var pipelineAttached = false

    /** 整链替换；完成后在后台线程回调，error = null 表示成功，否则为失败原因（当前链不变；签名不符为 [FxNative.UNLICENSED]） */
    fun setChain(json: String, cb: (error: String?) -> Unit) {
        if (json.length > MAX_CHAIN_JSON_CHARS) {
            cb("chain json too large")
            return
        }
        controlExecutor.execute {
            val error = try {
                FxNative.setChain(handle, json)
            } catch (t: Throwable) {
                t.message ?: t.javaClass.simpleName
            }
            if (error == null) scheduleReclaim()
            cb(error)
        }
    }

    private fun scheduleReclaim() {
        try {
            controlExecutor.schedule({
                try {
                    FxNative.reclaim(handle)
                } catch (_: Throwable) {
                    // 回收失败只是晚些归还内存，下次换链 / 调参开头还会再回收
                }
            }, RECLAIM_DELAY_MS, TimeUnit.MILLISECONDS)
        } catch (_: Throwable) {
        }
    }

    /** 拖动参数：不重建链；非有限数直接丢弃，未知节点 / 参数由引擎静默忽略 */
    fun setParam(nodeId: String, param: String, value: Double) {
        if (!available || !value.isFinite()) return
        controlExecutor.execute {
            try {
                FxNative.setParam(handle, nodeId, param, value.toFloat())
            } catch (_: Throwable) {
                // 调参失败不影响播放，忽略
            }
        }
    }

    /** 内置音效清单（JSON 对象文本），在控制线程上读，回调在后台线程；签名不符时 error = [FxNative.UNLICENSED] */
    fun getBuiltins(cb: (json: String?, error: String?) -> Unit) {
        controlExecutor.execute {
            try {
                val json = FxNative.getBuiltins(handle)
                when (json) {
                    null -> cb(null, "engine error")
                    FxNative.UNLICENSED -> cb(null, FxNative.UNLICENSED)
                    else -> cb(json, null)
                }
            } catch (t: Throwable) {
                cb(null, t.message ?: t.javaClass.simpleName)
            }
        }
    }

    /** 诊断统计（读后清零）；active 还要求处理器真的在管线里 */
    fun takeStats(): FxStats {
        val s = FxNative.takeStats(handle)
        return s.copy(active = s.active && pipelineAttached)
    }

    /** 给每个新建的 AudioSink 一个处理器实例，它们共用同一个引擎；原生库不可用时返回 null（不挂处理器） */
    internal fun newProcessor(): FxAudioProcessor? = if (available) FxAudioProcessor(handle) else null
}
