package `fun`.upup.musicfree.audiofx

import java.nio.ByteBuffer

/** 一次 [FxNative.takeStats] 的结果：自上次读取以来的统计（读后清零） */
data class FxStats(
    /** 引擎已按某个格式 configure 且当前链非空 */
    val active: Boolean,
    /** 0 = 尚未 configure */
    val sampleRate: Int,
    val channels: Int,
    val framesProcessed: Long,
    val inputPeak: Double,
    val outputPeak: Double,
    val inputRms: Double,
    val outputRms: Double,
)

/**
 * 预编译引擎 libaudiofx.so（C++ FxEngine + JNI，源码在私有引擎仓库）的薄绑定，零 RN / Media3 依赖
 * handle 由 [create] 返回、[destroy] 释放；释放后不得再用
 * 线程约定同 FxEngine：setChain 在控制线程（可分配、读 IR）；configure / process / flush 在音频线程；
 * setParam / reclaim 在非音频线程；takeStats 任意线程
 * 字符串一律以 UTF-8 字节传入，避开 JNI modified UTF-8 对 4 字节字符的误编码
 * 原生库缺失或加载失败时 [available] 为 false：本对象照常可访问，其余方法都不碰 native（返回空值 / 失败值）
 * 安装包签名不是官方证书时引擎永久直通：[setChain] / [getBuiltins] 返回 [UNLICENSED]，takeStats.active 恒 false
 */
object FxNative {
    /** 签名校验未通过时 [setChain] / [getBuiltins] 返回的固定串（与 JNI 层一致；清单 JSON 总以 { 开头，不会撞上） */
    const val UNLICENSED = "E_FX_UNLICENSED"

    /** 原生库是否加载成功；false 时音效不可用，播放不受影响 */
    val available: Boolean = try {
        System.loadLibrary("audiofx")
        true
    } catch (_: Throwable) {
        false
    }

    /** takeStats 返回数组的下标（与 fx_jni.cpp 一致） */
    private const val STAT_COUNT = 8

    /** 0 = 没有引擎（库不可用或创建失败） */
    fun create(): Long = if (available) nativeCreate() else 0L

    fun destroy(handle: Long) {
        if (available) nativeDestroy(handle)
    }

    /** 整链替换；成功返回 null，失败返回错误信息（当前链保持不变）；签名校验未通过返回 [UNLICENSED] */
    fun setChain(handle: Long, json: String): String? =
        if (available) nativeSetChain(handle, json.toByteArray(Charsets.UTF_8)) else "audiofx unavailable"

    fun setParam(handle: Long, nodeId: String, param: String, value: Float) {
        if (available) {
            nativeSetParam(handle, nodeId.toByteArray(Charsets.UTF_8), param.toByteArray(Charsets.UTF_8), value)
        }
    }

    fun configure(handle: Long, sampleRate: Int, channels: Int) {
        if (available) nativeConfigure(handle, sampleRate, channels)
    }

    /**
     * 处理 frames 帧 channels 声道的交错 int16（本机字节序）：input 从 inputOffset 字节处读，结果写到 output 的第 0 字节起
     * 两个 buffer 都必须是 direct 的；引擎未按该声道数 configure 时原样直通
     * 返回是否已写全 output；false（参数 / 容量不对、引擎异常）时 output 内容未定义，调用方须自行直通原 PCM
     */
    fun process(handle: Long, input: ByteBuffer, inputOffset: Int, output: ByteBuffer, frames: Int, channels: Int): Boolean =
        available && nativeProcess(handle, input, inputOffset, output, frames, channels)

    fun flush(handle: Long) {
        if (available) nativeFlush(handle)
    }

    /** 释放换链淡化结束后退役的旧链（会 free）；只在非音频线程调用 */
    fun reclaim(handle: Long) {
        if (available) nativeReclaim(handle)
    }

    /** 引擎内置音效清单：JSON 对象文本 {"chainVersion":N,"builtins":[...]}（静态内容）；引擎出错时为 null；签名不符时为 [UNLICENSED] */
    fun getBuiltins(handle: Long): String? = if (available) nativeGetBuiltins(handle) else null

    fun takeStats(handle: Long): FxStats {
        val s = if (available) nativeTakeStats(handle) else DoubleArray(0)
        if (s.size < STAT_COUNT) return FxStats(false, 0, 0, 0, 0.0, 0.0, 0.0, 0.0)
        return FxStats(
            active = s[0] != 0.0,
            sampleRate = s[1].toInt(),
            channels = s[2].toInt(),
            framesProcessed = s[3].toLong(),
            inputPeak = s[4],
            outputPeak = s[5],
            inputRms = s[6],
            outputRms = s[7],
        )
    }

    @JvmStatic private external fun nativeCreate(): Long

    @JvmStatic private external fun nativeDestroy(handle: Long)

    @JvmStatic private external fun nativeSetChain(handle: Long, json: ByteArray): String?

    @JvmStatic private external fun nativeSetParam(handle: Long, nodeId: ByteArray, param: ByteArray, value: Float)

    @JvmStatic private external fun nativeConfigure(handle: Long, sampleRate: Int, channels: Int)

    @JvmStatic private external fun nativeProcess(
        handle: Long,
        input: ByteBuffer,
        inputOffset: Int,
        output: ByteBuffer,
        frames: Int,
        channels: Int,
    ): Boolean

    @JvmStatic private external fun nativeFlush(handle: Long)

    @JvmStatic private external fun nativeReclaim(handle: Long)

    @JvmStatic private external fun nativeTakeStats(handle: Long): DoubleArray

    @JvmStatic private external fun nativeGetBuiltins(handle: Long): String?
}
