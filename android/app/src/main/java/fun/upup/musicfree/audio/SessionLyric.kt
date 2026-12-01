package `fun`.upup.musicfree.audio

import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.annotation.OptIn
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi

/**
 * 车机 / 蓝牙歌词：开关开着时改写会话对外的元数据，播放器里的 MediaItem 不动。
 * - 实际在播（引擎判定的播放意图）且当前曲有歌词行：标题 = 当前句，艺术家 = 「歌名 - 歌手」；
 *   暂停、停止、出错、切歌、无词时标题与艺术家照常；
 * - 开关开着就带上 CarWith / Jovi InCar 读取的私有歌词键，无当前句时标记为无词；关掉即不再带；
 * 会话按 MediaMetadata 判等决定是否重发，而判等对 extras 只看有无、不看内容：
 * - 标题显示歌词时当前句同写 description，换句必然是可见变化；
 * - 开关切换（含无当前句时）靠 extras 有无的变化可见：基准元数据不带 extras（引擎的 MediaItem 只设标题 / 歌手 / 封面），
 *   开着时恒带私有键，关掉即无；
 * - 暂停时只换句（拖动进度）不会重发，私有键停在暂停前那句，恢复播放时随标题一起更新。
 * 歌词行由 JS 按换句推送并带上曲目身份，只对身份相同的当前原生项生效；换句重发有最小间隔，状态变化立即重发。
 * 全部状态只在主线程读写
 */
@OptIn(UnstableApi::class)
object SessionLyric {

    /** 车机读取的当前句 */
    private const val KEY_LYRIC_LINE = "ucar.media.metadata.LYRICS_LINE"

    /** 车机读取的歌词状态："0" 有词，其余按无词处理 */
    private const val KEY_LYRIC_STATUS = "ucar.media.metadata.LYRICS_STATUS"
    private const val STATUS_HAS_LYRIC = "0"
    private const val STATUS_NO_LYRIC = "1"

    /** 换句重发的最小间隔：快速换句时只发最后一句 */
    private const val MIN_REPUBLISH_INTERVAL_MS = 300L

    /** 引擎此刻的状态：当前原生项（按 slotId 认定）的身份与是否实际在播 */
    data class EngineState(val platform: String, val id: String, val playing: Boolean)

    private data class Line(val platform: String, val id: String, val text: String?)

    private val mainHandler = Handler(Looper.getMainLooper())

    private var enabled = false
    private var line: Line? = null
    private var lastPublishAt = 0L
    private var publishScheduled = false
    private var player: Player? = null
    private var session: MusicFreeForwardingPlayer? = null
    private var engineState: () -> EngineState? = { null }

    /** 上次发布时标题是否在显示歌词；播放态变化只在这一项翻转时重发 */
    private var showingInTitle = false

    private val throttledPublish = Runnable {
        publishScheduled = false
        publishNow()
    }

    /** 播放意图、停止、出错、切歌都会改变标题该不该显示歌词，底层播放器不会为此发元数据变更 */
    private val playerListener = object : Player.Listener {
        override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) = refresh()
        override fun onPlaybackStateChanged(playbackState: Int) = refresh()
        override fun onPlayerError(error: PlaybackException) = refresh()
        override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
            if (enabled) publishNow()
        }
    }

    /**
     * 接到引擎：[player] 是底层播放器，[session] 是交给会话的包装（改写并重发元数据），
     * [engineState] 由引擎给出当前原生项的身份与实际播放意图
     */
    fun attach(player: Player, session: MusicFreeForwardingPlayer, engineState: () -> EngineState?) =
        runOnMain {
            detachInternal()
            this.player = player
            this.session = session
            this.engineState = engineState
            player.addListener(playerListener)
            session.metadataDecorator = ::decorate
        }

    fun detach() = runOnMain { detachInternal() }

    fun setEnabled(on: Boolean) = runOnMain {
        if (enabled == on) return@runOnMain
        enabled = on
        line = null
        publishNow()
    }

    /** 当前曲的当前句；text 为 null 表示此刻无可显示的行（无词 / 纯音乐 / 未到首句） */
    fun setLine(platform: String, id: String, text: String?) = runOnMain {
        if (!enabled) return@runOnMain
        val next = Line(platform, id, text?.trim()?.takeIf { it.isNotEmpty() })
        if (next == line) return@runOnMain
        line = next
        publishThrottled()
    }

    /** 引擎的停止 / 清空 / 出错路径调用：标题是否该显示歌词变了就立即重发 */
    fun refresh() = runOnMain {
        if (enabled && shouldShowInTitle() != showingInTitle) publishNow()
    }

    private fun detachInternal() {
        cancelScheduledPublish()
        player?.removeListener(playerListener)
        session?.metadataDecorator = null
        player = null
        session = null
        engineState = { null }
        showingInTitle = false
    }

    /** 当前原生项此刻的歌词行；开关关着、行不属于当前项或无行时为 null */
    private fun currentText(state: EngineState?): String? {
        if (!enabled || state == null) return null
        val current = line ?: return null
        if (current.platform != state.platform || current.id != state.id) return null
        return current.text
    }

    private fun shouldShowInTitle(): Boolean {
        val state = engineState()
        return state?.playing == true && currentText(state) != null
    }

    private fun decorate(base: MediaMetadata): MediaMetadata {
        if (!enabled) return base
        val state = engineState()
        val text = currentText(state)
        val extras = Bundle(base.extras ?: Bundle.EMPTY).apply {
            putString(KEY_LYRIC_LINE, text.orEmpty())
            putString(KEY_LYRIC_STATUS, if (text != null) STATUS_HAS_LYRIC else STATUS_NO_LYRIC)
        }
        val builder = base.buildUpon().setExtras(extras)
        if (text != null && state?.playing == true) {
            builder.setTitle(text).setArtist(titleWithArtist(base)).setDescription(text)
        }
        return builder.build()
    }

    private fun titleWithArtist(base: MediaMetadata): String =
        listOfNotNull(base.title, base.artist)
            .map { it.toString().trim() }
            .filter { it.isNotEmpty() }
            .joinToString(" - ")

    private fun publishThrottled() {
        if (publishScheduled) return
        val wait = lastPublishAt + MIN_REPUBLISH_INTERVAL_MS - SystemClock.uptimeMillis()
        if (wait <= 0) {
            publishNow()
        } else {
            publishScheduled = true
            mainHandler.postDelayed(throttledPublish, wait)
        }
    }

    private fun cancelScheduledPublish() {
        mainHandler.removeCallbacks(throttledPublish)
        publishScheduled = false
    }

    private fun publishNow() {
        cancelScheduledPublish()
        lastPublishAt = SystemClock.uptimeMillis()
        showingInTitle = shouldShowInTitle()
        session?.republishMediaMetadata()
    }

    private fun runOnMain(block: () -> Unit) {
        if (Looper.myLooper() == Looper.getMainLooper()) block() else mainHandler.post(block)
    }
}
