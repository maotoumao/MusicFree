package `fun`.upup.musicfree.debug

import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.media.MediaMetadata
import android.media.browse.MediaBrowser
import android.media.session.MediaController
import android.media.session.PlaybackState
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.annotation.OptIn
import androidx.core.content.ContextCompat
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.session.MediaSession
import androidx.media3.session.SessionToken
import androidx.media3.session.legacy.MediaBrowserCompat
import androidx.media3.session.legacy.MediaControllerCompat
import androidx.media3.session.legacy.MediaMetadataCompat
import com.google.common.util.concurrent.ListenableFuture
import `fun`.upup.musicfree.audio.BrowseAccess
import `fun`.upup.musicfree.audio.MusicFreeAudioService
import java.util.concurrent.atomic.AtomicBoolean
import androidx.media3.session.MediaBrowser as Media3Browser

/**
 * 仅 debug 的验证入口：以三类浏览客户端连本应用的播放服务，列出根与各列表、可选地点播一条或按序号跳曲，
 * 并打印会话元数据（含车机歌词键）；access 模式用构造的控制器身份核对浏览准入。结果打到 logcat，tag = MFProbe
 *
 * adb shell am broadcast -n fun.upup.musicfree/.debug.MediaLibraryProbeReceiver --es mode <mode> [...]
 * - mode：framework（平台 MediaBrowser）| compat（兼容层 MediaBrowserCompat）| media3 | access
 *   | watch（平台与兼容两种客户端同时订阅「我喜欢」，期间每次收到子项都打印，用来看变更通知能否到达）
 * - --es play <mediaId> [--es action prepare|play]：点播（缺省 play）
 * - --el position <毫秒>：media3 点播时带起播位置
 * - --ei skip <queueId>：framework / compat 下发 skipToQueueItem，media3 下发 seekTo(序号, 0)
 * - --ei limit <n>：每个列表打印的条数
 * - --es other <包名>：access 模式额外核对的第三方应用
 */
@OptIn(UnstableApi::class)
class MediaLibraryProbeReceiver : BroadcastReceiver() {

    private class Run(val context: Context, intent: Intent, private val pending: PendingResult) {
        val mode = intent.getStringExtra("mode") ?: "framework"
        val play: String? = intent.getStringExtra("play")
        val action = intent.getStringExtra("action") ?: "play"
        val skip = if (intent.hasExtra("skip")) intent.getIntExtra("skip", -1) else null
        val limit = intent.getIntExtra("limit", 5).coerceAtLeast(1)
        val position = intent.getLongExtra("position", 0L)
        val other: String? = intent.getStringExtra("other")
        val handler = Handler(Looper.getMainLooper())
        private val finished = AtomicBoolean(false)
        private val cleanups = mutableListOf<() -> Unit>()

        init {
            handler.postDelayed({ finish("timeout") }, TIMEOUT_MS)
        }

        fun onCleanup(block: () -> Unit) {
            cleanups += block
        }

        /** 唯一出口：幂等，释放连接后结束广播 */
        fun finish(reason: String = "done") {
            if (!finished.compareAndSet(false, true)) return
            handler.removeCallbacksAndMessages(null)
            cleanups.forEach { runCatching(it) }
            log(reason)
            pending.finish()
        }
    }

    override fun onReceive(context: Context, intent: Intent) {
        val run = Run(context.applicationContext, intent, goAsync())
        when (run.mode) {
            "media3" -> probeMedia3(run)
            "compat" -> probeCompat(run)
            "access" -> probeAccess(run)
            "watch" -> probeWatch(run)
            else -> probeFramework(run)
        }
    }

    private fun component(context: Context) = ComponentName(context, MusicFreeAudioService::class.java)

    private fun probeFramework(run: Run) {
        lateinit var browser: MediaBrowser
        browser = MediaBrowser(run.context, component(run.context), object : MediaBrowser.ConnectionCallback() {
            override fun onConnected() {
                log("framework connected root=${browser.root} extras=${describe(browser.extras)}")
                val controller = MediaController(run.context, browser.sessionToken)
                logPlatform(controller)
                frameworkChildren(browser, browser.root, run.limit) { lists ->
                    if (lists == null) return@frameworkChildren run.finish()
                    frameworkLists(browser, lists, run.limit) {
                        frameworkCommand(run, controller)
                    }
                }
            }

            override fun onConnectionFailed() = run.finish("framework connection failed")
        }, null)
        run.onCleanup { browser.disconnect() }
        browser.connect()
    }

    private fun frameworkChildren(browser: MediaBrowser, parentId: String, limit: Int, then: (List<String>?) -> Unit) {
        browser.subscribe(parentId, object : MediaBrowser.SubscriptionCallback() {
            override fun onChildrenLoaded(parentId: String, children: MutableList<MediaBrowser.MediaItem>) {
                log("framework children of $parentId: ${children.size}")
                children.take(limit).forEach { item ->
                    val d = item.description
                    log("  ${item.mediaId} title=${d.title} subtitle=${d.subtitle} icon=${d.iconUri} browsable=${item.isBrowsable} playable=${item.isPlayable}")
                }
                browser.unsubscribe(parentId)
                then(children.filter { it.isBrowsable }.mapNotNull { it.mediaId })
            }

            override fun onError(parentId: String) {
                log("framework children of $parentId: error")
                browser.unsubscribe(parentId)
                then(null)
            }
        })
    }

    private fun frameworkLists(browser: MediaBrowser, lists: List<String>, limit: Int, then: () -> Unit) {
        val parentId = lists.firstOrNull() ?: return then()
        frameworkChildren(browser, parentId, limit) { frameworkLists(browser, lists.drop(1), limit, then) }
    }

    private fun frameworkCommand(run: Run, controller: MediaController) {
        val controls = controller.transportControls
        when {
            run.play != null -> {
                log("framework ${run.action}FromMediaId ${run.play}")
                if (run.action == "prepare") controls.prepareFromMediaId(run.play, null) else controls.playFromMediaId(run.play, null)
            }
            run.skip != null -> {
                log("framework skipToQueueItem ${run.skip}")
                controls.skipToQueueItem(run.skip.toLong())
            }
            else -> return run.finish()
        }
        run.handler.postDelayed({
            logPlatform(controller)
            run.finish()
        }, SETTLE_MS)
    }

    private fun probeCompat(run: Run) {
        lateinit var browser: MediaBrowserCompat
        browser = MediaBrowserCompat(run.context, component(run.context), object : MediaBrowserCompat.ConnectionCallback() {
            override fun onConnected() {
                log("compat connected root=${browser.root} extras=${describe(browser.extras)}")
                val controller = MediaControllerCompat(run.context, browser.sessionToken)
                logCompat(controller)
                compatChildren(browser, browser.root, run.limit) { lists ->
                    if (lists == null) return@compatChildren run.finish()
                    compatLists(browser, lists, run.limit) {
                        val controls = controller.transportControls
                        when {
                            run.play != null -> {
                                log("compat ${run.action}FromMediaId ${run.play}")
                                if (run.action == "prepare") controls.prepareFromMediaId(run.play, null) else controls.playFromMediaId(run.play, null)
                            }
                            run.skip != null -> {
                                log("compat skipToQueueItem ${run.skip}")
                                controls.skipToQueueItem(run.skip.toLong())
                            }
                            else -> return@compatLists run.finish()
                        }
                        run.handler.postDelayed({
                            logCompat(controller)
                            run.finish()
                        }, SETTLE_MS)
                    }
                }
            }

            override fun onConnectionFailed() = run.finish("compat connection failed")
        }, null)
        run.onCleanup { browser.disconnect() }
        browser.connect()
    }

    private fun compatChildren(browser: MediaBrowserCompat, parentId: String, limit: Int, then: (List<String>?) -> Unit) {
        browser.subscribe(parentId, Bundle(), object : MediaBrowserCompat.SubscriptionCallback() {
            override fun onChildrenLoaded(parentId: String?, children: MutableList<MediaBrowserCompat.MediaItem>?, options: Bundle?) {
                val list = children.orEmpty()
                log("compat children of $parentId: ${list.size}")
                list.take(limit).forEach { item ->
                    val d = item.description
                    log("  ${item.mediaId} title=${d.title} subtitle=${d.subtitle} icon=${d.iconUri} playable=${item.isPlayable}")
                }
                browser.unsubscribe(parentId.orEmpty())
                then(list.filter { it.isBrowsable }.mapNotNull { it.mediaId })
            }

            override fun onError(parentId: String?, options: Bundle?) {
                log("compat children of $parentId: error")
                browser.unsubscribe(parentId.orEmpty())
                then(null)
            }
        })
    }

    private fun compatLists(browser: MediaBrowserCompat, lists: List<String>, limit: Int, then: () -> Unit) {
        val parentId = lists.firstOrNull() ?: return then()
        compatChildren(browser, parentId, limit) { compatLists(browser, lists.drop(1), limit, then) }
    }

    private fun probeMedia3(run: Run) {
        val main = ContextCompat.getMainExecutor(run.context)
        val future = Media3Browser.Builder(run.context, SessionToken(run.context, component(run.context))).buildAsync()
        run.onCleanup { Media3Browser.releaseFuture(future) }
        // 结果回到主线程：只能逐个挂回调，不能在主线程上阻塞取值
        fun <T> ListenableFuture<T>.then(block: (T) -> Unit) = addListener({
            try {
                block(get())
            } catch (e: Exception) {
                run.finish("media3 failed: $e")
            }
        }, main)
        future.addListener({
            val browser = try {
                future.get()
            } catch (e: Exception) {
                return@addListener run.finish("media3 connect failed: $e")
            }
            log(
                "media3 commands seekToMediaItem=${browser.isCommandAvailable(Player.COMMAND_SEEK_TO_MEDIA_ITEM)} " +
                    "changeMediaItems=${browser.isCommandAvailable(Player.COMMAND_CHANGE_MEDIA_ITEMS)} " +
                    "setMediaItem=${browser.isCommandAvailable(Player.COMMAND_SET_MEDIA_ITEM)}",
            )
            browser.getLibraryRoot(null).then { root ->
                log("media3 root=${root.value?.mediaId} code=${root.resultCode} extras=${describe(root.params?.extras)}")
                val rootId = root.value?.mediaId ?: return@then run.finish()
                browser.getChildren(rootId, 0, 100, null).then { lists ->
                    fun next(remaining: List<MediaItem>) {
                        val list = remaining.firstOrNull() ?: return browser.search("x", null).then { search ->
                            log("media3 search code=${search.resultCode}")
                            media3Command(run, browser)
                        }
                        browser.getChildren(list.mediaId, 0, run.limit, null).then { children ->
                            log("media3 children of ${list.mediaId} (${list.mediaMetadata.title}): code=${children.resultCode}")
                            children.value.orEmpty().forEach { item ->
                                val m = item.mediaMetadata
                                log("  ${item.mediaId} title=${m.title} artist=${m.artist} artwork=${m.artworkUri} playable=${m.isPlayable}")
                            }
                            next(remaining.drop(1))
                        }
                    }
                    next(lists.value.orEmpty())
                }
            }
        }, main)
    }

    /** 点播后等到当前项换成另一首（或超时）再读元数据：会话要等 JS 装好两槽才回应 */
    private fun media3Command(run: Run, browser: Media3Browser) {
        val before = browser.mediaMetadata.title
        when {
            run.play != null -> {
                log("media3 setMediaItem ${run.play} then ${run.action}")
                val item = MediaItem.Builder().setMediaId(run.play).build()
                if (run.position > 0) browser.setMediaItem(item, run.position) else browser.setMediaItem(item)
                browser.prepare()
                if (run.action == "play") browser.play()
            }
            run.skip != null -> {
                log("media3 seekTo(${run.skip}, 0)")
                browser.seekTo(run.skip, 0)
            }
            else -> return logMedia3(browser).also { run.finish() }
        }
        val deadline = System.currentTimeMillis() + SETTLE_MS
        val poll = object : Runnable {
            override fun run() {
                val changed = browser.mediaMetadata.title != before
                if (changed || System.currentTimeMillis() >= deadline) {
                    log("media3 settled changed=$changed")
                    logMedia3(browser)
                    run.finish()
                } else {
                    run.handler.postDelayed(this, 200)
                }
            }
        }
        run.handler.postDelayed(poll, 200)
    }

    private fun logMedia3(browser: Media3Browser) {
        val m = browser.mediaMetadata
        log("media3 metadata title=${m.title} artist=${m.artist} playWhenReady=${browser.playWhenReady} state=${browser.playbackState} position=${browser.currentPosition} extras=${describe(m.extras)}")
    }

    private fun probeWatch(run: Run) {
        val parentId = "list/favorite"
        lateinit var framework: MediaBrowser
        framework = MediaBrowser(run.context, component(run.context), object : MediaBrowser.ConnectionCallback() {
            override fun onConnected() {
                framework.subscribe(parentId, object : MediaBrowser.SubscriptionCallback() {
                    override fun onChildrenLoaded(parentId: String, children: MutableList<MediaBrowser.MediaItem>) {
                        log("watch framework loaded ${children.size}")
                    }
                })
            }
        }, null)
        lateinit var compat: MediaBrowserCompat
        compat = MediaBrowserCompat(run.context, component(run.context), object : MediaBrowserCompat.ConnectionCallback() {
            override fun onConnected() {
                compat.subscribe(parentId, Bundle(), object : MediaBrowserCompat.SubscriptionCallback() {
                    override fun onChildrenLoaded(parentId: String?, children: MutableList<MediaBrowserCompat.MediaItem>?, options: Bundle?) {
                        log("watch compat loaded ${children?.size}")
                    }
                })
            }
        }, null)
        run.onCleanup { framework.disconnect() }
        run.onCleanup { compat.disconnect() }
        framework.connect()
        compat.connect()
    }

    /** 用构造的控制器身份核对准入：真实 uid 与包名，信任位与包名核实位按场景给 */
    private fun probeAccess(run: Run) {
        val pm = run.context.packageManager
        fun uidOf(pkg: String): Int? = runCatching { pm.getApplicationInfo(pkg, 0).uid }.getOrNull()
        fun check(label: String, pkg: String, uid: Int?, trusted: Boolean, verified: Boolean) {
            if (uid == null) return log("access $label: $pkg not installed")
            val info = MediaSession.ControllerInfo.createTestOnlyControllerInfo(
                pkg, 0, uid, 0, 0, trusted, Bundle.EMPTY, verified,
            )
            log("access $label: pkg=$pkg uid=$uid trusted=$trusted verified=$verified -> canBrowse=${BrowseAccess.canBrowse(run.context, info)}")
        }
        val gearhead = "com.google.android.projection.gearhead"
        BrowseAccess.signers(pm, gearhead)?.let { (signers, multiple) ->
            log("access gearhead signers multiple=$multiple sha256=${signers.map(BrowseAccess::sha256)}")
        }
        check("android-auto", gearhead, uidOf(gearhead), trusted = false, verified = true)
        check("android-auto-unverified", gearhead, uidOf(gearhead), trusted = false, verified = false)
        check("spoofed-android-auto", gearhead, uidOf("com.android.systemui"), trusted = false, verified = true)
        check("systemui-trusted", "com.android.systemui", uidOf("com.android.systemui"), trusted = true, verified = true)
        check("systemui-untrusted", "com.android.systemui", uidOf("com.android.systemui"), trusted = false, verified = true)
        run.other?.let { pkg ->
            check("third-party-trusted", pkg, uidOf(pkg), trusted = true, verified = true)
            check("third-party", pkg, uidOf(pkg), trusted = false, verified = true)
        }
        check("automotive-media-center", "com.android.car.media", uidOf("com.android.car.media"), trusted = false, verified = true)
        run.finish()
    }

    private fun logPlatform(controller: MediaController) {
        val state = controller.playbackState
        log(
            "platform state=${state?.state} skipToQueueItem=${state?.actions?.and(PlaybackState.ACTION_SKIP_TO_QUEUE_ITEM) != 0L} " +
                "flags=${controller.flags} queue=${controller.queue?.size}",
        )
        logMetadata(controller.metadata)
    }

    private fun logCompat(controller: MediaControllerCompat) {
        val m = controller.metadata
        log(
            "compat state=${controller.playbackState?.state} flags=${controller.flags} " +
                "metadata title=${m?.getString(MediaMetadataCompat.METADATA_KEY_TITLE)} " +
                "LYRICS_LINE=${m?.getString("ucar.media.metadata.LYRICS_LINE")}",
        )
    }

    private fun logMetadata(metadata: MediaMetadata?) {
        if (metadata == null) return log("platform metadata: null")
        log(
            "platform metadata title=${metadata.getString(MediaMetadata.METADATA_KEY_TITLE)} " +
                "artist=${metadata.getString(MediaMetadata.METADATA_KEY_ARTIST)} " +
                "description=${metadata.getString(MediaMetadata.METADATA_KEY_DISPLAY_DESCRIPTION)} " +
                "LYRICS_LINE=${metadata.getString("ucar.media.metadata.LYRICS_LINE")} " +
                "LYRICS_STATUS=${metadata.getString("ucar.media.metadata.LYRICS_STATUS")} " +
                "LYRICS_WHOLE=${metadata.getString("ucar.media.metadata.LYRICS_WHOLE")?.let { "${it.length} chars, ${it.lines().first()}" }}",
        )
    }

    private companion object {
        const val TAG = "MFProbe"
        const val TIMEOUT_MS = 9_000L
        const val SETTLE_MS = 3_000L

        fun log(message: String) {
            Log.i(TAG, message)
        }

        @Suppress("DEPRECATION")
        fun describe(bundle: Bundle?): String =
            bundle?.keySet()?.sorted()?.joinToString(prefix = "{", postfix = "}") { "$it=${bundle.get(it)}" } ?: "null"
    }
}
