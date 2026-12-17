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
 *   当前曲有带时间轴的词时另带整首歌词（行级 LRC），车机据此自己滚动；
 * 会话按 MediaMetadata 判等决定是否重发，而判等对 extras 只看有无、不看内容：
 * - 标题显示歌词时当前句同写 description，换句必然是可见变化；
 * - 开关切换（含无当前句时）靠 extras 有无的变化可见：基准元数据不带 extras（引擎的 MediaItem 只设标题 / 歌手 / 封面），
 *   开着时恒带私有键，关掉即无；
 * - 暂停时只换句（拖动进度）不会重发，私有键停在暂停前那句，恢复播放时随标题一起更新；
 * - 整首歌词变了（加载完成、调偏移）同样不可见：随下一次可见变化（通常是下一次换句）一起发出。
 * 歌词行与整首歌词由 JS 按变化推送并带上曲目身份，只对身份相同的当前原生项生效；换句重发有最小间隔，状态变化立即重发。
 * 全部状态只在主线程读写
 */
@OptIn(UnstableApi::class)
object SessionLyric {

    /** 车机读取的当前句 */
    private const val KEY_LYRIC_LINE = "ucar.media.metadata.LYRICS_LINE"

    /** 车机读取的整首歌词：行级 LRC（`[mm:ss.xx]正文` 每行一条），有它时车机自己按进度滚动 */
    private const val KEY_LYRIC_WHOLE = "ucar.media.metadata.LYRICS_WHOLE"

    /**
     * 整首歌词的长度上限（字符）：元数据每次重发都要整份跨进程发给所有控制端，歌词来自插件、长度不可控；
     * 正常一首歌只有几千字符，超过就不带
     */
    private const val MAX_LYRIC_WHOLE_CHARS = 16_000

    /** 车机读取的歌词状态："0" 有词，其余按无词处理 */
    private const val KEY_LYRIC_STATUS = "ucar.media.metadata.LYRICS_STATUS"
    private const val STATUS_HAS_LYRIC = "0"
    private const val STATUS_NO_LYRIC = "1"

    /** 换句重发的最小间隔：快速换句时只发最后一句 */
    private const val MIN_REPUBLISH_INTERVAL_MS = 300L

    /** 引擎此刻的状态：当前原生项（按 slotId 认定）的身份与是否实际在播 */
    data class EngineState(val platform: String, val id: String, val playing: Boolean)

    private data class Line(val platform: String, val id: String, val text: String?)

    private data class Whole(val platform: String, val id: String, val lrc: String?)

    private val mainHandler = Handler(Looper.getMainLooper())

    private var enabled = false
    private var line: Line? = null
    private var whole: Whole? = null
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
        whole = null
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

    /** 当前曲的整首歌词；lrc 为 null 表示没有带时间轴的词 */
    fun setWholeLyric(platform: String, id: String, lrc: String?) = runOnMain {
        if (!enabled) return@runOnMain
        val next = Whole(platform, id, lrc?.takeIf { it.isNotBlank() && it.length <= MAX_LYRIC_WHOLE_CHARS })
        if (next == whole) return@runOnMain
        whole = next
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

    /** 当前原生项的整首歌词；开关关着、不属于当前项或没有时为 null */
    private fun currentLrc(state: EngineState?): String? {
        if (!enabled || state == null) return null
        val current = whole ?: return null
        if (current.platform != state.platform || current.id != state.id) return null
        return current.lrc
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
            val lrc = currentLrc(state)
            if (lrc != null) putString(KEY_LYRIC_WHOLE, lrc) else remove(KEY_LYRIC_WHOLE)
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
