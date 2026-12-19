package `fun`.upup.musicfree.cast

import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * 投放诊断：有界环形日志，导出给用户分享。记设备描述摘要、协议信息、SOAP 往返、音箱取流请求头、状态变化、结束原因。
 * 不记插件音源地址与请求头：调用方本就不往这里写，写入时再兜一层——非局域网主机的 URL 一律打码
 */
internal class CastDiagnostics(
    private val capacity: Int = 400,
    private val now: () -> Long = System::currentTimeMillis,
) {
    private val lines = ArrayDeque<String>()
    /** SimpleDateFormat 不是线程安全的：只在 [lines] 的锁里用 */
    private val timeFormat = SimpleDateFormat("MM-dd HH:mm:ss.SSS", Locale.US)

    fun log(line: String) {
        val text = redact(line).let { if (it.length > MAX_LINE) it.take(MAX_LINE) + "…" else it }
        synchronized(lines) {
            lines.addLast("${timeFormat.format(Date(now()))} $text")
            while (lines.size > capacity) lines.removeFirst()
        }
    }

    fun snapshot(): List<String> = synchronized(lines) { lines.toList() }

    /** [header] 是导出时的现状（设备表、当前状态），放在日志前面 */
    fun export(header: String): String = buildString {
        appendLine("MusicFree cast diagnostics")
        appendLine(redact(header).trimEnd())
        appendLine("log:")
        snapshot().forEach { appendLine("  $it") }
    }

    companion object {
        private const val MAX_LINE = 2000
        private val URL_PATTERN = Regex("(?i)\\b(?:https?|rtsp)://([^/\\s:?#\"'<>]+|\\[[^\\]]+])[^\\s\"'<>]*")

        /** 只有局域网主机（私网 / 回环 / 链路本地 IPv4、.local、IPv6 字面量）的 URL 原样保留，其余换成 [url] */
        fun redact(line: String): String = URL_PATTERN.replace(line) { m ->
            if (isLanHost(m.groupValues[1])) m.value else "[url]"
        }

        fun isLanHost(host: String): Boolean {
            val h = host.lowercase()
            if (h.startsWith("[")) return h.startsWith("[fe80:") || h.startsWith("[fd") || h.startsWith("[fc") || h == "[::1]"
            if (h.endsWith(".local") || h == "localhost") return true
            val parts = h.split('.').map { it.toIntOrNull() ?: return false }
            if (parts.size != 4 || parts.any { it !in 0..255 }) return false
            val (a, b) = parts
            return a == 10 || a == 127 || (a == 172 && b in 16..31) || (a == 192 && b == 168) || (a == 169 && b == 254)
        }
    }
}
