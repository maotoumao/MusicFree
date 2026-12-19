package `fun`.upup.musicfree.audio

import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.DeviceInfo
import androidx.media3.common.FlagSet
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
 * - 不声明按序号跳曲与队列编辑：timeline 只是原生两槽，按序号跳会绕过 JS 直接把引擎移到预取槽；
 *   点播只靠设置单曲（会话回调转交 JS），旧式会话因此也不声明自己处理队列命令；
 * - seekToNext/Previous 全拦截 → 只发 onRemote 交 JS（队列 SoT 在 JS，原生不动 curr/next 两槽）；
 * - stop → 发 onRemote('stop')（JS 可据此清队列）；实际停由回调里的引擎 stop 完成（含 stopped/seek0/emitState 记账）；
 * - play/pause 照常执行后再上报，让 JS 同步播放意图；
 * - 队列增删改与跨曲跳转一律不执行（声明之外的兜底）：队列归 JS，点播见 MusicFreeSessionCallback；
 * - 对外元数据可经 [metadataDecorator] 改写（车机歌词），播放器里的 MediaItem 不受影响。
 *
 * 自然 AUTO 过渡（一首播完）由 ExoPlayer 内部推进，不经这些拦截，两槽无缝切歌不受影响。
 */
@OptIn(UnstableApi::class)
class MusicFreeForwardingPlayer(
    player: Player,
    private val onRemoteCommand: (String) -> Unit,
) : ForwardingPlayer(player) {

    override fun getAvailableCommands(): Player.Commands =
        sessionFacingCommands(super.getAvailableCommands())

    override fun isCommandAvailable(command: Int): Boolean = when (command) {
        in SKIP_COMMANDS -> true
        in HIDDEN_COMMANDS -> false
        in REMOTE_VOLUME_COMMANDS -> remoteVolume != null || super.isCommandAvailable(command)
        else -> super.isCommandAvailable(command)
    }

    private fun sessionFacingCommands(commands: Player.Commands): Player.Commands =
        sessionCommands(commands).let { c ->
            if (remoteVolume == null) c else c.buildUpon().addAll(*REMOTE_VOLUME_COMMANDS).build()
        }

    /** 投放中的远端音量（0～100）：设置后对会话声明远程播放，系统音量键改调它 */
    interface RemoteVolume {
        val volume: Int
        fun setVolume(volume: Int)
    }

    private var remoteVolume: RemoteVolume? = null

    /** 换掉 / 清掉远端音量，或同一个控制的音量变了时调用；须在主线程调用 */
    fun setRemoteVolume(control: RemoteVolume?) {
        val infoChanged = remoteVolume !== control
        remoteVolume = control
        if (infoChanged || control != null) republishDevice(infoChanged)
    }

    override fun getDeviceInfo(): DeviceInfo = if (remoteVolume != null) REMOTE_DEVICE else super.getDeviceInfo()
    override fun getDeviceVolume(): Int = remoteVolume?.volume?.coerceIn(0, 100) ?: super.getDeviceVolume()
    override fun isDeviceMuted(): Boolean = remoteVolume == null && super.isDeviceMuted()

    @Suppress("OVERRIDE_DEPRECATION", "DEPRECATION")
    override fun setDeviceVolume(volume: Int) = remoteVolume?.setVolume(volume) ?: super.setDeviceVolume(volume)
    override fun setDeviceVolume(volume: Int, flags: Int) = remoteVolume?.setVolume(volume) ?: super.setDeviceVolume(volume, flags)

    @Suppress("OVERRIDE_DEPRECATION", "DEPRECATION")
    override fun increaseDeviceVolume() = remoteVolume?.let { it.setVolume(it.volume + REMOTE_VOLUME_STEP) } ?: super.increaseDeviceVolume()
    override fun increaseDeviceVolume(flags: Int) =
        remoteVolume?.let { it.setVolume(it.volume + REMOTE_VOLUME_STEP) } ?: super.increaseDeviceVolume(flags)

    @Suppress("OVERRIDE_DEPRECATION", "DEPRECATION")
    override fun decreaseDeviceVolume() = remoteVolume?.let { it.setVolume(it.volume - REMOTE_VOLUME_STEP) } ?: super.decreaseDeviceVolume()
    override fun decreaseDeviceVolume(flags: Int) =
        remoteVolume?.let { it.setVolume(it.volume - REMOTE_VOLUME_STEP) } ?: super.decreaseDeviceVolume(flags)

    /** 底层播放器没有对应事件：按当前状态向会话监听者重发设备信息 / 音量（会话据此切换远程音量控制） */
    private fun republishDevice(infoChanged: Boolean) {
        val flags = FlagSet.Builder().add(Player.EVENT_DEVICE_VOLUME_CHANGED)
        if (infoChanged) flags.addAll(Player.EVENT_AVAILABLE_COMMANDS_CHANGED, Player.EVENT_DEVICE_INFO_CHANGED)
        val events = Player.Events(flags.build())
        val listeners = synchronized(sessionListeners) { sessionListeners.keys.toList() }
        for (listener in listeners) {
            if (infoChanged) {
                listener.onAvailableCommandsChanged(availableCommands)
                listener.onDeviceInfoChanged(deviceInfo)
            }
            listener.onDeviceVolumeChanged(deviceVolume, false)
            listener.onEvents(this, events)
        }
    }

    /** 远程的准备 / 播放能否执行；返回 false 时丢弃该命令（外部点播失败后的短暂窗口） */
    var remotePlaybackGate: (() -> Boolean)? = null

    private var localCommand = false

    private fun remotePlaybackAllowed(): Boolean = localCommand || remotePlaybackGate?.invoke() != false

    /** 本机发起的命令（桌面小部件按钮）：照常走包装层的上报，但不受外部点播失败窗口拦截；须在主线程调用 */
    fun runLocalCommand(block: () -> Unit) {
        localCommand = true
        try {
            block()
        } finally {
            localCommand = false
        }
    }

    /** 会话对外元数据的改写；须是当前状态的纯函数，getter 与发给监听者的变更才能同一口径 */
    var metadataDecorator: ((MediaMetadata) -> MediaMetadata)? = null

    override fun getMediaMetadata(): MediaMetadata = decorate(super.getMediaMetadata())

    private fun decorate(metadata: MediaMetadata): MediaMetadata =
        metadataDecorator?.invoke(metadata) ?: metadata

    /**
     * 外部监听者 → 包装实例。父类按身份（IdentityHashMap）登记与注销，remove 必须交回 add 时那一个实例
     */
    private val sessionListeners = IdentityHashMap<Player.Listener, SessionFacingListener>()

    // 父类把底层播放器的事件原样转给监听者（MediaSession 据此通知控制器），这里补上与 getter 一致的上下首命令与元数据
    override fun addListener(listener: Player.Listener) {
        val wrapped = synchronized(sessionListeners) {
            sessionListeners.getOrPut(listener) { SessionFacingListener(listener, ::decorate, ::sessionFacingCommands) }
        }
        super.addListener(wrapped)
    }

    override fun removeListener(listener: Player.Listener) {
        val wrapped = synchronized(sessionListeners) {
            sessionListeners.remove(listener)
        } ?: return
        super.removeListener(wrapped)
    }

    /** 改写规则的输入变了（底层播放器没有对应事件）：按当前状态向监听者重发一次元数据变更；须在播放器线程调用 */
    fun republishMediaMetadata() {
        val metadata = mediaMetadata
        val events = Player.Events(FlagSet.Builder().add(Player.EVENT_MEDIA_METADATA_CHANGED).build())
        val listeners = synchronized(sessionListeners) { sessionListeners.keys.toList() }
        for (listener in listeners) {
            listener.onMediaMetadataChanged(metadata)
            listener.onEvents(this, events)
        }
    }

    override fun seekToNext() = onRemoteCommand(CMD_NEXT)
    override fun seekToNextMediaItem() = onRemoteCommand(CMD_NEXT)
    override fun seekToPrevious() = onRemoteCommand(CMD_PREV)
    override fun seekToPreviousMediaItem() = onRemoteCommand(CMD_PREV)
    override fun stop() = onRemoteCommand(CMD_STOP)

    override fun play() {
        if (!remotePlaybackAllowed()) return
        super.play()
        onRemoteCommand(CMD_PLAY)
    }

    override fun prepare() {
        if (!remotePlaybackAllowed()) return
        super.prepare()
    }

    override fun pause() {
        super.pause()
        onRemoteCommand(CMD_PAUSE)
    }

    override fun setPlayWhenReady(playWhenReady: Boolean) {
        if (playWhenReady && !remotePlaybackAllowed()) return
        super.setPlayWhenReady(playWhenReady)
        onRemoteCommand(if (playWhenReady) CMD_PLAY else CMD_PAUSE)
    }

    override fun seekTo(mediaItemIndex: Int, positionMs: Long) {
        if (mediaItemIndex == currentMediaItemIndex) super.seekTo(positionMs)
    }

    override fun seekToDefaultPosition(mediaItemIndex: Int) {
        if (mediaItemIndex == currentMediaItemIndex) super.seekToDefaultPosition()
    }

    override fun setMediaItem(mediaItem: MediaItem) = Unit
    override fun setMediaItem(mediaItem: MediaItem, startPositionMs: Long) = Unit
    override fun setMediaItem(mediaItem: MediaItem, resetPosition: Boolean) = Unit
    override fun setMediaItems(mediaItems: MutableList<MediaItem>) = Unit
    override fun setMediaItems(mediaItems: MutableList<MediaItem>, resetPosition: Boolean) = Unit
    override fun setMediaItems(mediaItems: MutableList<MediaItem>, startIndex: Int, startPositionMs: Long) = Unit
    override fun addMediaItem(mediaItem: MediaItem) = Unit
    override fun addMediaItem(index: Int, mediaItem: MediaItem) = Unit
    override fun addMediaItems(mediaItems: MutableList<MediaItem>) = Unit
    override fun addMediaItems(index: Int, mediaItems: MutableList<MediaItem>) = Unit
    override fun moveMediaItem(currentIndex: Int, newIndex: Int) = Unit
    override fun moveMediaItems(fromIndex: Int, toIndex: Int, newIndex: Int) = Unit
    override fun replaceMediaItem(index: Int, mediaItem: MediaItem) = Unit
    override fun replaceMediaItems(fromIndex: Int, toIndex: Int, mediaItems: MutableList<MediaItem>) = Unit
    override fun removeMediaItem(index: Int) = Unit
    override fun removeMediaItems(fromIndex: Int, toIndex: Int) = Unit
    override fun clearMediaItems() = Unit

    /** 逐个转发监听回调，只改写可用命令与元数据；Kotlin 的 `by` 委托不会转发 Java 接口的 default 方法，故不能省 */
    @Suppress("OVERRIDE_DEPRECATION", "DEPRECATION")
    private class SessionFacingListener(
        private val delegate: Player.Listener,
        private val decorate: (MediaMetadata) -> MediaMetadata,
        private val commands: (Player.Commands) -> Player.Commands,
    ) : Player.Listener {
        override fun onAvailableCommandsChanged(availableCommands: Player.Commands) =
            delegate.onAvailableCommandsChanged(commands(availableCommands))

        override fun onEvents(player: Player, events: Player.Events) = delegate.onEvents(player, events)
        override fun onTimelineChanged(timeline: Timeline, reason: Int) = delegate.onTimelineChanged(timeline, reason)
        override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) =
            delegate.onMediaItemTransition(mediaItem, reason)
        override fun onTracksChanged(tracks: Tracks) = delegate.onTracksChanged(tracks)
        override fun onMediaMetadataChanged(mediaMetadata: MediaMetadata) =
            delegate.onMediaMetadataChanged(decorate(mediaMetadata))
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

        private val SKIP_COMMANDS = intArrayOf(
            Player.COMMAND_SEEK_TO_NEXT,
            Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM,
            Player.COMMAND_SEEK_TO_PREVIOUS,
            Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM,
        )

        private val REMOTE_VOLUME_COMMANDS = intArrayOf(
            Player.COMMAND_GET_DEVICE_VOLUME,
            Player.COMMAND_SET_DEVICE_VOLUME,
            Player.COMMAND_SET_DEVICE_VOLUME_WITH_FLAGS,
            Player.COMMAND_ADJUST_DEVICE_VOLUME,
            Player.COMMAND_ADJUST_DEVICE_VOLUME_WITH_FLAGS,
        )
        private const val REMOTE_VOLUME_STEP = 5
        private val REMOTE_DEVICE = DeviceInfo.Builder(DeviceInfo.PLAYBACK_TYPE_REMOTE).setMinVolume(0).setMaxVolume(100).build()

        private val HIDDEN_COMMANDS = intArrayOf(
            Player.COMMAND_SEEK_TO_MEDIA_ITEM,
            Player.COMMAND_CHANGE_MEDIA_ITEMS,
        )

        private fun sessionCommands(commands: Player.Commands): Player.Commands =
            commands.buildUpon()
                .addAll(*SKIP_COMMANDS)
                .removeAll(*HIDDEN_COMMANDS)
                .build()
    }
}
