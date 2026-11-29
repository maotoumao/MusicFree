package `fun`.upup.musicfree.appWidget

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TrackTableTest {
    private fun key(id: String) = TrackKey("p", id)

    @Test
    fun `满了淘汰最久没用到的，不整表清空`() {
        val table = TrackTable<Boolean>(3)
        table.put(key("a"), true, keep = emptySet())
        table.put(key("b"), false, keep = emptySet())
        table.put(key("c"), true, keep = emptySet())
        table[key("a")] // a 刚被用过
        table.put(key("d"), true, keep = emptySet())
        assertEquals(3, table.size)
        assertNull(table[key("b")])
        assertEquals(true, table[key("a")])
        assertEquals(true, table[key("d")])
    }

    @Test
    fun `显示中与等待中的身份不淘汰`() {
        val table = TrackTable<Boolean>(2)
        table.put(key("shown"), true, keep = emptySet())
        table.put(key("waiting"), false, keep = emptySet())
        table.put(key("new"), true, keep = setOf(key("shown"), key("waiting")))
        assertEquals(true, table[key("shown")])
        assertEquals(false, table[key("waiting")])
        assertEquals(true, table[key("new")])
    }

    @Test
    fun `切歌时只丢掉既不在显示也不在等待的歌词，旧一代保留自己的两行`() {
        val lyrics = TrackTable<Pair<String, String>>(3)
        lyrics.put(key("a"), "A 当前句" to "A 下一句", keep = emptySet())
        lyrics.put(key("b"), "B 当前句" to "", keep = emptySet())
        lyrics.put(key("x"), "早就过去的歌" to "", keep = emptySet())
        // 显示中仍是 A（等 B 的封面），等待中是 B
        lyrics.retainOnly(setOf(key("a"), key("b")))
        assertEquals("A 当前句" to "A 下一句", lyrics[key("a")])
        assertEquals("B 当前句" to "", lyrics[key("b")])
        assertNull(lyrics[key("x")])
    }
}

class FrameRulesTest {
    private val a = TrackKey("p", "a")
    private val b = TrackKey("p", "b")

    @Test
    fun `快照帧（无身份）即使代次撞号也不算同一代`() {
        assertFalse(FrameRules.continues(null, 1L, b, 1L))
    }

    @Test
    fun `本进程确认过的帧：身份与代次都对上才算同一代`() {
        assertTrue(FrameRules.continues(a, 7L, a, 7L))
        assertFalse(FrameRules.continues(a, 7L, b, 7L))
        assertFalse(FrameRules.continues(a, 7L, a, 8L))
    }

    @Test
    fun `封面加载失败或超时不记来源，之后可重试；成功才记`() {
        assertNull(FrameRules.committedCoverKey(settled = true, coverLoaded = false, coverKey = "u"))
        assertNull(FrameRules.committedCoverKey(settled = false, coverLoaded = false, coverKey = "u"))
        assertEquals("u", FrameRules.committedCoverKey(settled = true, coverLoaded = true, coverKey = "u"))
    }
}

class FavoriteTokensTest {
    @Test
    fun `身份编码进 data：不同曲目得到不同地址，含斜杠与中文也能原样解回`() {
        val k1 = TrackKey("本地", "a/b c?d")
        val k2 = TrackKey("本地", "a/b c?e")
        val t1 = FavoriteTokens.encode(k1)
        assertTrue(t1 != FavoriteTokens.encode(k2))
        assertEquals(k1, FavoriteTokens.decode(t1))
        assertEquals(k2, FavoriteTokens.decode(FavoriteTokens.encode(k2)))
    }

    @Test
    fun `不认识的地址不解出身份`() {
        assertNull(FavoriteTokens.decode(null))
        assertNull(FavoriteTokens.decode("musicfree://app/now-playing"))
        assertNull(FavoriteTokens.decode("musicfree-widget://favorite/only-one"))
    }
}

class CoverBitmapsSizeTest {
    @Test
    fun `低版本 2×2 裁图按长边缩到 256px`() {
        assertEquals(156 to 256, CoverBitmaps.fillSize(110f, 180f))
        assertEquals(256 to 156, CoverBitmaps.fillSize(180f, 110f))
        assertEquals(256 to 256, CoverBitmaps.fillSize(150f, 150f))
    }
}

class NowPlayingEntryTest {
    @Test
    fun `只有正在播放页入口才算，打开文件的 Intent 保持原交付路径`() {
        val view = "android.intent.action.VIEW"
        assertTrue(NowPlayingEntry.matches(view, "musicfree://app/now-playing"))
        assertFalse(NowPlayingEntry.matches(view, "file:///sdcard/Music/a.mp3"))
        assertFalse(NowPlayingEntry.matches(view, "content://media/external/audio/media/1"))
        assertFalse(NowPlayingEntry.matches("android.intent.action.MAIN", "musicfree://app/now-playing"))
        assertFalse(NowPlayingEntry.matches(view, null))
    }
}

class CoverRetryTest {
    /** 仿会话共用的加载器：对「最近一次同一地址」直接返回上次的结果（含失败） */
    private class CachingLoader(private val upstream: (String) -> Boolean) {
        private var last: Pair<String, Boolean>? = null
        fun load(uri: String): Boolean {
            last?.let { (cached, result) -> if (cached == uri) return result }
            return upstream(uri).also { last = uri to it }
        }
    }

    /** 按路由真正去加载并记结果；NONE 返回 null */
    private fun attempt(retry: CoverRetry, shared: CachingLoader, fresh: (String) -> Boolean): Boolean? {
        val loaded = when (retry.route(1L, "u")) {
            CoverRetry.Route.SHARED -> shared.load("u")
            CoverRetry.Route.FRESH -> fresh("u")
            CoverRetry.Route.NONE -> return null
        }
        retry.onResult(1L, "u", loaded)
        return loaded
    }

    @Test
    fun `同一地址第一次失败、元数据变化后重试成功：实际发起两次加载`() {
        var calls = 0
        val upstream = { _: String -> calls++ > 0 } // 第一次失败，之后成功
        val shared = CachingLoader(upstream)
        val retry = CoverRetry()

        assertEquals(false, attempt(retry, shared, upstream))
        // 换句、进度拍等刷新不重试
        assertNull(attempt(retry, shared, upstream))
        assertEquals(1, calls)
        retry.noteMetadataChanged()
        assertTrue(retry.retryReady(1L, "u"))
        // 元数据变了：绕开共用加载器的失败缓存，真正再加载一次
        assertEquals(true, attempt(retry, shared, upstream))
        assertEquals(2, calls)
        // 共用加载器此时仍会返回缓存的失败——这正是重试必须绕开它的原因
        assertFalse(shared.load("u"))
    }

    @Test
    fun `元数据变化与失败落在同一合并窗口（信号先到）：失败后照样重试`() {
        var calls = 0
        val upstream = { _: String -> calls++ > 0 }
        val shared = CachingLoader(upstream)
        val retry = CoverRetry()
        retry.noteMetadataChanged() // 首次加载结算前，元数据刷新已到
        assertEquals(false, attempt(retry, shared, upstream))
        // 中间隔了几次与封面无关的重画，信号不被清掉
        assertTrue(retry.retryReady(1L, "u"))
        assertEquals(true, attempt(retry, shared, upstream))
        assertEquals(2, calls)
    }

    @Test
    fun `同代补图在途时元数据变了、随后失败：失败落地即可重试`() {
        var calls = 0
        val upstream = { _: String -> calls++ > 0 }
        val shared = CachingLoader(upstream)
        val retry = CoverRetry()
        assertEquals(CoverRetry.Route.SHARED, retry.route(1L, "u")) // 发起同代加载
        retry.noteMetadataChanged() // 加载途中元数据变了
        retry.onResult(1L, "u", loaded = shared.load("u")) // 随后失败
        assertTrue(retry.retryReady(1L, "u"))
        assertEquals(CoverRetry.Route.FRESH, retry.route(1L, "u"))
        assertFalse(retry.retryReady(1L, "u"))
    }

    @Test
    fun `同一代同一来源最多重试一次；换代清掉挂起信号、换来源重新计数`() {
        val retry = CoverRetry()
        assertEquals(CoverRetry.Route.SHARED, retry.route(1L, "u"))
        retry.onResult(1L, "u", loaded = false)
        retry.noteMetadataChanged()
        assertEquals(CoverRetry.Route.FRESH, retry.route(1L, "u"))
        retry.onResult(1L, "u", loaded = false)
        retry.noteMetadataChanged()
        assertEquals(CoverRetry.Route.NONE, retry.route(1L, "u"))
        assertEquals(CoverRetry.Route.SHARED, retry.route(2L, "u"))
        retry.onResult(2L, "u", loaded = false)
        retry.onNewGeneration(3L)
        assertFalse(retry.retryReady(2L, "u"))
        assertEquals(CoverRetry.Route.SHARED, retry.route(1L, "v"))
    }

    @Test
    fun `上一代迟到的失败回调不改写当前代的重试记账`() {
        val retry = CoverRetry()
        retry.onNewGeneration(2L)
        assertEquals(CoverRetry.Route.SHARED, retry.route(2L, "b"))
        retry.onResult(2L, "b", loaded = false)
        retry.noteMetadataChanged()
        assertEquals(CoverRetry.Route.FRESH, retry.route(2L, "b"))
        retry.onResult(1L, "a", loaded = false) // 上一代的重试此刻才失败
        retry.onResult(2L, "b", loaded = false)
        retry.noteMetadataChanged()
        assertEquals(CoverRetry.Route.NONE, retry.route(2L, "b"))
    }
}
