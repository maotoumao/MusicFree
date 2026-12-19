package `fun`.upup.musicfree.cast.stream

import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.util.UnstableApi
import androidx.media3.common.util.Util
import androidx.media3.exoplayer.audio.AudioOutput
import androidx.media3.exoplayer.audio.AudioOutputProvider
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.CopyOnWriteArraySet

/**
 * 投放时替换 AudioTrack 的输出（预研原型）：音效、响度、倍速都已在上游处理链里做完，
 * 这里只把 16 bit PCM 转成投放流格式写进 [CastStream]，播放时钟由会话时间线反查。
 * 约定（Media3 1.10.1 字节码核对）：
 * - write 可以只写一部分、不能阻塞；写满返回 false，sink 稍后重试
 * - sink 的 flush 走 release，release 必须回调 onReleased
 * - isStalled 为真 sink 会 flush 丢数据，所以恒为 false
 */
@OptIn(UnstableApi::class)
internal class NetworkAudioOutput(
    private val stream: CastStream,
    private val config: AudioOutputProvider.OutputConfig,
) : AudioOutput {
    private val channels = Integer.bitCount(config.channelMask).coerceAtLeast(1)
    private val frameBytes = channels * 2
    private val listeners = CopyOnWriteArraySet<AudioOutput.Listener>()
    private var writer = stream.newWriter()
    private var converter = PcmConverter(config.sampleRate, channels)
    private var written = 0L
    private var stopped = false
    private var released = false
    private var advancingReported = false
    private var params = PlaybackParameters.DEFAULT
    private var scratch = ShortArray(0)
    @Volatile private var playerVolume = 1f

    override fun play() = Unit

    override fun pause() = Unit

    override fun write(buffer: ByteBuffer, encodedAccessUnitCount: Int, presentationTimeUs: Long): Boolean {
        if (released) return false
        val free = stream.freeFrames()
        val ratio = config.sampleRate.toDouble() / StreamFormat.SAMPLE_RATE
        val maxIn = (free * ratio).toLong() - 1
        val frames = minOf(buffer.remaining() / frameBytes.toLong(), maxIn).toInt()
        if (frames <= 0) return !buffer.hasRemaining()
        val samples = frames * channels
        if (scratch.size < samples) scratch = ShortArray(samples)
        buffer.slice().order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().get(scratch, 0, samples)
        buffer.position(buffer.position() + frames * frameBytes)
        // 播放器音量 × 会话推流增益（设备不认 SetVolume 时由它调音量）
        converter.volume = playerVolume * stream.gain
        val out = converter.convert(scratch, frames)
        stream.push(writer, out.wStart, out.wEnd, out.pcm)
        written += frames
        return !buffer.hasRemaining()
    }

    override fun flush() {
        stream.releaseWriter(writer)
        writer = stream.newWriter()
        converter = PcmConverter(config.sampleRate, channels)
        written = 0
        stopped = false
        advancingReported = false
    }

    override fun stop() {
        stopped = true
    }

    override fun release() {
        if (released) return
        released = true
        stream.releaseWriter(writer)
        listeners.forEach { it.onReleased() }
    }

    override fun setVolume(volume: Float) {
        playerVolume = volume
    }

    override fun isOffloadedPlayback(): Boolean = false

    override fun getAudioSessionId(): Int = config.audioSessionId

    override fun getSampleRate(): Int = config.sampleRate

    override fun getBufferSizeInFrames(): Long =
        stream.capacityFrames() * config.sampleRate / StreamFormat.SAMPLE_RATE

    override fun getPositionUs(): Long {
        val frames = stream.writerPosition(writer, written, stopped)
        if (!advancingReported && frames > 0) {
            advancingReported = true
            val now = System.currentTimeMillis()
            listeners.forEach { it.onPositionAdvancing(now) }
        }
        return Util.sampleCountToDurationUs(frames, config.sampleRate)
    }

    override fun getPlaybackParameters(): PlaybackParameters = params

    override fun isStalled(): Boolean = false

    override fun addListener(listener: AudioOutput.Listener) {
        listeners.add(listener)
    }

    override fun removeListener(listener: AudioOutput.Listener) {
        listeners.remove(listener)
    }

    override fun setPlaybackParameters(playbackParameters: PlaybackParameters) {
        params = playbackParameters
    }

    override fun setOffloadDelayPadding(delayInFrames: Int, paddingInFrames: Int) = Unit

    override fun setOffloadEndOfStream() = Unit

    override fun attachAuxEffect(effectId: Int) = Unit

    override fun setAuxEffectSendLevel(level: Float) = Unit

    override fun setPreferredDevice(audioDeviceInfo: android.media.AudioDeviceInfo?) = Unit
}

/** 投放会话期间交给 DefaultAudioSink 的输出提供方：只收 PCM，输出配置跟随输入，倍速交给上游 Sonic */
@OptIn(UnstableApi::class)
internal class NetworkAudioOutputProvider(private val stream: CastStream) : AudioOutputProvider {
    override fun getFormatSupport(formatConfig: AudioOutputProvider.FormatConfig): AudioOutputProvider.FormatSupport {
        // FLAC 等压缩格式的 Format 也带 pcmEncoding，必须同时看 mime，否则会被当成可直出而跳过解码
        val format = formatConfig.format
        if (format.sampleMimeType != MimeTypes.AUDIO_RAW || !Util.isEncodingLinearPcm(format.pcmEncoding)) {
            return AudioOutputProvider.FormatSupport.UNSUPPORTED
        }
        return AudioOutputProvider.FormatSupport.Builder()
            .setFormatSupportLevel(AudioOutputProvider.FORMAT_SUPPORTED_DIRECTLY)
            .build()
    }

    override fun getOutputConfig(formatConfig: AudioOutputProvider.FormatConfig): AudioOutputProvider.OutputConfig {
        val format = formatConfig.format
        if (format.sampleMimeType != MimeTypes.AUDIO_RAW || format.pcmEncoding != C.ENCODING_PCM_16BIT) {
            throw AudioOutputProvider.ConfigurationException("投放只接 16 bit PCM：${format.pcmEncoding}")
        }
        val bufferFrames = stream.capacityFrames() * format.sampleRate / StreamFormat.SAMPLE_RATE
        return AudioOutputProvider.OutputConfig.Builder()
            .setEncoding(C.ENCODING_PCM_16BIT)
            .setSampleRate(format.sampleRate)
            .setChannelMask(Util.getAudioTrackChannelConfig(format.channelCount))
            .setBufferSize((bufferFrames * 2 * format.channelCount).toInt())
            .setAudioAttributes(formatConfig.audioAttributes)
            .setAudioSessionId(formatConfig.audioSessionId)
            .build()
    }

    override fun getAudioOutput(config: AudioOutputProvider.OutputConfig): AudioOutput = NetworkAudioOutput(stream, config)

    override fun addListener(listener: AudioOutputProvider.Listener) = Unit

    override fun removeListener(listener: AudioOutputProvider.Listener) = Unit

    override fun release() = Unit
}
