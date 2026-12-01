package `fun`.upup.musicfree.appWidget

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.StrictMode
import android.util.Log
import `fun`.upup.musicfree.BuildConfig
import `fun`.upup.musicfree.MainActivity
import `fun`.upup.musicfree.audio.AudioEngine
import java.net.URLDecoder
import java.net.URLEncoder
import java.util.concurrent.atomic.AtomicBoolean

/** 小部件按钮；action 字符串是 PendingIntent 的身份，改名会让桌面上已有的按钮失效到下次重画 */
internal enum class WidgetCommand(val action: String, val requestCode: Int) {
    PLAY_PAUSE("fun.upup.musicfree.appWidget.PLAY_PAUSE", 110),
    PREVIOUS("fun.upup.musicfree.appWidget.PREVIOUS", 111),
    NEXT("fun.upup.musicfree.appWidget.NEXT", 112),
    FAVORITE("fun.upup.musicfree.appWidget.FAVORITE", 113),
    ;

    companion object {
        fun fromAction(action: String?): WidgetCommand? = entries.firstOrNull { it.action == action }
    }
}

/**
 * 收藏键所指曲目的身份放在 Intent 的 data 里（musicfree-widget://favorite/<platform>/<id>，两段各自百分号编码）：
 * 不同曲目的收藏键是不同的 PendingIntent，重画成新歌时不会顺带改写桌面上仍显示旧歌那一版按钮的内容
 */
internal object FavoriteTokens {
    private const val PREFIX = "musicfree-widget://favorite/"

    fun encode(key: TrackKey): String = PREFIX + escape(key.platform) + "/" + escape(key.id)

    fun decode(token: String?): TrackKey? {
        if (token == null || !token.startsWith(PREFIX)) return null
        val parts = token.substring(PREFIX.length).split('/')
        if (parts.size != 2) return null
        return runCatching { TrackKey(unescape(parts[0]), unescape(parts[1])) }.getOrNull()
    }

    private fun escape(part: String) = URLEncoder.encode(part, Charsets.UTF_8.name()).replace("+", "%20")

    private fun unescape(part: String) = URLDecoder.decode(part, Charsets.UTF_8.name())
}

/** 正在播放页的应用内入口；JS 的 deepLinkHandler 认这个地址（Manifest 已声明 musicfree://app） */
internal object NowPlayingEntry {
    const val URL = "musicfree://app/now-playing"

    /** 只认正在播放页入口；打开文件等其它 Intent 不归这里管 */
    fun matches(action: String?, data: String?): Boolean = action == Intent.ACTION_VIEW && data == URL
}

internal object WidgetIntents {
    private val NOW_PLAYING_URI: Uri = Uri.parse(NowPlayingEntry.URL)

    private const val RC_OPEN_NOW_PLAYING = 100
    private const val RC_OPEN_APP = 101

    /** 正在播放页入口被点过、尚未被 JS 处理（React 未就绪时系统那次 onNewIntent 会被丢掉），只消费一次 */
    private val nowPlayingRequested = AtomicBoolean(false)

    private const val FLAGS = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT

    fun nowPlayingIntent(ctx: Context): Intent =
        Intent(Intent.ACTION_VIEW, NOW_PLAYING_URI, ctx, MainActivity::class.java)

    fun openNowPlaying(ctx: Context): PendingIntent =
        PendingIntent.getActivity(ctx, RC_OPEN_NOW_PLAYING, nowPlayingIntent(ctx), FLAGS)

    /** 与通知栏点击同一入口：只把 App 带到前台 */
    fun openApp(ctx: Context): PendingIntent =
        PendingIntent.getActivity(ctx, RC_OPEN_APP, Intent(ctx, MainActivity::class.java), FLAGS)

    fun command(ctx: Context, command: WidgetCommand, key: TrackKey?): PendingIntent {
        val intent = Intent(command.action).setClass(ctx, WidgetActionReceiver::class.java)
        if (command == WidgetCommand.FAVORITE && key != null) intent.data = Uri.parse(FavoriteTokens.encode(key))
        return PendingIntent.getBroadcast(ctx, command.requestCode, intent, FLAGS)
    }

    fun isNowPlaying(intent: Intent?): Boolean = NowPlayingEntry.matches(intent?.action, intent?.dataString)

    /** Activity 收到正在播放页入口时记一笔 */
    fun markNowPlayingRequested(intent: Intent?) {
        if (isNowPlaying(intent)) nowPlayingRequested.set(true)
    }

    fun consumeNowPlayingRequest(): Boolean = nowPlayingRequested.getAndSet(false)
}

/**
 * 小部件按钮的落点：播放三连交给 AudioEngine 走与通知栏 / 媒体键相同的命令路径；收藏按 data 里的身份核对后交给 JS
 * 引擎没接上 JS（进程在按钮画好之后被杀、这次是被广播重新拉起）时做不了主：
 * 改为打开 App，并把小部件重画成「按钮都打开 App」的快照态。
 *
 * 从广播里启动 Activity 受后台启动限制（Android 10+）：只有发起方（桌面）可见且授予时放行。
 * AOSP / Pixel 桌面点小部件时放行（API 36 实测，记为 BAL_ALLOW_VISIBLE_WINDOW）；部分第三方桌面不放行。
 * 被拦时 startActivity 不抛异常、只是不启动（debug 构建在 API 36 上由 StrictMode 记日志），
 * 此时小部件已重画成快照态，再点一次就直接是打开 App 的 PendingIntent
 */
class WidgetActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val command = WidgetCommand.fromAction(intent.action) ?: return
        if (AudioEngine.handleWidgetCommand(command, FavoriteTokens.decode(intent.dataString))) return
        PlaybackWidgets.refresh(context)
        if (BuildConfig.DEBUG && Build.VERSION.SDK_INT >= Build.VERSION_CODES.BAKLAVA) {
            StrictMode.setVmPolicy(
                StrictMode.VmPolicy.Builder(StrictMode.getVmPolicy())
                    .detectBlockedBackgroundActivityLaunch()
                    .penaltyLog()
                    .build(),
            )
        }
        try {
            context.startActivity(WidgetIntents.nowPlayingIntent(context).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (e: RuntimeException) {
            Log.w(TAG, "startActivity from widget threw", e)
        }
    }

    private companion object {
        const val TAG = "PlaybackWidgets"
    }
}
