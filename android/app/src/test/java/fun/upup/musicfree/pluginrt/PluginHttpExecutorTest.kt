package `fun`.upup.musicfree.pluginrt

import java.io.ByteArrayOutputStream
import java.io.File
import java.net.ServerSocket
import java.nio.file.Files
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.ScheduledThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.zip.GZIPOutputStream
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PluginHttpExecutorTest {
    private val timers = ScheduledThreadPoolExecutor(1).apply { removeOnCancelPolicy = true }
    private val directory: File = Files.createTempDirectory("cookies").toFile()
    private val results = LinkedBlockingQueue<Pair<Int, Any>>()
    private val opened = CopyOnWriteArrayList<TestBody>()
    private val sink = object : ResponseSink {
        override fun openBody() = TestBody().also(opened::add)
        override fun onResponse(from: InstanceKey, rid: Int, response: PluginResponse) {
            results.add(rid to response)
        }
        override fun onError(from: InstanceKey, rid: Int, error: PluginRequestError) {
            results.add(rid to error)
        }
    }
    /** 没送出的响应体必须关掉，否则漏原生内存 */
    private class TestBody : ByteArrayOutputStream() {
        @Volatile
        var closed = false
        override fun close() {
            closed = true
        }
    }
    private val me = InstanceKey(1, 1, 1)
    private var lastRid = 0

    private fun executor(budget: ResponseBudget = ResponseBudget(), hardLimitMs: Long = 120_000) =
        PluginHttpExecutor(OkHttpClient(), PluginCookies(directory, timers, 20), "MusicFree/1", timers, sink, budget, hardLimitMs)
            .also { it.grant(me, "p") }

    private fun PluginHttpExecutor.send(
        url: String,
        method: String = "GET",
        headers: Map<String, String> = emptyMap(),
        body: ByteArray? = null,
        timeoutMs: Long = 0,
        maxRedirects: Int? = null,
        maxContentLength: Long? = null,
        withCredentials: Boolean = true,
        asText: Boolean = true,
        family: Int? = null,
        from: InstanceKey = me,
    ): Int {
        val rid = ++lastRid
        execute(
            from,
            rid,
            PluginRequest(
                url, method, headers.toList(), body, timeoutMs, maxRedirects, maxContentLength, withCredentials, asText, family,
            ),
        )
        return rid
    }

    private fun next(ms: Long = 5000): Any? = results.poll(ms, TimeUnit.MILLISECONDS)?.second
    private fun response() = next().let { it as? PluginResponse ?: error("应有响应，实际 ${(it as? PluginRequestError)?.cause}") }
    private fun failure() = next() as PluginRequestError
    private val PluginResponse.bytes get() = (body as ByteArrayOutputStream).toByteArray()
    private val PluginResponse.text get() = String(bytes)

    @After
    fun tearDown() {
        timers.shutdownNow()
        directory.deleteRecursively()
    }

    @Test
    fun `请求原样发出，响应按约定交回`(): Unit = TestServer { _, out ->
        out.reply(201, "X-A: 1", "X-A: 2", "Set-Cookie: a=1", "Set-Cookie: b=2", body = "中".toByteArray())
    }.use { server ->
        executor().send(
            "${server.url}/p?q=1", "POST",
            mapOf("x-n" to "中文\r\nx", "坏 名" to "v", "content-type" to "text/x", "accept-encoding" to "br"), "体".toByteArray(),
        )
        val r = response()
        assertEquals(listOf(201, "X", "中", "${server.url}/p?q=1"), listOf(r.status, r.statusText, r.text, r.finalUrl))
        assertEquals(listOf("1, 2"), r.headers["x-a"])
        assertEquals(listOf("a=1", "b=2"), r.headers["set-cookie"])
        val q = server.received.single()
        assertEquals(listOf("POST", "/p?q=1", "体"), listOf(q.method, q.path, String(q.body)))
        assertEquals(listOf("中文x", "text/x", "gzip", "MusicFree/1"), listOf("x-n", "content-type", "accept-encoding", "user-agent").map { q.headers[it] })
        assertFalse(q.headers.containsKey("v"))
    }

    @Test
    fun `GET 不带请求体，POST 没有内容也能发`(): Unit = TestServer { _, out -> out.reply() }.use { server ->
        val http = executor()
        http.send(server.url, body = "x".toByteArray()); response()
        http.send(server.url, "POST"); response()
        assertEquals(listOf(null, "0"), server.received.map { it.headers["content-length"] })
    }

    @Test
    fun `文本按编码和 BOM 解码，gzip 自动解压`() {
        val gzip = ByteArrayOutputStream().also { GZIPOutputStream(it).use { z -> z.write("压缩".toByteArray()) } }.toByteArray()
        val bom = byteArrayOf(0xEF.toByte(), 0xBB.toByte(), 0xBF.toByte())
        TestServer { q, out ->
            when (q.path) {
                "/gbk" -> out.reply(200, "Content-Type: text/html; charset=gbk", body = "你好".toByteArray(charset("GBK")))
                "/gb2312" -> out.reply(200, "Content-Type: text/html; charset=GB2312", body = "镕".toByteArray(charset("GBK")))
                "/bom" -> out.reply(body = bom + "好".toByteArray())
                "/utf16" -> out.reply(body = byteArrayOf(0xFF.toByte(), 0xFE.toByte()) + "好".toByteArray(Charsets.UTF_16LE))
                "/bad" -> out.reply(200, "Content-Type: text/plain; charset=nope", body = byteArrayOf(65, 0xFF.toByte(), 66))
                "/long" -> out.reply(body = ("a" + "😀中".repeat(20000)).toByteArray())
                "/empty" -> out.reply()
                else -> out.reply(200, "Content-Encoding: gzip", body = gzip)
            }
        }.use { server ->
            val http = executor()
            val texts = listOf("gbk", "gb2312", "bom", "utf16", "bad", "gzip").map { http.send("${server.url}/$it"); response().text }
            assertEquals(listOf("你好", "镕", "好", "好", "A\uFFFDB", "压缩"), texts)
            http.send("${server.url}/long"); assertEquals("a" + "😀中".repeat(20000), response().text)
            http.send("${server.url}/empty"); assertEquals("", response().text)
            http.send("${server.url}/bom", asText = false)
            assertArrayEquals(bom + "好".toByteArray(), response().bytes)
        }
    }

    @Test
    fun `失败都是 ERR_NETWORK，真实原因在 cause`() {
        val closed = ServerSocket(0).use { it.localPort }
        val http = executor()
        for (url in listOf("http://127.0.0.1:$closed", "ftp://a", "ws://127.0.0.1:$closed", "file:///etc/hosts", "不是地址", "http://no-such-host.invalid")) {
            http.send(url)
            val e = failure()
            assertEquals(url, listOf("ERR_NETWORK", "Network Error"), listOf(e.code, e.message))
            assertTrue(url, !e.cause.isNullOrEmpty())
        }
    }

    @Test
    fun `插件的时限覆盖整条重定向链和响应体`(): Unit = TestServer { q, out ->
        when (q.path) {
            "/slow" -> { out.write("HTTP/1.1 200 OK\r\nContent-Length: 9\r\n\r\nab".toByteArray()); out.flush(); Thread.sleep(3000) }
            else -> { Thread.sleep(80); out.reply(302, "Location: /next") }
        }
    }.use { server ->
        val http = executor()
        for (path in listOf("slow", "loop")) {
            val start = System.nanoTime()
            http.send("${server.url}/$path", timeoutMs = 200)
            assertEquals("ERR_NETWORK", failure().code)
            assertTrue((System.nanoTime() - start) / 1e6 < 1500)
        }
    }

    @Test
    fun `同一主机最多 5 个并发，排队不算进插件的时限`(): Unit = TestServer { _, out -> Thread.sleep(150); out.reply() }.use { server ->
        val http = executor()
        val rids = List(20) { http.send(server.url, timeoutMs = 400) }
        rids.forEach { http.acknowledge(me, it) }
        repeat(20) { response() }
        assertEquals(5, server.peak.get())
    }

    @Test
    fun `排过队的请求也不超过从提交算起的硬顶`(): Unit = TestServer { _, out -> Thread.sleep(600); out.reply() }.use { server ->
        val start = System.nanoTime()
        val http = executor(hardLimitMs = 900)
        repeat(6) { http.send(server.url, timeoutMs = 800) }
        repeat(5) { response() }
        // 第 6 个 600 ms 时才轮到，只剩 300 ms
        assertEquals("ERR_NETWORK", failure().code)
        assertTrue((System.nanoTime() - start) / 1e6 < 1150)
    }

    @Test
    fun `重定向：次数、方法、凭据`() {
        lateinit var other: TestServer
        TestServer { q, out ->
            when {
                q.path.startsWith("/n") -> q.path.drop(2).toInt().let { if (it == 0) out.reply(body = "end".toByteArray()) else out.reply(302, "Location: /n${it - 1}") }
                q.path == "/307" -> out.reply(307, "Location: /n0")
                q.path == "/cross" -> out.reply(302, "Location: http://localhost:${other.port}/back")
                q.path == "/app" -> out.reply(302, "Location: app://x")
                else -> out.reply(302, "Location: /n0")
            }
        }.use { server ->
            TestServer { _, out -> out.reply(302, "Location: ${server.url}/n0") }.use {
                other = it
                val http = executor()
                fun go(path: String, max: Int? = null, method: String = "GET") {
                    server.received.clear()
                    http.send(server.url + path, method, mapOf("cookie" to "k=v", "authorization" to "t", "content-type" to "c", "host" to "own"), if (method == "GET") null else "b".toByteArray(), maxRedirects = max)
                }
                go("/n3"); response().let { r -> assertEquals(listOf("end", "${server.url}/n0"), listOf(r.text, r.finalUrl)) }
                go("/n3", 0); assertEquals(302, response().status)
                go("/n3", 2); assertEquals("ERR_FR_TOO_MANY_REDIRECTS", failure().code)
                go("/n20"); assertEquals(200, response().status)
                go("/n21"); assertEquals("ERR_FR_TOO_MANY_REDIRECTS", failure().code)
                go("/app"); assertEquals(302, response().status)
                go("/302", method = "POST"); response()
                server.received.last().let { q -> assertEquals(listOf("GET", null, "k=v"), listOf(q.method, q.headers["content-type"], q.headers["cookie"])) }
                go("/307", method = "POST"); response()
                server.received.last().let { q -> assertEquals(listOf("POST", "c", "b"), listOf(q.method, q.headers["content-type"], String(q.body))) }
                go("/302", method = "PROPFIND"); response(); assertEquals("PROPFIND", server.received.last().method)
                // 跨站后手写的凭据去掉，跳回来也不再带
                go("/cross"); response()
                for (q in listOf(other.received.last(), server.received.last())) assertEquals(listOf(null, null), listOf(q.headers["cookie"], q.headers["authorization"]))
                assertEquals(listOf("own", "localhost:${other.port}"), listOf(server.received.first(), other.received.last()).map { q -> q.headers["host"] })
            }
        }
    }

    @Test
    fun `Cookie 罐：重定向途中生效、按插件隔离、手写优先、可关闭`(): Unit = TestServer { q, out ->
        if (q.path == "/set") out.reply(302, "Set-Cookie: a=1; Path=/", "Set-Cookie: b=2; Path=/", "Location: /x") else out.reply()
    }.use { server ->
        val http = executor()
        fun cookie(headers: Map<String, String> = emptyMap(), credentials: Boolean = true, from: InstanceKey = me): String? {
            http.send("${server.url}/x", headers = headers, withCredentials = credentials, from = from); response()
            return server.received.last().headers["cookie"]
        }
        http.send("${server.url}/set"); response()
        assertEquals("a=1; b=2", server.received.last().headers["cookie"])
        assertEquals("a=1; b=2", cookie())
        assertEquals("a=9; c=3; b=2", cookie(mapOf("Cookie" to "a=9; c=3")))
        assertEquals("a=9", cookie(mapOf("Cookie" to "a=9"), false))
        assertNull(cookie(credentials = false))
        val other = InstanceKey(1, 2, 1).also { http.grant(it, "q") }
        val probing = InstanceKey(1, 3, 1).also { http.grant(it, "") }
        assertNull(cookie(from = other))
        assertNull(cookie(from = probing))
        http.clearCookies("p")
        assertNull(cookie())
    }

    @Test
    fun `超过上限按 axios 原文报错`(): Unit = TestServer { q, out ->
        // 不给 Content-Length，只能边读边查
        out.write("HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n".toByteArray())
        val block = ByteArray(1 shl 20)
        runCatching { repeat(q.path.drop(1).toInt()) { out.write(block) } }
    }.use { server ->
        val http = executor()
        http.send("${server.url}/1", maxContentLength = 9)
        failure().let { assertEquals(listOf("ERR_BAD_RESPONSE", "maxContentLength size of 9 exceeded"), listOf(it.code, it.message)) }
        Thread.sleep(50)
        assertTrue(opened.single().closed)
        http.send("${server.url}/1", maxContentLength = 0)
        assertEquals("maxContentLength size of 0 exceeded", failure().message)
        http.send("${server.url}/2", maxContentLength = 2L shl 20); assertEquals(2 shl 20, response().bytes.size)
        http.send("${server.url}/32"); assertEquals(32 shl 20, response().bytes.size)
        http.send("${server.url}/33"); assertEquals("maxContentLength size of 33554432 exceeded", failure().message)
    }

    @Test
    fun `额度等插件确认才还，取消和撤销也还`(): Unit = TestServer { q, out -> out.reply(body = ByteArray(if (q.path == "/big") 2 shl 20 else 1)) }.use { server ->
        val http = executor(ResponseBudget(2, 1))
        val first = http.send(server.url); response()
        val big = http.send("${server.url}/big"); response()
        // 两份基础额度都没确认：新的只能等
        val waiting = http.send(server.url)
        assertNull(next(200))
        http.abort(me, waiting)
        http.acknowledge(me, first)
        assertNull(next(100))
        val secondBig = http.send("${server.url}/big")
        assertNull(next(200))
        http.acknowledge(me, big); response()
        http.acknowledge(me, secondBig)
        repeat(2) { http.send(server.url); response() }
        http.revoke(me)
        http.grant(me, "p")
        repeat(2) { http.send(server.url); response() }
    }

    @Test
    fun `没确认的响应到硬顶时收回额度，不再报错`(): Unit = TestServer { _, out -> out.reply() }.use { server ->
        val http = executor(ResponseBudget(1, 1), 300)
        http.send(server.url); response()
        http.send(server.url)
        // 第二个等额度的时间也算：两个几乎同时到期，不能再来第三种结果
        val second = next(2000)
        assertTrue(second is PluginResponse || second is PluginRequestError)
        assertNull(next(500))
        http.send(server.url); response()
    }

    @Test
    fun `取消与撤销：读响应体期间也能停，之后没有回应`(): Unit = TestServer { _, out ->
        out.write("HTTP/1.1 200 OK\r\nContent-Length: 99\r\n\r\nab".toByteArray()); out.flush()
        runCatching { repeat(40) { Thread.sleep(50); out.write(1); out.flush() } }
    }.use { server ->
        val http = executor()
        val rid = http.send(server.url)
        Thread.sleep(200)
        http.abort(me, rid)
        http.send(server.url)
        Thread.sleep(200)
        http.revoke(me)
        http.send(server.url)
        assertNull(next(400))
        Thread.sleep(200)
        assertEquals(0, server.active.get())
        assertEquals(2, server.received.size)
    }

    @Test
    fun `指定 IPv6 但主机没有时照常请求`(): Unit = TestServer { _, out -> out.reply() }.use { server ->
        executor().send(server.url, family = 6)
        assertEquals(200, response().status)
    }
}
