package `fun`.upup.musicfree.pluginrt

import java.io.File
import java.io.IOException
import java.security.MessageDigest
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import okhttp3.Cookie
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

/** 每个插件一个 Cookie 罐：带过期时间的落盘，会话 Cookie 只在内存 */
internal class PluginCookies(
    private val directory: File,
    private val scheduler: ScheduledExecutorService,
    private val saveDelayMs: Long = 2000,
) {
    private val jars = HashMap<String, Jar>()

    fun jar(pluginId: String): Jar = synchronized(jars) {
        jars.getOrPut(pluginId) { Jar(File(directory, fileName(pluginId))) }
    }

    /** 卸载插件：待写的一并作废，不会删完又写回来 */
    fun clear(pluginId: String) {
        val jar = jar(pluginId)
        synchronized(jars) { jars.remove(pluginId) }
        jar.discard()
    }

    /** 插件 id 是插件自己声明的任意字符串，不能直接当文件名 */
    private fun fileName(pluginId: String): String =
        MessageDigest.getInstance("SHA-256")
            .digest(pluginId.toByteArray())
            .joinToString("") { "%02x".format(it) }

    inner class Jar(private val file: File) {
        private var discarded = false
        private var pendingSave: ScheduledFuture<*>? = null
        private val cookies: MutableList<Cookie> by lazy(LazyThreadSafetyMode.NONE, ::read)

        @Synchronized
        fun match(url: HttpUrl): List<Cookie> {
            val now = System.currentTimeMillis()
            // 路径长的在前，与浏览器一致
            return cookies
                .filter { it.expiresAt > now && it.matches(url) }
                .sortedByDescending { it.path.length }
        }

        @Synchronized
        fun store(received: List<Cookie>) {
            if (received.isEmpty() || discarded) return
            val now = System.currentTimeMillis()
            var persistent = false
            for (cookie in received) {
                val old = cookies.find { it.sameSlot(cookie) }
                if (old == cookie) continue
                persistent = persistent || cookie.persistent || old?.persistent == true
                cookies.remove(old)
                // 已过期 = 服务器要求删除
                if (cookie.expiresAt > now) cookies.add(cookie)
            }
            cookies.removeAll { it.expiresAt <= now }
            while (cookies.size > MAX_COOKIES) persistent = cookies.removeAt(0).persistent || persistent
            if (persistent && pendingSave == null)
                pendingSave = scheduler.schedule(::save, saveDelayMs, TimeUnit.MILLISECONDS)
        }

        @Synchronized
        fun discard() {
            discarded = true
            pendingSave?.cancel(false)
            file.delete()
        }

        @Synchronized
        private fun save() {
            pendingSave = null
            if (discarded) return
            val now = System.currentTimeMillis()
            // 每行「域名 + 制表符 + Set-Cookie 原文」，读回来用 OkHttp 自己的解析
            val text = cookies.filter { it.persistent && it.expiresAt > now }
                .joinToString("\n") { "${it.domain}\t$it" }
            try {
                directory.mkdirs()
                val temporary = File(file.path + ".tmp")
                temporary.writeText(text)
                if (!temporary.renameTo(file)) throw IOException("rename failed")
            } catch (_: IOException) {
                // 写不进去就只留在内存，下次变化时再试
            }
        }

        private fun read(): MutableList<Cookie> {
            val now = System.currentTimeMillis()
            val lines = try {
                if (file.exists()) file.readLines() else emptyList()
            } catch (_: IOException) {
                emptyList()
            }
            return lines.mapNotNullTo(ArrayList()) { line ->
                val url = "https://${line.substringBefore('\t')}/".toHttpUrlOrNull()
                url?.let { Cookie.parse(it, line.substringAfter('\t')) }?.takeIf { it.expiresAt > now }
            }
        }
    }

    private companion object {
        const val MAX_COOKIES = 500

        fun Cookie.sameSlot(other: Cookie) =
            name == other.name && domain == other.domain && path == other.path && hostOnly == other.hostOnly
    }
}
