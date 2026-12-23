package `fun`.upup.musicfree.pluginrt

import java.io.File
import java.nio.file.Files
import java.util.concurrent.ScheduledThreadPoolExecutor
import okhttp3.Cookie
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PluginCookiesTest {
    private val timers = ScheduledThreadPoolExecutor(1)
    private val directory: File = Files.createTempDirectory("cookies").toFile()
    private val url = "https://www.a.com/x/y".toHttpUrl()

    private fun open() = PluginCookies(directory, timers, 20)
    private fun PluginCookies.Jar.put(vararg lines: String) = store(lines.mapNotNull { Cookie.parse(url, it) })
    private fun PluginCookies.Jar.names(at: String) = match(at.toHttpUrl()).joinToString { "${it.name}=${it.value}" }

    @After
    fun tearDown() {
        timers.shutdownNow()
        directory.deleteRecursively()
    }

    @Test
    fun `只有带过期时间的落盘，重开后范围不变`() {
        open().jar("甲/../乙").put(
            "s=1", "h=2; Max-Age=999", "d=3; Max-Age=999; Domain=a.com; Path=/", "k=4; Max-Age=999; Secure; HttpOnly; Path=/x",
        )
        Thread.sleep(200)
        assertTrue(directory.list()!!.single().matches(Regex("[0-9a-f]{64}")))
        val jar = open().jar("甲/../乙")
        assertEquals("h=2, k=4, d=3", jar.names("https://www.a.com/x/y"))
        assertEquals("h=2, d=3", jar.names("http://www.a.com/x/y"))
        assertEquals("d=3", jar.names("https://b.a.com/x/y"))
        assertEquals("", open().jar("别的插件").names("https://www.a.com/x/y"))
    }

    @Test
    fun `同名替换，过期即删除，数量有上限`() {
        val jar = open().jar("p")
        jar.put("a=1; Max-Age=999", "a=2; Max-Age=999")
        assertEquals("a=2", jar.names("https://www.a.com/x/"))
        jar.put("a=; Max-Age=0")
        assertEquals("", jar.names("https://www.a.com/x/"))
        jar.put(*Array(600) { "n$it=1" })
        assertEquals(500, jar.match(url).size)
    }

    @Test
    fun `清除后不会再写回来`() {
        val cookies = open()
        val jar = cookies.jar("p")
        jar.put("a=1; Max-Age=999")
        cookies.clear("p")
        jar.put("b=1; Max-Age=999")
        Thread.sleep(100)
        assertEquals(0, directory.list()!!.size)
        assertEquals("", cookies.jar("p").names("https://www.a.com/x/"))
    }

    @Test
    fun `文件损坏时当作没有`() {
        val cookies = open()
        cookies.jar("p").put("a=1; Max-Age=999")
        Thread.sleep(100)
        directory.listFiles()!!.single().writeText("\u0000坏的\n\t\nwww.a.com\tb=2; Path=/; Max-Age=999\nwww.a.com")
        assertEquals("b=2", open().jar("p").names("https://www.a.com/x/"))
    }
}
