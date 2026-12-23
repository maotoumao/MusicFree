package `fun`.upup.musicfree.appWidget

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.graphics.Bitmap
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.annotation.OptIn
import androidx.core.content.ContextCompat
import androidx.media3.common.C
import androidx.media3.common.Player
import androidx.media3.common.util.BitmapLoader
import androidx.media3.common.util.UnstableApi
import androidx.media3.common.util.Util
import androidx.media3.datasource.DataSourceBitmapLoader
import com.google.common.util.concurrent.ListenableFuture
import com.google.common.util.concurrent.MoreExecutors
import `fun`.upup.musicfree.audio.AudioEngine
import java.util.EnumSet
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger

/**
 * 桌面小部件的状态汇总与刷新调度（主线程）
 * 曲目 / 播放态 / 进度 / 封面取自播放器；收藏态与歌词卡两行由 JS 带曲目身份推送，按身份存进小表，
 * 渲染时按所显示那一代的身份取用（等新一代封面期间，旧一代照旧用自己的两行）；没有小部件实例时什么都不做
 *
 * 切歌不跳变：「文字 + 封面 + 取色」作为一代（同一次 load 的 slotId）整体提交。
 * 新一代的封面就绪（或确认没有封面）才提交；1.5 秒还没就绪就先用默认封面提交。等待期间仍显示上一代，
 * 播放态等与曲目无关的状态照常刷新。同一次切歌连发的事件在短窗口内合并成一次推送
 */
@OptIn(UnstableApi::class)
internal object PlaybackWidgets {

    /** 加工好的封面：raw 给 2×2（低版本按实例宽高再裁圆角）、4×2 大封面与落盘，thumb 给其余小封面 */
    class CoverImages(val raw: Bitmap, val thumb: Bitmap, val tint: Int?)

    /**
     * 已提交的一代内容；key 为 null 表示来自磁盘快照：快照的代次是上个进程的槽号，可能与本进程撞号，
     * 只作新一代就绪前的回退，不参与同代判定
     */
    private data class Frame(
        val generation: Long,
        val key: TrackKey?,
        val track: WidgetTrack,
        val coverKey: String?,
        val cover: CoverImages?,
        /** 快照里记下的收藏态；有对得上身份的实时收藏态时以实时为准 */
        val savedFavorite: Boolean,
    )

    /** 正在等封面的新一代 */
    private class Pending(val generation: Long, val key: TrackKey, val startedMs: Long) {
        var coverKey: String? = null
        var cover: CoverImages? = null
        var settled = false

        /** 首次看到播放器就绪且仍无封面来源的时刻；无图宽限从这里起算 */
        var readyAtMs: Long? = null
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private val io: ExecutorService = Executors.newSingleThreadExecutor()

    private var appContext: Context? = null
    private var store: WidgetStore? = null
    private var player: Player? = null

    /** 各种小部件的实例 id；provider 回调（增删 / 恢复）时作废重查 */
    private var widgetIds: Map<WidgetKind, IntArray>? = null

    private var frame: Frame? = null
    private var pending: Pending? = null
    private var snapshotRead = false

    /** 同一代里封面来源变了（如补上了封面地址）：后台加载，期间沿用旧封面 */
    private var sameGenerationLoadKey: String? = null

    /** 清空队列时递增；排队中的旧快照写入看到代号变了就放弃 */
    private val snapshotEpoch = AtomicInteger()
    private var persistedSignature: Any? = null

    private val favorites = TrackTable<Boolean>(MAX_FAVORITE_ENTRIES)
    private val lyrics = TrackTable<Pair<String, String>>(MAX_LYRIC_ENTRIES)
    private var favoriteRequestListener: ((TrackKey) -> Unit)? = null

    private var lyricPresenceListener: ((Boolean) -> Unit)? = null
    private var lyricWidgetPresent: Boolean? = null

    /** 每种小部件上一次成功下发的内容；相同就不再走 IPC（桌面重新套用 RemoteViews 并不便宜） */
    private val lastRendered = HashMap<WidgetKind, Any>()

    /** 进入缓冲的时刻；短暂的缓冲不换播放键，免得网络抖动时转圈闪烁 */
    private var bufferingSinceMs: Long? = null

    private val pendingKinds: EnumSet<WidgetKind> = EnumSet.noneOf(WidgetKind::class.java)
    private var flushPosted = false
    private val flushRunnable = Runnable {
        flushPosted = false
        flush()
    }
    private val coverTimeout = Runnable { requestUpdate() }
    private var progressTickPosted = false
    private val progressTick = Runnable {
        progressTickPosted = false
        progressDue = true
        requestUpdate(EnumSet.of(WidgetKind.STANDARD))
    }

    /**
     * 进度条显示的千分比只在「该重新取样」时更新：定时拍、换代、跳转、播放 / 暂停切换
     * 网络抖动反复进出缓冲时，别的刷新不顺带推进度，免得 4×2 每秒重发一次
     */
    private var shownProgressPermille = 0
    private var shownProgressGeneration: Long? = null
    private var progressDue = true

    private val coverRetry = CoverRetry()

    /**
     * 封面重试用的加载器：不经会话那层「最近一次同一地址」的缓存；用自己的线程，
     * 慢的重试不会排在新歌封面（含通知栏的）前面
     */
    private var freshLoader: BitmapLoader? = null
    /** 小部件自己发起的重试；换代或清空队列时取消，免得过期请求排在新一代前面（无实例时不取消：本代的重试次数已用掉，取消后实例恢复就补不回图） */
    private var retryFuture: ListenableFuture<*>? = null

    private val playerListener = object : Player.Listener {
        override fun onEvents(player: Player, events: Player.Events) {
            val newGeneration = events.contains(Player.EVENT_MEDIA_ITEM_TRANSITION) && onTransition()
            if (events.containsAny(*PROGRESS_RESAMPLE_EVENTS)) progressDue = true
            if (events.contains(Player.EVENT_MEDIA_METADATA_CHANGED) && !newGeneration) coverRetry.noteMetadataChanged()
            if (events.containsAny(*RENDER_EVENTS)) requestUpdate()
        }
    }

    fun init(context: Context) {
        if (appContext != null) return
        appContext = context.applicationContext
        store = WidgetStore(context.applicationContext)
    }

    /**
     * 引擎建好会话后挂上底层播放器（与会话同源，但不经会话包装：车机歌词会改写会话对外元数据并逐句重发，
     * 小部件要的是歌曲本身的元数据，不随之重画）
     */
    fun attachPlayer(context: Context, enginePlayer: Player) {
        init(context)
        player?.removeListener(playerListener)
        player = enginePlayer
        enginePlayer.addListener(playerListener)
        requestUpdate()
    }

    fun detachPlayer() {
        player?.removeListener(playerListener)
        player = null
        pending = null
        requestUpdate()
    }

    fun onFavorite(key: TrackKey, favorited: Boolean) {
        if (favorites[key] == favorited) return
        favorites.put(key, favorited, keep = protectedKeys())
        requestUpdate()
    }

    fun onLyricLines(key: TrackKey, current: String, next: String) {
        val lines = current to next
        if (lyrics[key] == lines) return
        lyrics.put(key, lines, keep = protectedKeys())
        requestUpdate(EnumSet.of(WidgetKind.LYRIC))
    }

    /** 小部件收藏键：身份已由引擎核对过，交给 JS 在实际写入前再核一次；没有接收方返回 false */
    fun requestFavoriteToggle(key: TrackKey): Boolean {
        val listener = favoriteRequestListener ?: return false
        listener(key)
        return true
    }

    fun setFavoriteRequestListener(listener: ((TrackKey) -> Unit)?) {
        favoriteRequestListener = listener
    }

    /** 显示中与等待中的两代：按身份存的小表不淘汰它们 */
    private fun protectedKeys(): Set<TrackKey> = setOfNotNull(frame?.key, pending?.key)

    /** 换了当前项：立即换代开始等封面（不等合并窗口）；只丢掉既不在显示、也不在等待的歌的歌词 */
    private fun onTransition(): Boolean {
        val slot = AudioEngine.currentSlot()
        val key = slot?.let { TrackKey(it.platform, it.id) }
        val newGeneration = slot != null && key != null &&
            !FrameRules.continues(frame?.key, frame?.generation, key, slot.slotId)
        if (newGeneration) beginGeneration(slot!!.slotId, key!!)
        lyrics.retainOnly(protectedKeys() + setOfNotNull(key))
        return newGeneration
    }

    /** 队列清空 = 没有当前曲：内存与磁盘上的快照立即作废，补一次重画回到空状态 */
    fun onQueueCleared() {
        frame = null
        pending = null
        cancelRetry()
        snapshotRead = true
        persistedSignature = null
        lyrics.clear()
        val epoch = snapshotEpoch.incrementAndGet()
        val s = store
        // 索引同步删（几十字节）：返回前磁盘快照已失效，进程随后被杀也不会复现；封面图后台删
        s?.invalidateSnapshot()
        io.execute { if (snapshotEpoch.get() == epoch) s?.deleteCovers() }
        lastRendered.clear()
        requestUpdate()
    }

    /** JS 接上 / 断开引擎：按钮在「直接控制」与「打开 App」之间切换 */
    fun onControllerChanged() = requestUpdate()

    /** provider 回调：实例集合可能变了，立刻重查并同步重画（广播返回后进程可能被回收） */
    fun onWidgetsChanged(context: Context) {
        init(context)
        widgetIds = null
        lastRendered.clear()
        pendingKinds.addAll(WidgetKind.entries)
        flush()
    }

    fun onWidgetResized(context: Context, kind: WidgetKind) {
        init(context)
        lastRendered.remove(kind)
        requestUpdate(EnumSet.of(kind))
    }

    fun setBackgroundStyle(context: Context, style: WidgetBackgroundStyle) {
        init(context)
        store?.backgroundStyle = style
        lastRendered.clear()
        requestUpdate()
    }

    fun backgroundStyle(context: Context): WidgetBackgroundStyle {
        init(context)
        return store?.backgroundStyle ?: WidgetBackgroundStyle.SYSTEM
    }

    fun setBackgroundOpacity(context: Context, percent: Int) {
        init(context)
        store?.backgroundOpacity = percent
        lastRendered.clear()
        requestUpdate()
    }

    fun backgroundOpacity(context: Context): Int {
        init(context)
        return store?.backgroundOpacity ?: WidgetBackgroundOpacity.MAX
    }

    /** 桌面上有没有歌词卡；JS 据此决定推不推歌词 */
    fun hasLyricWidget(context: Context): Boolean {
        init(context)
        val ids = widgetIds ?: queryWidgetIds(context).also { widgetIds = it }
        return ids[WidgetKind.LYRIC]?.isNotEmpty() == true
    }

    fun setLyricPresenceListener(listener: ((Boolean) -> Unit)?) {
        lyricPresenceListener = listener
    }

    /** 进程启动 / 系统配置（深浅色、语言、字号）变化后重画一遍 */
    fun refresh(context: Context) {
        init(context)
        lastRendered.clear()
        requestUpdate()
    }

    fun requestUpdate(kinds: Set<WidgetKind> = EnumSet.allOf(WidgetKind::class.java)) {
        if (Looper.myLooper() != Looper.getMainLooper()) {
            mainHandler.post { requestUpdate(kinds) }
            return
        }
        pendingKinds.addAll(kinds)
        if (flushPosted) return
        flushPosted = true
        // 切歌时元数据 / 状态 / 时间线 / 收藏态会在几十毫秒内陆续到达，合并成一次重画
        mainHandler.postDelayed(flushRunnable, COALESCE_MS)
    }

    private fun flush() {
        val ctx = appContext ?: return
        val ids = widgetIds ?: queryWidgetIds(ctx).also { widgetIds = it }
        notifyLyricPresence(ids)
        if (ids.values.all { it.isEmpty() }) {
            pendingKinds.clear()
            stopProgressTick()
            return
        }
        val kinds = pendingKinds.filter { ids[it]?.isNotEmpty() == true }
        pendingKinds.clear()
        if (kinds.isEmpty()) return

        val p = player
        val slot = AudioEngine.currentSlot()
        val live = p != null && p.currentMediaItem != null && slot != null
        val shown: Frame? = if (live) advanceFrame(ctx, p!!, slot!!) else frame ?: snapshotFrame()
        // 播放器里有当前曲、但新一代还没就绪且之前什么都没画过：先不画，留着桌面上原有的内容
        if (live && shown == null) return

        val state = stateOf(shown, if (live) p else null)
        persist(shown, state)
        val style = store?.backgroundStyle ?: WidgetBackgroundStyle.SYSTEM
        val cover = shown?.cover
        val opacity = store?.backgroundOpacity ?: WidgetBackgroundOpacity.MAX
        val palette = WidgetPalette.of(style, cover?.tint, hasCover = cover != null, opacityPercent = opacity)
        // 等新一代封面期间仍显示旧一代：进度也停在旧一代，换代提交后再取样
        val waitingNewGeneration = live && pending != null
        val presentation = WidgetPresenter.present(withBufferingGrace(state)).let { p ->
            if (!waitingNewGeneration && (progressDue || shownProgressGeneration != shown?.generation)) {
                progressDue = false
                shownProgressGeneration = shown?.generation
                shownProgressPermille = p.progressPermille
            }
            p.copy(progressPermille = shownProgressPermille)
        }
        val renderer = WidgetRenderer(ctx)
        val manager = AppWidgetManager.getInstance(ctx)
        for (kind in kinds) {
            val renderKey = renderKey(kind, presentation, state.controllable, cover, palette, shown?.key)
            if (lastRendered[kind] == renderKey) continue
            val delivered = renderer.update(
                manager, kind, ids.getValue(kind), presentation, state.controllable, cover, palette, shown?.key,
            )
            // 只在真正送达后记账：失败了下一次还要重发
            if (delivered) lastRendered[kind] = renderKey
        }
        scheduleProgressTick(state, ids)
    }

    /**
     * 推进到播放器当前项的那一代：同一代就地更新文字与封面；新一代等封面就绪或超时后整体提交
     * 返回此刻应显示的一代（等待中则是上一代）
     */
    private fun advanceFrame(ctx: Context, p: Player, slot: AudioEngine.SlotItem): Frame? {
        val generation = slot.slotId
        val key = TrackKey(slot.platform, slot.id)
        val meta = p.currentMediaItem?.mediaMetadata
        val track = WidgetTrack(
            title = meta?.title?.toString().orEmpty(),
            artist = meta?.artist?.toString().orEmpty(),
            album = slot.album.orEmpty(),
        )
        val source = artworkSource(generation, p)
        val current = frame
        if (current != null && FrameRules.continues(current.key, current.generation, key, generation)) {
            pending = null
            mainHandler.removeCallbacks(coverTimeout)
            updateSameGeneration(ctx, current, track, source)
            return frame
        }
        val waiting = beginGeneration(generation, key)
        if (!waiting.settled) settleOrLoad(ctx, waiting, source, p)
        val timedOut = SystemClock.uptimeMillis() - waiting.startedMs >= COVER_WAIT_MS
        if (!waiting.settled && !timedOut) return current ?: snapshotFrame()
        pending = null
        mainHandler.removeCallbacks(coverTimeout)
        val cover = if (waiting.settled) waiting.cover else null
        // 加载失败（cover 为 null）与超时一样不记来源：之后的刷新会再试
        val coverKey = FrameRules.committedCoverKey(waiting.settled, cover != null, waiting.coverKey)
        frame = Frame(generation, key, track, coverKey, cover, savedFavorite = false)
        // 超时时封面仍在加载：那次加载的结果按同代补上，不对同一来源再解码一次；
        // 加载已失败：同一合并窗口里元数据若已变过，这里就发起重试
        if (!waiting.settled) sameGenerationLoadKey = waiting.coverKey
        updateSameGeneration(ctx, frame!!, track, source)
        return frame
    }

    /**
     * 等封面：有来源就加载；明确拿不到图（播放器空闲 / 出错）立即按无封面提交；
     * 还在缓冲时码流里可能带内嵌封面（本地歌同样如此），等到就绪后再宽限一小会儿
     */
    private fun settleOrLoad(ctx: Context, waiting: Pending, source: CoverSource?, p: Player) {
        when {
            source != null -> if (source.key != waiting.coverKey) {
                waiting.coverKey = source.key
                loadCover(ctx, source, fresh = false) { images ->
                    coverRetry.onResult(waiting.generation, source.key, loaded = images != null)
                    if (pending === waiting && waiting.coverKey == source.key) {
                        waiting.cover = images
                        waiting.settled = true
                        requestUpdate()
                    } else {
                        onSameGenerationLoaded(waiting.generation, source.key, images)
                    }
                }
            }
            p.playbackState == Player.STATE_IDLE || p.playerError != null -> waiting.settled = true
            p.playbackState == Player.STATE_READY || p.playbackState == Player.STATE_ENDED -> {
                val now = SystemClock.uptimeMillis()
                val readyAt = waiting.readyAtMs ?: now.also {
                    waiting.readyAtMs = it
                    mainHandler.postDelayed(coverTimeout, NO_ARTWORK_GRACE_MS)
                }
                if (now - readyAt >= NO_ARTWORK_GRACE_MS) waiting.settled = true
            }
        }
    }

    private fun updateSameGeneration(ctx: Context, current: Frame, track: WidgetTrack, source: CoverSource?) {
        if (current.track != track) frame = current.copy(track = track)
        if (source == null || source.key == current.coverKey || source.key == sameGenerationLoadKey) return
        val generation = current.generation
        val route = coverRetry.route(generation, source.key)
        if (route == CoverRetry.Route.NONE) return
        sameGenerationLoadKey = source.key
        val fresh = route == CoverRetry.Route.FRESH
        val future = loadCover(ctx, source, fresh) { images ->
            coverRetry.onResult(generation, source.key, loaded = images != null)
            onSameGenerationLoaded(generation, source.key, images)
        }
        if (fresh) retryFuture = future
    }

    private fun cancelRetry() {
        retryFuture?.cancel(true)
        retryFuture = null
    }

    /** 同一代补上的封面；代次或来源已变就丢弃（不取消上游加载，它与通知栏共用） */
    private fun onSameGenerationLoaded(generation: Long, sourceKey: String, images: CoverImages?) {
        val now = frame ?: return
        if (now.key == null || now.generation != generation || sameGenerationLoadKey != sourceKey) return
        sameGenerationLoadKey = null
        if (images != null) {
            frame = now.copy(coverKey = sourceKey, cover = images)
            requestUpdate()
        } else if (coverRetry.retryReady(generation, sourceKey)) {
            // 加载途中元数据已变过：失败落地后立刻再刷新一次去重试
            requestUpdate()
        }
    }

    /** 开始等某一代的封面（已在等同一代则沿用）：换代即作废上一代的等待，超时计时从这一刻起只为这一代 */
    private fun beginGeneration(generation: Long, key: TrackKey): Pending {
        pending?.takeIf { it.generation == generation && it.key == key }?.let { return it }
        val started = Pending(generation, key, SystemClock.uptimeMillis())
        pending = started
        sameGenerationLoadKey = null
        coverRetry.onNewGeneration(generation)
        cancelRetry()
        mainHandler.removeCallbacks(coverTimeout)
        mainHandler.postDelayed(coverTimeout, COVER_WAIT_MS)
        return started
    }

    private class CoverSource(val key: String, val uri: Uri?, val data: ByteArray?)

    /**
     * 封面来源：优先 JS 下发的地址；没有时用码流内嵌的图片字节
     * 内嵌字节与随后回传的内嵌封面缓存文件是同一张图，按同一代记成同一个来源，不重复解码
     */
    private fun artworkSource(generation: Long, p: Player): CoverSource? {
        val uri = p.currentMediaItem?.mediaMetadata?.artworkUri
        if (uri != null) {
            val embedded = uri.scheme == "file" && uri.path?.contains(EMBEDDED_ARTWORK_PATH) == true
            return CoverSource(if (embedded) "embedded:$generation" else uri.toString(), uri, null)
        }
        val data = p.mediaMetadata.artworkData ?: return null
        return CoverSource("embedded:$generation", null, data)
    }

    private fun loadCover(
        ctx: Context,
        source: CoverSource,
        fresh: Boolean,
        onDone: (CoverImages?) -> Unit,
    ): ListenableFuture<*>? {
        val loader = if (fresh) {
            freshLoader ?: DataSourceBitmapLoader.Builder(ctx)
                .setExecutorService(
                    MoreExecutors.listeningDecorator(
                        Executors.newSingleThreadExecutor { r -> Thread(r, RETRY_THREAD_NAME) },
                    ),
                )
                .build()
                .also { freshLoader = it }
        } else {
            AudioEngine.mediaSession?.bitmapLoader
        }
        val future = when {
            loader == null -> null
            source.uri != null -> loader.loadBitmap(source.uri)
            source.data != null -> loader.decodeBitmap(source.data)
            else -> null
        }
        if (future == null) {
            onDone(null)
            return null
        }
        future.addListener({
            val bitmap = runCatching { future.get() }.getOrNull()
            if (bitmap == null) {
                onDone(null)
                return@addListener
            }
            io.execute {
                val processed = runCatching { process(bitmap) }.getOrNull()
                mainHandler.post { onDone(processed) }
            }
        }, ContextCompat.getMainExecutor(ctx))
        return future
    }

    /** 快照只在本进程首次需要时读一次盘（几 KB 的 PNG，同步读，免得 provider 广播返回后才画） */
    private fun snapshotFrame(): Frame? {
        if (!snapshotRead) {
            snapshotRead = true
            val saved = store?.readSnapshot()
            if (saved != null && frame == null) {
                val images = saved.cover?.let { bitmap ->
                    runCatching { process(bitmap, saved.tint) }.getOrNull()
                }
                frame = Frame(saved.generation, null, saved.track, null, images, saved.favorited)
                persistedSignature = signatureOf(frame!!, saved.favorited)
            }
        }
        return frame
    }

    private fun process(source: Bitmap, knownTint: Int? = null): CoverImages {
        val raw = CoverBitmaps.squareCrop(source, CoverBitmaps.SQUARE_PX)
        val tint = knownTint ?: CoverBitmaps.dominantColor(raw)?.let(CoverTint::backgroundFor)
        val thumb = CoverBitmaps.rounded(
            CoverBitmaps.squareCrop(raw, CoverBitmaps.THUMB_PX),
            CoverBitmaps.THUMB_RADIUS_FRACTION,
        )
        return CoverImages(raw, thumb, tint)
    }

    private fun stateOf(shown: Frame?, p: Player?): WidgetState {
        val key = shown?.key
        val favorited = key?.let { favorites[it] } ?: (shown?.savedFavorite ?: false)
        val lines = lyrics[key]
        if (shown == null || p == null) {
            return WidgetState(
                track = shown?.track,
                playback = WidgetPlayback.PAUSED,
                favorited = favorited,
                lyricCurrent = "",
                lyricNext = "",
                positionMs = 0L,
                durationMs = 0L,
                controllable = false,
            )
        }
        val playback = when {
            Util.shouldShowPlayButton(p) -> WidgetPlayback.PAUSED
            p.playbackState == Player.STATE_BUFFERING -> WidgetPlayback.BUFFERING
            else -> WidgetPlayback.PLAYING
        }
        return WidgetState(
            track = shown.track,
            playback = playback,
            favorited = favorited,
            lyricCurrent = lines?.first.orEmpty(),
            lyricNext = lines?.second.orEmpty(),
            positionMs = p.currentPosition,
            durationMs = p.duration.takeIf { it != C.TIME_UNSET } ?: 0L,
            controllable = AudioEngine.isControllable(),
        )
    }

    /** 已提交的一代连同收藏态写进快照（文字、收藏、封面、取色同一代整体替换）；内容没变就不写 */
    private fun persist(shown: Frame?, state: WidgetState) {
        if (shown?.key == null) return
        val signature = signatureOf(shown, state.favorited)
        if (signature == persistedSignature) return
        persistedSignature = signature
        val snapshot = WidgetStore.Snapshot(
            generation = shown.generation,
            track = shown.track,
            favorited = state.favorited,
            cover = shown.cover?.raw,
            tint = shown.cover?.tint,
        )
        val epoch = snapshotEpoch.get()
        val s = store
        io.execute { s?.writeSnapshot(snapshot) { snapshotEpoch.get() == epoch } }
    }

    private fun signatureOf(shown: Frame, favorited: Boolean): Any =
        listOf(shown.generation, shown.track, favorited, shown.cover?.raw?.let(System::identityHashCode))

    /** 某种小部件实际用到的内容：只有 4×2 画进度、只有 4×3 画歌词，别的字段变了不必重发 */
    private fun renderKey(
        kind: WidgetKind,
        p: WidgetPresentation,
        controllable: Boolean,
        cover: CoverImages?,
        palette: WidgetPalette,
        key: TrackKey?,
    ): Any = listOf(
        p.copy(
            progressPermille = if (kind == WidgetKind.STANDARD) p.progressPermille else 0,
            lyricCurrent = if (kind == WidgetKind.LYRIC) p.lyricCurrent else "",
            lyricNext = if (kind == WidgetKind.LYRIC) p.lyricNext else "",
        ),
        controllable,
        cover?.raw?.let(System::identityHashCode),
        palette,
        key,
    )

    /** 缓冲不足宽限期时仍按播放中画；宽限期满再补画一次 */
    private fun withBufferingGrace(state: WidgetState): WidgetState {
        if (state.playback != WidgetPlayback.BUFFERING) {
            bufferingSinceMs = null
            return state
        }
        val now = SystemClock.uptimeMillis()
        val since = bufferingSinceMs ?: now.also { bufferingSinceMs = it }
        val remaining = BUFFERING_GRACE_MS - (now - since)
        if (remaining <= 0) return state
        mainHandler.postDelayed({ requestUpdate() }, remaining)
        return state.copy(playback = WidgetPlayback.PLAYING)
    }

    /**
     * 只有 4×2 有进度条：有它且正在播放时每 15 秒刷新一次，其余情况停表
     * 已在计时就不重排，免得换句等其它刷新把这一拍无限往后推
     */
    private fun scheduleProgressTick(state: WidgetState, ids: Map<WidgetKind, IntArray>) {
        val hasStandard = ids[WidgetKind.STANDARD]?.isNotEmpty() == true
        if (!hasStandard || !state.controllable || state.playback != WidgetPlayback.PLAYING) {
            stopProgressTick()
            return
        }
        if (progressTickPosted) return
        progressTickPosted = true
        mainHandler.postDelayed(progressTick, PROGRESS_REFRESH_MS)
    }

    private fun stopProgressTick() {
        mainHandler.removeCallbacks(progressTick)
        progressTickPosted = false
    }

    private fun notifyLyricPresence(ids: Map<WidgetKind, IntArray>) {
        val present = ids[WidgetKind.LYRIC]?.isNotEmpty() == true
        if (present == lyricWidgetPresent) return
        lyricWidgetPresent = present
        lyricPresenceListener?.invoke(present)
    }

    private fun queryWidgetIds(ctx: Context): Map<WidgetKind, IntArray> {
        val manager = AppWidgetManager.getInstance(ctx) ?: return emptyMap()
        return WidgetKind.entries.associateWith { kind ->
            runCatching {
                manager.getAppWidgetIds(ComponentName(ctx, PlaybackWidgetProvider.classOf(kind)))
            }.getOrNull() ?: IntArray(0)
        }
    }

    private const val PROGRESS_REFRESH_MS = 15_000L
    private const val RETRY_THREAD_NAME = "widget-cover-retry"
    private const val BUFFERING_GRACE_MS = 800L
    private const val COALESCE_MS = 60L
    /** 收藏态只关心当前与前后几首 */
    private const val MAX_FAVORITE_ENTRIES = 8

    /** 歌词只需显示中、等待中与刚推来的那几首 */
    private const val MAX_LYRIC_ENTRIES = 3

    /** 等新封面的上限：网络慢时不能让整块小部件停在上一首 */
    private const val COVER_WAIT_MS = 1_500L

    /** 播放器首次就绪时仍没有封面来源，从那一刻再等这么久才按「无封面」提交 */
    private const val NO_ARTWORK_GRACE_MS = 400L

    /** AudioEngine 落内嵌封面缓存的目录名（cacheDir 下） */
    private const val EMBEDDED_ARTWORK_PATH = "/embeddedArtwork/"

    private val PROGRESS_RESAMPLE_EVENTS = intArrayOf(
        Player.EVENT_MEDIA_ITEM_TRANSITION,
        Player.EVENT_TIMELINE_CHANGED,
        Player.EVENT_PLAY_WHEN_READY_CHANGED,
        Player.EVENT_POSITION_DISCONTINUITY,
    )

    private val RENDER_EVENTS = intArrayOf(
        Player.EVENT_MEDIA_ITEM_TRANSITION,
        Player.EVENT_MEDIA_METADATA_CHANGED,
        Player.EVENT_TIMELINE_CHANGED,
        Player.EVENT_PLAYBACK_STATE_CHANGED,
        Player.EVENT_PLAY_WHEN_READY_CHANGED,
        Player.EVENT_IS_PLAYING_CHANGED,
        Player.EVENT_PLAYBACK_SUPPRESSION_REASON_CHANGED,
        Player.EVENT_POSITION_DISCONTINUITY,
    )
}
