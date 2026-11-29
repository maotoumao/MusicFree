package `fun`.upup.musicfree.audio

import android.content.Context
import android.os.Bundle
import android.os.SystemClock
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.util.UnstableApi
import androidx.media3.session.LibraryResult
import androidx.media3.session.MediaLibraryService.LibraryParams
import androidx.media3.session.MediaLibraryService.MediaLibrarySession
import androidx.media3.session.MediaSession
import androidx.media3.session.SessionCommand
import androidx.media3.session.SessionCommands
import androidx.media3.session.SessionResult
import com.google.common.collect.ImmutableList
import com.google.common.util.concurrent.FutureCallback
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import com.google.common.util.concurrent.MoreExecutors

/**
 * 媒体库会话回调：控制器准入、通知栏自定义按钮、浏览树与点播。
 * - 自定义按钮全部复用同一条会话命令（按钮标识走 extras），按钮表随播放状态频繁变化时无需重新授权；
 *   服务是 exported 的，任何应用都能连上会话，故该命令只授权给系统通知 controller；
 * - 浏览命令只授权给 [BrowseAccess] 认可的调用方；搜索不开放（不授权即不对外声明支持搜索）；
 * - 其余控制器只多给一条「取根」：旧式浏览客户端能连上、能控制播放，拿到的是不带内容的空根，取子项被拒；
 * - 点播（准备 / 播放某条）只受理可浏览方：转成请求交 JS 装入两槽并保持暂停意图，JS 回报装好（且当前项确是它）才成功返回，
 *   会话随后对播放器执行的设置曲目是空操作，是否出声由请求本身决定（播放请求会再调 play）；加入队列一律拒绝；
 * - 点播失败后的短时间内，紧跟的准备 / 播放不执行（见 [allowsRemotePlayback]）：现代控制器把「设曲目 + 准备 + 播放」
 *   作为三条命令发来，后两条在入队时就已通过命令裁决、排在设曲目之后执行，设曲目失败时不拦就会让此前那首歌接着出声。
 *
 * API 28 以下的兼容层：平台 MediaBrowser 取子项时用的是固定占位身份（不是发起方），在 Media3 里查不到对应控制器，
 * 故这些系统上直接用平台 MediaBrowser 的客户端（无论是否可信）取不到子项、只能看到根；兼容客户端带着真实身份，不受影响。
 * 旧式会话命令（含点播）在这些系统上也拿不到发起方身份（uid 为 -1），见 [canRequestPlay]
 */
@OptIn(UnstableApi::class)
internal class MusicFreeSessionCallback(
    private val context: Context,
    private val onCustomNotificationButton: (String) -> Unit,
) : MediaLibrarySession.Callback {

    override fun onConnect(
        session: MediaSession,
        controller: MediaSession.ControllerInfo,
    ): MediaSession.ConnectionResult {
        val base = if (BrowseAccess.canBrowse(context, controller)) {
            BROWSE_SESSION_COMMANDS
        } else {
            ROOT_ONLY_SESSION_COMMANDS
        }
        val commands = if (session.isMediaNotificationController(controller)) {
            base.buildUpon()
                .add(SessionCommand(CustomNotificationButtons.CUSTOM_ACTION, Bundle.EMPTY))
                .build()
        } else {
            base
        }
        return MediaSession.ConnectionResult.AcceptedResultBuilder(session)
            .setAvailableSessionCommands(commands)
            .build()
    }

    override fun onCustomCommand(
        session: MediaSession,
        controller: MediaSession.ControllerInfo,
        customCommand: SessionCommand,
        args: Bundle,
    ): ListenableFuture<SessionResult> {
        if (customCommand.customAction != CustomNotificationButtons.CUSTOM_ACTION) {
            return Futures.immediateFuture(SessionResult(SessionResult.RESULT_ERROR_NOT_SUPPORTED))
        }
        val button = customCommand.customExtras.getString(CustomNotificationButtons.KEY_BUTTON)
        if (button == null || !CustomNotificationButtons.isKnown(button)) {
            return Futures.immediateFuture(SessionResult(SessionResult.RESULT_ERROR_BAD_VALUE))
        }
        onCustomNotificationButton(button)
        return Futures.immediateFuture(SessionResult(SessionResult.RESULT_SUCCESS))
    }

    /** 系统界面的「最近播放」根用于断电后的播放恢复，本应用不提供，按不支持回绝；非浏览方给不带内容的空根 */
    override fun onGetLibraryRoot(
        session: MediaLibrarySession,
        browser: MediaSession.ControllerInfo,
        params: LibraryParams?,
    ): ListenableFuture<LibraryResult<MediaItem>> {
        if (params?.isRecent == true) {
            return Futures.immediateFuture(LibraryResult.ofError(LibraryResult.RESULT_ERROR_NOT_SUPPORTED))
        }
        val (root, rootParams) = MediaLibraryTree.root()
        if (!BrowseAccess.canBrowse(context, browser)) {
            return Futures.immediateFuture(LibraryResult.ofItem(root, null))
        }
        return Futures.immediateFuture(LibraryResult.ofItem(root, rootParams))
    }

    override fun onGetItem(
        session: MediaLibrarySession,
        browser: MediaSession.ControllerInfo,
        mediaId: String,
    ): ListenableFuture<LibraryResult<MediaItem>> {
        val item = MediaLibraryTree.item(context, mediaId)
            ?: return Futures.immediateFuture(LibraryResult.ofError(LibraryResult.RESULT_ERROR_BAD_VALUE))
        return Futures.immediateFuture(LibraryResult.ofItem(item, null))
    }

    override fun onGetChildren(
        session: MediaLibrarySession,
        browser: MediaSession.ControllerInfo,
        parentId: String,
        page: Int,
        pageSize: Int,
        params: LibraryParams?,
    ): ListenableFuture<LibraryResult<ImmutableList<MediaItem>>> {
        val children = MediaLibraryTree.children(context, parentId, page, pageSize)
            ?: return Futures.immediateFuture(LibraryResult.ofError(LibraryResult.RESULT_ERROR_BAD_VALUE))
        return Futures.immediateFuture(LibraryResult.ofItemList(children, params))
    }

    override fun onSearch(
        session: MediaLibrarySession,
        browser: MediaSession.ControllerInfo,
        query: String,
        params: LibraryParams?,
    ): ListenableFuture<LibraryResult<Void>> = Futures.immediateFuture(LibraryResult.ofVoid())

    override fun onGetSearchResult(
        session: MediaLibrarySession,
        browser: MediaSession.ControllerInfo,
        query: String,
        page: Int,
        pageSize: Int,
        params: LibraryParams?,
    ): ListenableFuture<LibraryResult<ImmutableList<MediaItem>>> =
        Futures.immediateFuture(LibraryResult.ofItemList(ImmutableList.of(), params))

    override fun onSetMediaItems(
        mediaSession: MediaSession,
        controller: MediaSession.ControllerInfo,
        mediaItems: MutableList<MediaItem>,
        startIndex: Int,
        startPositionMs: Long,
    ): ListenableFuture<MediaSession.MediaItemsWithStartPosition> {
        if (!canRequestPlay(controller)) {
            recordFailedPlayRequest(controller)
            return Futures.immediateFailedFuture(SecurityException("controller may not request playback"))
        }
        val target = mediaItems.getOrNull(startIndex) ?: mediaItems.firstOrNull()
        val position = if (startPositionMs != C.TIME_UNSET && startPositionMs > 0) startPositionMs else 0L
        val loaded = MediaLibraryTree.requestPlay(target?.mediaId, position)
        inFlightPlayRequests.getOrPut(controller) { mutableSetOf() } += loaded
        Futures.addCallback(
            loaded,
            object : FutureCallback<Unit> {
                override fun onSuccess(result: Unit) {
                    if (settleInFlight(controller, loaded)) failedPlayRequests.remove(controller)
                    orphanPlayRequests.remove(loaded)
                }

                override fun onFailure(t: Throwable) {
                    if (settleInFlight(controller, loaded)) recordFailedPlayRequest(controller)
                    if (orphanPlayRequests.remove(loaded)) {
                        orphanFailureUntil = SystemClock.uptimeMillis() + FAILED_PLAY_REQUEST_WINDOW_MS
                    }
                }
            },
            MoreExecutors.directExecutor(),
        )
        return Futures.transform(
            loaded,
            { MediaSession.MediaItemsWithStartPosition(mediaItems, startIndex, startPositionMs) },
            MoreExecutors.directExecutor(),
        )
    }

    /**
     * 远程的准备 / 播放此刻能否执行（播放器包装在执行前询问）：点播失败后的窗口内，发起这次点播的控制器被拦。
     * 会话执行排队命令时仍标注发起方，故按控制器拦；通知栏、媒体键等其它控制器不受影响。
     * 唯一的例外是孤儿点播（见 [onDisconnected]）：它失败后的窗口内，执行时不带发起方（controller 为 null）的
     * 准备 / 播放也拦——会话外不带发起方的只有断开的控制器排在点播之后的命令，以及本机桌面小部件按钮
     * （后者经包装播放器的 runLocalCommand 豁免，不到这里）；没有孤儿点播失败时 null 一律放行。
     * 窗口过期或该控制器点播成功即放行；须在主线程调用
     */
    fun allowsRemotePlayback(controller: MediaSession.ControllerInfo?): Boolean {
        val now = SystemClock.uptimeMillis()
        failedPlayRequests.values.removeAll { it <= now }
        if (controller == null) return now >= orphanFailureUntil
        return controller !in failedPlayRequests
    }

    /**
     * 控制器断开：清掉它的拦截记录，在途点播转为孤儿点播——断开后它排在点播之后的准备 / 播放
     * 仍会执行、但不再标注发起方，孤儿点播失败时据此拦截
     */
    override fun onDisconnected(session: MediaSession, controller: MediaSession.ControllerInfo) {
        failedPlayRequests.remove(controller)
        val inFlight = inFlightPlayRequests.remove(controller) ?: return
        if (controller.controllerVersion != MediaSession.ControllerInfo.LEGACY_CONTROLLER_VERSION) {
            orphanPlayRequests += inFlight
        }
    }

    /**
     * 只登记现代（Media3）控制器：它们把「设曲目 + 准备 + 播放」作为三条命令发来；
     * 旧式的「从 mediaId 播放」失败时 Media3 本就不会再调准备 / 播放
     */
    private fun recordFailedPlayRequest(controller: MediaSession.ControllerInfo) {
        if (controller.controllerVersion == MediaSession.ControllerInfo.LEGACY_CONTROLLER_VERSION) return
        failedPlayRequests[controller] = SystemClock.uptimeMillis() + FAILED_PLAY_REQUEST_WINDOW_MS
    }

    /** 把这次点播从控制器的在途集合里取出；已被断开结算过则返回 false */
    private fun settleInFlight(controller: MediaSession.ControllerInfo, request: ListenableFuture<Unit>): Boolean {
        val requests = inFlightPlayRequests[controller] ?: return false
        if (!requests.remove(request)) return false
        if (requests.isEmpty()) inFlightPlayRequests.remove(controller)
        return true
    }

    /**
     * 点播要求可浏览。Android 8.1 及以下，旧式会话命令拿不到发起方身份（uid 为 -1），无法判定是否可信，一律拒绝：
     * 这些系统上车机能浏览、但无法点播
     */
    private fun canRequestPlay(controller: MediaSession.ControllerInfo): Boolean =
        BrowseAccess.canBrowse(context, controller)

    override fun onAddMediaItems(
        mediaSession: MediaSession,
        controller: MediaSession.ControllerInfo,
        mediaItems: MutableList<MediaItem>,
    ): ListenableFuture<MutableList<MediaItem>> =
        Futures.immediateFailedFuture(UnsupportedOperationException(QUEUE_OWNED_BY_JS))

    /** 控制器 → 最近一次点播失败后拦截准备 / 播放的截止时刻（uptime）；只在主线程读写 */
    private val failedPlayRequests = HashMap<MediaSession.ControllerInfo, Long>()

    /** 发起方已断开、尚未结算的点播；只在主线程读写 */
    private val orphanPlayRequests = mutableSetOf<ListenableFuture<Unit>>()

    /** 孤儿点播失败后拦截无发起方准备 / 播放的截止时刻（uptime） */
    private var orphanFailureUntil = 0L

    /** 控制器 → 尚未结算的点播；只在主线程读写 */
    private val inFlightPlayRequests = HashMap<MediaSession.ControllerInfo, MutableSet<ListenableFuture<Unit>>>()

    private companion object {
        const val QUEUE_OWNED_BY_JS = "queue is owned by JS"
        const val FAILED_PLAY_REQUEST_WINDOW_MS = 3_000L

        val BROWSE_SESSION_COMMANDS: SessionCommands =
            MediaSession.ConnectionResult.DEFAULT_SESSION_AND_LIBRARY_COMMANDS.buildUpon()
                .remove(SessionCommand.COMMAND_CODE_LIBRARY_SEARCH)
                .remove(SessionCommand.COMMAND_CODE_LIBRARY_GET_SEARCH_RESULT)
                .build()

        val ROOT_ONLY_SESSION_COMMANDS: SessionCommands =
            MediaSession.ConnectionResult.DEFAULT_SESSION_COMMANDS.buildUpon()
                .add(SessionCommand.COMMAND_CODE_LIBRARY_GET_LIBRARY_ROOT)
                .build()
    }
}
