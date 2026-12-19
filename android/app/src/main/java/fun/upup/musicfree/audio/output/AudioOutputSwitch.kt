package `fun`.upup.musicfree.audio.output

import android.content.Context
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.audio.AudioOutputProvider
import androidx.media3.exoplayer.audio.AudioTrackAudioOutputProvider
import androidx.media3.exoplayer.audio.DefaultAudioSink
import java.lang.ref.WeakReference

/**
 * 运行时切换 DefaultAudioSink 的最后一级输出（本机 AudioTrack ↔ 投放）。
 * 不走 onFormatSupportChanged（它不会重建输出）；直接在播放线程上 setAudioOutputProvider，
 * 它会释放旧输出并 flush，所以切完 seek 回原位，避免丢掉已排队的音频后进度跳变
 */
@OptIn(UnstableApi::class)
internal object AudioOutputSwitch {
    @Volatile
    private var sink: WeakReference<DefaultAudioSink>? = null

    /** FxRenderersFactory 建 sink 时登记；本机播放走 sink 自带的默认输出，不经这里 */
    fun attach(audioSink: DefaultAudioSink) {
        sink = WeakReference(audioSink)
    }

    /** 最近一次切换的目标是不是外部输出（只在主线程读写） */
    private var external = false

    /**
     * provider 为 null 时回到本机 AudioTrack；须在主线程调用（读写 ExoPlayer）。
     * [onComplete] 在播放线程上回调：sink 还没建（播放器没准备过）立即 failure；切换本身抛错也是 failure。
     * 播放器在消息送达前就释放时不会回调，调用方自己兜超时
     */
    fun switchTo(player: ExoPlayer, context: Context, provider: AudioOutputProvider?, onComplete: (Result<Unit>) -> Unit) {
        // 本来就在本机时不重建输出，免得「还没切过去就取消」也让本地播放顿一下
        if (provider == null && !external) return onComplete(Result.success(Unit))
        val target = sink?.get() ?: return onComplete(Result.failure(IllegalStateException("audio sink not ready")))
        external = provider != null
        val next = provider ?: AudioTrackAudioOutputProvider.Builder(context.applicationContext).build()
        player.createMessage { _, _ -> onComplete(runCatching { target.setAudioOutputProvider(next) }) }.send()
        if (player.mediaItemCount > 0) reseek(player)
    }

    /**
     * 原位重新定位，让解码从当前播放点重新出数据。Media3 对「同一毫秒」的 seek 直接忽略（暂停时必然同毫秒），
     * 所以偏 1ms 保证真的 seek
     */
    fun reseek(player: ExoPlayer) {
        val pos = player.currentPosition
        player.seekTo(player.currentMediaItemIndex, if (pos > 0) pos - 1 else pos + 1)
    }
}
