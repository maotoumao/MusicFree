package `fun`.upup.musicfree.audio.fx

import android.content.Context
import android.os.Handler
import androidx.annotation.OptIn
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.Renderer
import androidx.media3.exoplayer.audio.AudioRendererEventListener
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.DefaultAudioSink
import androidx.media3.exoplayer.audio.ForwardingAudioSink
import androidx.media3.exoplayer.audio.MediaCodecAudioRenderer
import androidx.media3.exoplayer.mediacodec.MediaCodecSelector
import `fun`.upup.musicfree.audio.output.AudioOutputSwitch

/**
 * 在默认 AudioSink 的处理链里插入音效处理器；其余参数与 DefaultRenderersFactory 默认实现一致
 * float 输出必须保持关闭（默认即关闭）：Media3 1.10.1 中 float 输出 + 高精度输入会跳过整条自定义处理链
 * 外面再包一层 [FxAttachTrackingSink]：处理器在直通 / 卸载（空管线）时收不到任何回调，接入标记由 sink 清除
 * 音频解码 renderer 不接系统响度控制（LoudnessCodecController）：Media3 在 API 35+ 默认接入，部分机型切歌释放解码器时
 * 平台 removeMediaCodec 抛 IllegalArgumentException，播放线程报错停下且解码器泄漏（#763）；音量由自己的响度补偿负责
 */
@OptIn(UnstableApi::class)
internal class FxRenderersFactory(context: Context) : DefaultRenderersFactory(context) {
    override fun buildAudioSink(
        context: Context,
        enableFloatOutput: Boolean,
        enableAudioOutputPlaybackParams: Boolean,
    ): AudioSink {
        val builder = DefaultAudioSink.Builder(context)
            .setEnableFloatOutput(enableFloatOutput)
            .setEnableAudioOutputPlaybackParameters(enableAudioOutputPlaybackParams)
        // 原生音效库缺失时不挂处理器，sink 与默认实现完全一致
        AudioFx.newProcessor()?.let { builder.setAudioProcessors(arrayOf(it)) }
        return FxAttachTrackingSink(builder.build().also(AudioOutputSwitch::attach))
    }

    override fun buildAudioRenderers(
        context: Context,
        extensionRendererMode: Int,
        mediaCodecSelector: MediaCodecSelector,
        enableDecoderFallback: Boolean,
        audioSink: AudioSink,
        eventHandler: Handler,
        eventListener: AudioRendererEventListener,
        out: ArrayList<Renderer>,
    ) {
        super.buildAudioRenderers(
            context, extensionRendererMode, mediaCodecSelector, enableDecoderFallback,
            audioSink, eventHandler, eventListener, out,
        )
        // 默认实现只放一个 MediaCodecAudioRenderer（扩展 renderer 按反射另插），原位换成不带响度控制器的同参实例
        val index = out.indexOfFirst { it is MediaCodecAudioRenderer }
        if (index < 0) return
        out[index] = MediaCodecAudioRenderer(
            context, codecAdapterFactory, mediaCodecSelector, enableDecoderFallback,
            eventHandler, eventListener, audioSink, /* loudnessCodecController = */ null,
        )
    }
}

/** 非 PCM 输入（直通 / 卸载走空处理管线）或 sink 释放时清除接入标记；PCM 的接入由处理器在 flush 时置位 */
@OptIn(UnstableApi::class)
private class FxAttachTrackingSink(sink: AudioSink) : ForwardingAudioSink(sink) {
    override fun configure(inputFormat: Format, specifiedBufferSize: Int, outputChannels: IntArray?) {
        if (inputFormat.sampleMimeType != MimeTypes.AUDIO_RAW) AudioFx.pipelineAttached = false
        super.configure(inputFormat, specifiedBufferSize, outputChannels)
    }

    override fun release() {
        AudioFx.pipelineAttached = false
        super.release()
    }
}
