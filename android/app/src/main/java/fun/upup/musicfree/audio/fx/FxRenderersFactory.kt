package `fun`.upup.musicfree.audio.fx

import android.content.Context
import androidx.annotation.OptIn
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.DefaultAudioSink
import androidx.media3.exoplayer.audio.ForwardingAudioSink

/**
 * 在默认 AudioSink 的处理链里插入音效处理器；其余参数与 DefaultRenderersFactory 默认实现一致
 * float 输出必须保持关闭（默认即关闭）：Media3 1.10.1 中 float 输出 + 高精度输入会跳过整条自定义处理链
 * 外面再包一层 [FxAttachTrackingSink]：处理器在直通 / 卸载（空管线）时收不到任何回调，接入标记由 sink 清除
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
        return FxAttachTrackingSink(builder.build())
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
