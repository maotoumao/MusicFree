package `fun`.upup.musicfree.audio.fx

import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.AudioProcessor.AudioFormat
import androidx.media3.common.audio.BaseAudioProcessor
import androidx.media3.common.util.UnstableApi
import `fun`.upup.musicfree.audiofx.FxNative
import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * 把 PCM 交给 C++ 音效引擎的 Media3 处理器，位于自定义处理链首位（之后才是跳过静音与倍速）
 * - 16 位 PCM 单 / 双声道：始终 active，开关音效只是整链替换（关态链是单个 −3 dB 增益，空链由引擎内部直通），
 *   不依赖管线重新 configure
 * - 其他格式（多声道等）：返回 NOT_SET，管线跳过本处理器即直通
 * int16 ↔ float 与 TPDF 抖动在 C++ 里做，这里只搬 direct ByteBuffer
 * 所有回调都在 Media3 播放线程上
 */
@OptIn(UnstableApi::class)
internal class FxAudioProcessor(private val handle: Long) : BaseAudioProcessor() {

    /** 输入不是 direct buffer 时的复用拷贝区 */
    private var directInput: ByteBuffer = EMPTY_DIRECT

    /** 引擎当前按哪个格式 configure 过；0 = 未 configure（换格式才重建链，seek 只 flush） */
    private var engineSampleRate = 0
    private var engineChannels = 0

    override fun onConfigure(inputAudioFormat: AudioFormat): AudioFormat {
        val supported = inputAudioFormat.encoding == C.ENCODING_PCM_16BIT &&
            inputAudioFormat.channelCount in 1..2
        return if (supported) inputAudioFormat else AudioFormat.NOT_SET
    }

    /**
     * BaseAudioProcessor 的新格式在 flush 时才生效（configure 只记 pending，旧格式的数据可能还在排空），
     * 所以引擎的 configure 放在这里按生效格式做；格式没变只清状态与尾音
     * 未激活（格式不支持）时管线照样会 flush 本处理器：此时 inputAudioFormat 是实际格式、outputAudioFormat 为 NOT_SET，
     * 以后者判断，不去 configure 引擎、也不算接入
     */
    override fun onFlush(streamMetadata: AudioProcessor.StreamMetadata) {
        if (outputAudioFormat == AudioFormat.NOT_SET) {
            AudioFx.pipelineAttached = false
            return
        }
        val format = inputAudioFormat
        if (format.sampleRate != engineSampleRate || format.channelCount != engineChannels) {
            FxNative.configure(handle, format.sampleRate, format.channelCount)
            engineSampleRate = format.sampleRate
            engineChannels = format.channelCount
        } else {
            FxNative.flush(handle)
        }
        AudioFx.pipelineAttached = true
    }

    override fun queueInput(inputBuffer: ByteBuffer) {
        val size = inputBuffer.remaining()
        if (size == 0) return
        val frameBytes = inputAudioFormat.bytesPerFrame
        val frames = size / frameBytes
        val source: ByteBuffer
        val sourceOffset: Int
        if (inputBuffer.isDirect) {
            source = inputBuffer
            sourceOffset = inputBuffer.position()
        } else {
            if (directInput.capacity() < size) {
                directInput = ByteBuffer.allocateDirect(size).order(ByteOrder.nativeOrder())
            }
            directInput.clear()
            directInput.put(inputBuffer.duplicate())
            source = directInput
            sourceOffset = 0
        }
        val bytes = frames * frameBytes
        val output = replaceOutputBuffer(size)
        if (FxNative.process(handle, source, sourceOffset, output, frames, inputAudioFormat.channelCount)) {
            output.limit(bytes)
        } else {
            // 引擎没写全输出（参数异常 / 引擎出错）：原样直通，绝不发布未写的缓冲
            val raw = source.duplicate()
            raw.limit(sourceOffset + bytes)
            raw.position(sourceOffset)
            output.put(raw)
            output.flip()
        }
        // 整帧之外的残余字节（正常不会出现）直接丢弃，免得管线反复喂同一段
        inputBuffer.position(inputBuffer.limit())
    }

    /** 播放器 stop / release 时：释放拷贝区，下次接入按新格式重新 configure 引擎（链本身保留在引擎里） */
    override fun onReset() {
        directInput = EMPTY_DIRECT
        engineSampleRate = 0
        engineChannels = 0
        AudioFx.pipelineAttached = false
    }

    private companion object {
        val EMPTY_DIRECT: ByteBuffer = ByteBuffer.allocateDirect(0).order(ByteOrder.nativeOrder())
    }
}
