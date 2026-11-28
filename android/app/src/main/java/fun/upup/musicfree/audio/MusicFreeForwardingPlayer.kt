package `fun`.upup.musicfree.audio

import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.DeviceInfo
import androidx.media3.common.ForwardingPlayer
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.Metadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.Timeline
import androidx.media3.common.TrackSelectionParameters
import androidx.media3.common.Tracks
import androidx.media3.common.VideoSize
import androidx.media3.common.text.Cue
import androidx.media3.common.text.CueGroup
import androidx.media3.common.util.UnstableApi
import java.util.IdentityHashMap

/**
 * 交给 MediaSession 的播放器包装，只有远程控制（通知/锁屏/蓝牙/车机）经过它；引擎自身直接操作 ExoPlayer：
 * - prev/next 恒声明可用 → 通知按钮常驻，不随 timeline 窗口数增减；getter 与发给监听者的命令变更保持同一口径；
 * - seekToNext/Previous 全拦截 → 只发 onRemote 交 JS（队列 SoT 在 JS，原生不动 curr/next 两槽）；
 * - stop → 发 onRemote('stop')（JS 可据此清队列）；实际停由回调里的引擎 stop 完成（含 stopped/seek0/emitState 记账）；
 * - play/pause 照常执行后再上报，让 JS 同步播放意图。
 *
 * 自然 AUTO 过渡（一首播完）由 ExoPlayer 内部推进，不经这些拦截，两槽无缝切歌不受影响。
 */
@OptIn(UnstableApi::class)
class MusicFreeForwardingPlayer(
    player: Player,
    private val onRemoteCommand: (String) -> Unit,
) : ForwardingPlayer(player) {

    override fun getAvailableCommands(): Player.Commands =
        withSkipCommands(super.getAvailableCommands())

    override fun isCommandAvailable(command: Int): Boolean = when (command) {
        Player.COMMAND_SEEK_TO_NEXT,
        Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM,
        Player.COMMAND_SEEK_TO_PREVIOUS,
        Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM,
        -> true
        else -> super.isCommandAvailable(command)
    }

    /**
     * 外部监听者 → 包装实例。父类按身份（IdentityHashMap）登记与注销，remove 必须交回 add 时那一个实例
     */
    private val skipCommandsListeners = IdentityHashMap<Player.Listener, SkipCommandsListener>()

    // 父类把底层播放器的命令变更原样转给监听者（MediaSession 据此通知控制器），这里补上与 getter 一致的上下首命令
    override fun addListener(listener: Player.Listener) {
        val wrapped = synchronized(skipCommandsListeners) {
            skipCommandsListeners.getOrPut(listener) { SkipCommandsListener(listener) }
        }
        super.addListener(wrapped)
    }

    override fun removeListener(listener: Player.Listener) {
        val wrapped = synchronized(skipCommandsListeners) {
            skipCommandsListeners.remove(listener)
        } ?: return
        super.removeListener(wrapped)
    }

    override fun seekToNext() = onRemoteCommand(CMD_NEXT)
    override fun seekToNextMediaItem() = onRemoteCommand(CMD_NEXT)
    override fun seekToPrevious() = onRemoteCommand(CMD_PREV)
    override fun seekToPreviousMediaItem() = onRemoteCommand(CMD_PREV)
    override fun stop() = onRemoteCommand(CMD_STOP)

    override fun play() {
        super.play()
        onRemoteCommand(CMD_PLAY)
    }

    override fun pause() {
        super.pause()
        onRemoteCommand(CMD_PAUSE)
    }

    override fun setPlayWhenReady(playWhenReady: Boolean) {
        super.setPlayWhenReady(playWhenReady)
        onRemoteCommand(if (playWhenReady) CMD_PLAY else CMD_PAUSE)
    }

    /** 逐个转发监听回调，只改写可用命令；Kotlin 的 `by` 委托不会转发 Java 接口的 default 方法，故不能省 */
    @Suppress("OVERRIDE_DEPRECATION", "DEPRECATION")
    private class SkipCommandsListener(private val delegate: Player.Listener) : Player.Listener {
        override fun onAvailableCommandsChanged(availableCommands: Player.Commands) =
            delegate.onAvailableCommandsChanged(withSkipCommands(availableCommands))

        override fun onEvents(player: Player, events: Player.Events) = delegate.onEvents(player, events)
        override fun onTimelineChanged(timeline: Timeline, reason: Int) = delegate.onTimelineChanged(timeline, reason)
        override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) =
            delegate.onMediaItemTransition(mediaItem, reason)
        override fun onTracksChanged(tracks: Tracks) = delegate.onTracksChanged(tracks)
        override fun onMediaMetadataChanged(mediaMetadata: MediaMetadata) =
            delegate.onMediaMetadataChanged(mediaMetadata)
        override fun onPlaylistMetadataChanged(mediaMetadata: MediaMetadata) =
            delegate.onPlaylistMetadataChanged(mediaMetadata)
        override fun onIsLoadingChanged(isLoading: Boolean) = delegate.onIsLoadingChanged(isLoading)
        override fun onLoadingChanged(isLoading: Boolean) = delegate.onLoadingChanged(isLoading)
        override fun onTrackSelectionParametersChanged(parameters: TrackSelectionParameters) =
            delegate.onTrackSelectionParametersChanged(parameters)
        override fun onPlayerStateChanged(playWhenReady: Boolean, playbackState: Int) =
            delegate.onPlayerStateChanged(playWhenReady, playbackState)
        override fun onPlaybackStateChanged(playbackState: Int) = delegate.onPlaybackStateChanged(playbackState)
        override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) =
            delegate.onPlayWhenReadyChanged(playWhenReady, reason)
        override fun onPlaybackSuppressionReasonChanged(playbackSuppressionReason: Int) =
            delegate.onPlaybackSuppressionReasonChanged(playbackSuppressionReason)
        override fun onIsPlayingChanged(isPlaying: Boolean) = delegate.onIsPlayingChanged(isPlaying)
        override fun onRepeatModeChanged(repeatMode: Int) = delegate.onRepeatModeChanged(repeatMode)
        override fun onShuffleModeEnabledChanged(shuffleModeEnabled: Boolean) =
            delegate.onShuffleModeEnabledChanged(shuffleModeEnabled)
        override fun onPlayerError(error: PlaybackException) = delegate.onPlayerError(error)
        override fun onPlayerErrorChanged(error: PlaybackException?) = delegate.onPlayerErrorChanged(error)
        override fun onPositionDiscontinuity(reason: Int) = delegate.onPositionDiscontinuity(reason)
        override fun onPositionDiscontinuity(
            oldPosition: Player.PositionInfo,
            newPosition: Player.PositionInfo,
            reason: Int,
        ) = delegate.onPositionDiscontinuity(oldPosition, newPosition, reason)
        override fun onPlaybackParametersChanged(playbackParameters: PlaybackParameters) =
            delegate.onPlaybackParametersChanged(playbackParameters)
        override fun onSeekBackIncrementChanged(seekBackIncrementMs: Long) =
            delegate.onSeekBackIncrementChanged(seekBackIncrementMs)
        override fun onSeekForwardIncrementChanged(seekForwardIncrementMs: Long) =
            delegate.onSeekForwardIncrementChanged(seekForwardIncrementMs)
        override fun onMaxSeekToPreviousPositionChanged(maxSeekToPreviousPositionMs: Long) =
            delegate.onMaxSeekToPreviousPositionChanged(maxSeekToPreviousPositionMs)
        override fun onAudioSessionIdChanged(audioSessionId: Int) = delegate.onAudioSessionIdChanged(audioSessionId)
        override fun onAudioAttributesChanged(audioAttributes: AudioAttributes) =
            delegate.onAudioAttributesChanged(audioAttributes)
        override fun onVolumeChanged(volume: Float) = delegate.onVolumeChanged(volume)
        override fun onSkipSilenceEnabledChanged(skipSilenceEnabled: Boolean) =
            delegate.onSkipSilenceEnabledChanged(skipSilenceEnabled)
        override fun onDeviceInfoChanged(deviceInfo: DeviceInfo) = delegate.onDeviceInfoChanged(deviceInfo)
        override fun onDeviceVolumeChanged(volume: Int, muted: Boolean) =
            delegate.onDeviceVolumeChanged(volume, muted)
        override fun onVideoSizeChanged(videoSize: VideoSize) = delegate.onVideoSizeChanged(videoSize)
        override fun onSurfaceSizeChanged(width: Int, height: Int) = delegate.onSurfaceSizeChanged(width, height)
        override fun onRenderedFirstFrame() = delegate.onRenderedFirstFrame()
        override fun onCues(cues: MutableList<Cue>) = delegate.onCues(cues)
        override fun onCues(cueGroup: CueGroup) = delegate.onCues(cueGroup)
        override fun onMetadata(metadata: Metadata) = delegate.onMetadata(metadata)
    }

    companion object {
        const val CMD_NEXT = "next"
        const val CMD_PREV = "prev"
        const val CMD_STOP = "stop"
        const val CMD_PLAY = "play"
        const val CMD_PAUSE = "pause"

        private fun withSkipCommands(commands: Player.Commands): Player.Commands =
            commands.buildUpon()
                .addAll(
                    Player.COMMAND_SEEK_TO_NEXT,
                    Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM,
                    Player.COMMAND_SEEK_TO_PREVIOUS,
                    Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM,
                )
                .build()
    }
}
