package `fun`.upup.musicfree.audio

import android.content.Context
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import androidx.annotation.OptIn
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.util.UnstableApi
import androidx.media3.session.MediaConstants
import androidx.media3.session.MediaLibraryService.LibraryParams
import com.google.common.util.concurrent.ListenableFuture
import com.google.common.util.concurrent.SettableFuture
import `fun`.upup.musicfree.R
import java.util.concurrent.TimeoutException

/**
 * 系统 / 车机浏览树：根下固定三个列表（正在播放 / 我喜欢 / 最近播放），曲目来自 JS 推来的内存快照。
 * 列表在当前接管的 JS 推来首份快照之前只给一条不可播放的提示（冷启动、JS 未就绪），不尝试脱离 JS 解析音源；
 * JS 先订阅点播请求再推快照，故首份快照到达即点播通道已就绪。
 * 曲目 mediaId 带上所属列表与 JS 的 mediaKey，点播时原样交还 JS 定位条目，JS 装好两槽后回报结果。
 * 全部状态只在主线程读写（Media3 会话回调同在主线程）
 */
@OptIn(UnstableApi::class)
object MediaLibraryTree {

    /** JS 推来的一条曲目：key 是 JS 的 mediaKey，原生不解析 */
    data class Entry(
        val key: String,
        val title: String,
        val artist: String?,
        val album: String?,
        val durationMs: Long?,
        val artwork: String?,
    )

    /** 控制器请求从某列表的某条开始；JS 须在截止时刻前以 requestId 回报装入结果 */
    data class PlayRequest(
        val requestId: Int,
        val listId: String,
        val key: String,
        /** 截止时刻（设备墙钟毫秒）：原生在同一时长后按超时处理，JS 以它判定请求是否仍有效 */
        val deadlineMs: Long,
        /** 起播位置；0 = 从头 */
        val startPositionMs: Long,
    )

    /** mediaId 解出的节点 */
    sealed interface Node {
        data object Root : Node
        data class ListNode(val listId: String) : Node
        data class Item(val listId: String, val key: String) : Node
        data object NotReadyHint : Node
    }

    const val LIST_QUEUE = "queue"
    const val LIST_FAVORITE = "favorite"
    const val LIST_HISTORY = "history"
    private val LIST_IDS = listOf(LIST_QUEUE, LIST_FAVORITE, LIST_HISTORY)

    /** 每个列表最多暴露的条数，JS 侧按同一上限截取 */
    const val MAX_ENTRIES = 200

    private const val ROOT_ID = "root"
    private const val LIST_PREFIX = "list/"
    private const val ITEM_PREFIX = "item/"
    private const val NOT_READY_HINT_ID = "hint/notReady"

    /** 点播等 JS 装好两槽的上限；超时按失败回给控制器 */
    private const val PLAY_REQUEST_TIMEOUT_MS = 5_000L

    private val mainHandler = Handler(Looper.getMainLooper())

    /** 当前接管者推来的快照；某列表没有条目 = 尚未收到它的首份快照，给提示条目 */
    private var lists: Map<String, List<Entry>> = emptyMap()

    /** 当前接管的 JS 模块 */
    private var owner: Any? = null
    private var playRequestHandler: ((PlayRequest) -> Unit)? = null
    private var playRequestCancelHandler: ((Int) -> Unit)? = null
    private val pendingPlayRequests = HashMap<Int, SettableFuture<Unit>>()
    private var nextPlayRequestId = 0

    fun parse(mediaId: String): Node? = when {
        mediaId == ROOT_ID -> Node.Root
        mediaId == NOT_READY_HINT_ID -> Node.NotReadyHint
        mediaId.startsWith(LIST_PREFIX) ->
            mediaId.removePrefix(LIST_PREFIX).takeIf { it in LIST_IDS }?.let { Node.ListNode(it) }
        mediaId.startsWith(ITEM_PREFIX) -> {
            val rest = mediaId.removePrefix(ITEM_PREFIX)
            val slash = rest.indexOf('/')
            if (slash <= 0) {
                null
            } else {
                val listId = rest.substring(0, slash)
                val key = rest.substring(slash + 1)
                if (listId in LIST_IDS && key.isNotEmpty()) Node.Item(listId, key) else null
            }
        }
        else -> null
    }

    private fun listNodeId(listId: String) = "$LIST_PREFIX$listId"

    private fun itemId(listId: String, key: String) = "$ITEM_PREFIX$listId/$key"

    /**
     * JS 模块接管：之后的快照与点播请求都归它；新的接管顶替旧的，上一个接管者的快照与在途点播作废。
     * [onPlayRequestCancel] 收到原生放弃的点播号（超时 / 引擎停止或清空 / 接管者切换）
     */
    fun attach(owner: Any, onPlayRequest: (PlayRequest) -> Unit, onPlayRequestCancel: (Int) -> Unit) = runOnMain {
        resetOwner(owner, onPlayRequest, onPlayRequestCancel)
    }

    /** JS 模块失效：只认当前接管者 */
    fun detach(owner: Any) = runOnMain {
        if (this.owner === owner) resetOwner(null, null, null)
    }

    private fun resetOwner(
        owner: Any?,
        onPlayRequest: ((PlayRequest) -> Unit)?,
        onPlayRequestCancel: ((Int) -> Unit)?,
    ) {
        // 顺序要紧：作废点播会同步走 Media3 的回调链，同一控制器排队的下一次点播可能当场重入 requestPlay。
        // 故先取出待作废的点播与旧接管者的取消回调，再切换接管者、清空快照，最后才作废：
        // 重入的点播因没有快照立即失败，不会发给正在失效的旧 JS；取消通知仍发给发起它们的旧接管者
        val pending = takePendingPlayRequests()
        val previousCancelHandler = playRequestCancelHandler
        this.owner = owner
        playRequestHandler = onPlayRequest
        playRequestCancelHandler = onPlayRequestCancel
        val hadLists = lists.isNotEmpty()
        lists = emptyMap()
        failPlayRequests(pending, previousCancelHandler)
        if (hadLists) notifyAllListsChanged()
    }

    /** 内容与已有快照相同则不通知浏览方 */
    fun setList(owner: Any, listId: String, entries: List<Entry>) = runOnMain {
        if (this.owner !== owner || listId !in LIST_IDS) return@runOnMain
        val next = entries.take(MAX_ENTRIES)
        if (lists[listId] == next) return@runOnMain
        lists = lists + (listId to next)
        notifyChildrenChanged(listNodeId(listId))
    }

    /**
     * JS 回报某次点播：slotId 为本次装入当前槽的 occurrence 号（0 = 未装入）。
     * 被超时、引擎停止 / 清空或接管者切换取消的点播已不在登记里，晚到的回报一律丢弃。
     * 当前原生项确是它才算成功；超时后晚到的回报被丢弃，此时曲目已装入但保持暂停，不补播放
     * （JS 在有效期内才会产生副作用，正常只有「判定有效之后、原生应用之前」恰好超时才会落到这里）
     */
    fun completePlayRequest(owner: Any, requestId: Int, slotId: Long) = runOnMain {
        if (this.owner !== owner) return@runOnMain
        val future = pendingPlayRequests.remove(requestId) ?: return@runOnMain
        if (slotId > 0 && AudioEngine.currentSlotId() == slotId) {
            future.set(Unit)
        } else {
            future.setException(IllegalStateException("play request not loaded"))
        }
    }

    /** 根节点及其浏览参数：列表与曲目都按列表样式展示 */
    fun root(): Pair<MediaItem, LibraryParams> {
        val extras = Bundle().apply {
            putInt(
                MediaConstants.EXTRAS_KEY_CONTENT_STYLE_BROWSABLE,
                MediaConstants.EXTRAS_VALUE_CONTENT_STYLE_LIST_ITEM,
            )
            putInt(
                MediaConstants.EXTRAS_KEY_CONTENT_STYLE_PLAYABLE,
                MediaConstants.EXTRAS_VALUE_CONTENT_STYLE_LIST_ITEM,
            )
        }
        val item = MediaItem.Builder()
            .setMediaId(ROOT_ID)
            .setMediaMetadata(
                MediaMetadata.Builder()
                    .setIsBrowsable(true)
                    .setIsPlayable(false)
                    .setMediaType(MediaMetadata.MEDIA_TYPE_FOLDER_MIXED)
                    .build(),
            )
            .build()
        return item to LibraryParams.Builder().setExtras(extras).build()
    }

    fun item(context: Context, mediaId: String): MediaItem? = when (val node = parse(mediaId)) {
        Node.Root -> root().first
        is Node.ListNode -> listItem(context, node.listId)
        is Node.Item -> lists[node.listId]?.firstOrNull { it.key == node.key }?.let { entryItem(node.listId, it) }
        Node.NotReadyHint -> notReadyHint(context)
        null -> null
    }

    /** 先分页再构造条目；page < 0 或 pageSize <= 0 视为不分页 */
    fun children(context: Context, parentId: String, page: Int, pageSize: Int): List<MediaItem>? =
        when (val node = parse(parentId)) {
            Node.Root -> pageOf(LIST_IDS, page, pageSize).map { listItem(context, it) }
            is Node.ListNode -> {
                val entries = lists[node.listId]
                if (entries == null) {
                    pageOf(listOf(Unit), page, pageSize).map { notReadyHint(context) }
                } else {
                    pageOf(entries, page, pageSize).map { entryItem(node.listId, it) }
                }
            }
            else -> null
        }

    /**
     * 控制器点播：只受理当前快照里存在的曲目，交给 JS 装入两槽；JS 回报装好时 future 完成，
     * 未接管 / 条目不存在立即失败，超时按失败
     */
    fun requestPlay(mediaId: String?, startPositionMs: Long): ListenableFuture<Unit> {
        val node = mediaId?.let(::parse) as? Node.Item
        val handler = playRequestHandler
        if (node == null || handler == null || lists[node.listId]?.none { it.key == node.key } != false) {
            return SettableFuture.create<Unit>().apply { setException(IllegalArgumentException("not playable: $mediaId")) }
        }
        nextPlayRequestId = if (nextPlayRequestId == Int.MAX_VALUE) 1 else nextPlayRequestId + 1
        val requestId = nextPlayRequestId
        val future = SettableFuture.create<Unit>()
        pendingPlayRequests[requestId] = future
        mainHandler.postDelayed({
            pendingPlayRequests.remove(requestId)?.let { timedOut ->
                timedOut.setException(TimeoutException("play request timed out"))
                notifyCancelled(requestId)
            }
        }, PLAY_REQUEST_TIMEOUT_MS)
        val deadlineMs = System.currentTimeMillis() + PLAY_REQUEST_TIMEOUT_MS
        handler(PlayRequest(requestId, node.listId, node.key, deadlineMs, startPositionMs.coerceAtLeast(0)))
        return future
    }

    /** 引擎停止 / 清空时调用：在途点播一律失败，免得停止之后迟到的成功又让控制器开播 */
    fun cancelPendingPlayRequests() = runOnMain { failPendingPlayRequests() }

    private fun failPendingPlayRequests() {
        failPlayRequests(takePendingPlayRequests(), playRequestCancelHandler)
    }

    /** 先整体取出再逐个作废：作废时的回调链可能重入 requestPlay 登记新点播，新点播不受这一批影响 */
    private fun takePendingPlayRequests(): Map<Int, SettableFuture<Unit>> {
        val pending = pendingPlayRequests.toMap()
        pendingPlayRequests.clear()
        return pending
    }

    private fun failPlayRequests(pending: Map<Int, SettableFuture<Unit>>, cancelHandler: ((Int) -> Unit)?) {
        pending.forEach { (requestId, future) ->
            future.setException(IllegalStateException("play request cancelled"))
            notifyCancelled(requestId, cancelHandler)
        }
    }

    /** 告诉 JS 这次点播已放弃，尚未生效的部分不再产生副作用；接管者已失效时通知失败也无妨 */
    private fun notifyCancelled(requestId: Int, handler: ((Int) -> Unit)? = playRequestCancelHandler) {
        handler ?: return
        runCatching { handler(requestId) }
    }

    private fun <T> pageOf(items: List<T>, page: Int, pageSize: Int): List<T> {
        if (page < 0 || pageSize <= 0) return items
        val from = page.toLong() * pageSize
        if (from >= items.size) return emptyList()
        return items.subList(from.toInt(), minOf(items.size.toLong(), from + pageSize).toInt())
    }

    private fun listItem(context: Context, listId: String): MediaItem {
        val title = when (listId) {
            LIST_QUEUE -> R.string.media_library_queue
            LIST_FAVORITE -> R.string.media_library_favorite
            else -> R.string.media_library_history
        }
        return MediaItem.Builder()
            .setMediaId(listNodeId(listId))
            .setMediaMetadata(
                MediaMetadata.Builder()
                    .setTitle(context.getString(title))
                    .setIsBrowsable(true)
                    .setIsPlayable(false)
                    .setMediaType(MediaMetadata.MEDIA_TYPE_PLAYLIST)
                    .build(),
            )
            .build()
    }

    private fun entryItem(listId: String, entry: Entry): MediaItem =
        MediaItem.Builder()
            .setMediaId(itemId(listId, entry.key))
            .setMediaMetadata(
                MediaMetadata.Builder()
                    .setTitle(entry.title)
                    .setArtist(entry.artist)
                    .setAlbumTitle(entry.album)
                    .setDurationMs(entry.durationMs)
                    .apply { browsableArtworkUri(entry.artwork)?.let(::setArtworkUri) }
                    .setIsBrowsable(false)
                    .setIsPlayable(true)
                    .setMediaType(MediaMetadata.MEDIA_TYPE_MUSIC)
                    .build(),
            )
            .build()

    private fun notReadyHint(context: Context): MediaItem =
        MediaItem.Builder()
            .setMediaId(NOT_READY_HINT_ID)
            .setMediaMetadata(
                MediaMetadata.Builder()
                    .setTitle(context.getString(R.string.media_library_not_ready_title))
                    .setSubtitle(context.getString(R.string.media_library_not_ready_subtitle))
                    .setIsBrowsable(false)
                    .setIsPlayable(false)
                    .build(),
            )
            .build()

    /**
     * 浏览方在别的进程里自己加载封面，只认它能读到的地址：content:// 与 android.resource://。
     * 远程 http(s) 车机不加载；file:// 与应用私有缓存跨进程读不到，一并不给
     */
    private fun browsableArtworkUri(artwork: String?): Uri? {
        if (artwork.isNullOrBlank()) return null
        val uri = Uri.parse(artwork)
        return uri.takeIf { it.scheme == "content" || it.scheme == "android.resource" }
    }

    private fun notifyAllListsChanged() {
        LIST_IDS.forEach { notifyChildrenChanged(listNodeId(it)) }
    }

    /**
     * Media3 按控制器逐个通知，兼容层只把它转给兼容客户端（MediaBrowserCompat / Media3）：
     * 直接用平台 MediaBrowser 的客户端收不到变更通知，要重新订阅才看到新列表
     */
    private fun notifyChildrenChanged(parentId: String) {
        val session = AudioEngine.mediaSession ?: return
        val count = when (val node = parse(parentId)) {
            is Node.ListNode -> lists[node.listId]?.size ?: 1
            else -> return
        }
        session.notifyChildrenChanged(parentId, count, null)
    }

    private fun runOnMain(block: () -> Unit) {
        if (Looper.myLooper() == Looper.getMainLooper()) block() else mainHandler.post(block)
    }
}
