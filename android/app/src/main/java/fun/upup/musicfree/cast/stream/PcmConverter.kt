package `fun`.upup.musicfree.cast.stream

import kotlin.math.floor

/**
 * 把任意采样率 / 声道的 16 bit PCM 转成投放流格式（44.1 kHz 立体声），预研用线性插值重采样。
 * 多于两声道只取前两路；音量是数字增益。输出带上它覆盖的输入帧区间，供 [CastStream] 反查播放位置
 */
internal class PcmConverter(private val inRate: Int, private val inChannels: Int) {
    class Output(val wStart: Double, val wEnd: Double, val pcm: ShortArray)

    private val step = inRate.toDouble() / StreamFormat.SAMPLE_RATE
    private val passthrough = inRate == StreamFormat.SAMPLE_RATE

    /** 下一个输出样本在「[上一帧] + 本块」里的位置；上一帧下标为 0 */
    private var t = 1.0
    private var prevL = 0
    private var prevR = 0
    private var hasPrev = false

    /** 本块第一帧之前已消费的输入帧数 */
    private var consumed = 0L

    @Volatile
    var volume = 1f

    /** [frames] 个输入帧（交错 inChannels 声道），返回本次产出 */
    fun convert(input: ShortArray, frames: Int): Output {
        val gain = volume
        val startPos = consumed
        if (passthrough && inChannels == 2) {
            // 最常见的 44.1k 立体声：直接逐样本过增益，不拆左右声道
            val out = ShortArray(frames * 2)
            for (i in out.indices) out[i] = scale(input[i].toInt(), gain)
            consumed += frames
            return Output(startPos.toDouble(), (startPos + frames).toDouble(), out)
        }
        val left = IntArray(frames)
        val right = IntArray(frames)
        for (i in 0 until frames) {
            val base = i * inChannels
            left[i] = input[base].toInt()
            right[i] = if (inChannels >= 2) input[base + 1].toInt() else left[i]
        }
        if (passthrough) {
            val out = ShortArray(frames * 2)
            for (i in 0 until frames) {
                out[i * 2] = scale(left[i], gain)
                out[i * 2 + 1] = scale(right[i], gain)
            }
            consumed += frames
            return Output(startPos.toDouble(), (startPos + frames).toDouble(), out)
        }
        if (!hasPrev && frames > 0) {
            prevL = left[0]
            prevR = right[0]
            hasPrev = true
        }
        val len = frames + 1
        val cap = ((len - 1 - t) / step).toInt().coerceAtLeast(0) + 2
        val out = ShortArray(cap * 2)
        var n = 0
        val first = t
        while (t <= len - 1) {
            val idx = floor(t).toInt()
            val frac = t - idx
            val l0 = if (idx == 0) prevL else left[idx - 1]
            val r0 = if (idx == 0) prevR else right[idx - 1]
            val l1 = if (frac == 0.0) l0 else left[idx]
            val r1 = if (frac == 0.0) r0 else right[idx]
            out[n * 2] = scale((l0 + (l1 - l0) * frac).toInt(), gain)
            out[n * 2 + 1] = scale((r0 + (r1 - r0) * frac).toInt(), gain)
            n++
            t += step
        }
        val last = t
        // 位置换算：「[上一帧] + 本块」的下标 k 对应全局输入帧 startPos - 1 + k
        val wStart = startPos - 1 + first
        val wEnd = startPos - 1 + last
        if (frames > 0) {
            prevL = left[frames - 1]
            prevR = right[frames - 1]
        }
        t -= frames
        consumed += frames
        return Output(wStart, wEnd, out.copyOf(n * 2))
    }

    private fun scale(sample: Int, gain: Float): Short {
        val v = if (gain == 1f) sample else (sample * gain).toInt()
        return v.coerceIn(Short.MIN_VALUE.toInt(), Short.MAX_VALUE.toInt()).toShort()
    }
}
