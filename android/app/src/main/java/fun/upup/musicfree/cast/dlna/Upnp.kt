package `fun`.upup.musicfree.cast.dlna

import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLConnection
import java.util.zip.GZIPInputStream

/**
 * 极简 XML 取值：设备描述和 SOAP 响应都很小，按标签名（忽略命名空间前缀）取文本，
 * 不解析 DTD / 实体，天然没有 XXE 问题；对各厂商随意的命名空间写法也更宽容
 */
internal object XmlLite {
    private fun pattern(tag: String) =
        Regex("<(?:[\\w.-]+:)?$tag(?:\\s[^>]*)?>(.*?)</(?:[\\w.-]+:)?$tag\\s*>", RegexOption.DOT_MATCHES_ALL)

    fun text(xml: String, tag: String): String? = pattern(tag).find(xml)?.groupValues?.get(1)?.let { unescape(it.trim()) }

    fun blocks(xml: String, tag: String): List<String> = pattern(tag).findAll(xml).map { it.groupValues[1] }.toList()

    fun unescape(s: String): String = s
        .replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'")
        .replace("&amp;", "&")

    fun escape(s: String): String = s
        .replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;").replace("'", "&apos;")
}

/** 一台渲染器：设备描述里我们关心的部分 */
internal data class UpnpDevice(
    val udn: String,
    val name: String,
    val manufacturer: String,
    val model: String,
    val location: String,
    val avTransport: String?,
    val renderingControl: String?,
    val connectionManager: String?,
) {
    companion object {
        const val AV_TRANSPORT = "urn:schemas-upnp-org:service:AVTransport:1"
        const val RENDERING_CONTROL = "urn:schemas-upnp-org:service:RenderingControl:1"
        const val CONNECTION_MANAGER = "urn:schemas-upnp-org:service:ConnectionManager:1"

        /** 解析设备描述；服务可能挂在嵌入设备上，所以在全文里找 service */
        fun parse(location: String, xml: String): UpnpDevice? {
            val udn = XmlLite.text(xml, "UDN") ?: return null
            val base = XmlLite.text(xml, "URLBase")?.takeIf { it.isNotBlank() } ?: location
            fun control(typePrefix: String): String? = XmlLite.blocks(xml, "service")
                .firstOrNull { XmlLite.text(it, "serviceType")?.startsWith(typePrefix.dropLast(1)) == true }
                ?.let { XmlLite.text(it, "controlURL") }
                ?.let { resolve(base, it) }
            return UpnpDevice(
                udn = udn,
                name = XmlLite.text(xml, "friendlyName") ?: udn,
                manufacturer = XmlLite.text(xml, "manufacturer") ?: "",
                model = XmlLite.text(xml, "modelName") ?: "",
                location = location,
                avTransport = control(AV_TRANSPORT),
                renderingControl = control(RENDERING_CONTROL),
                connectionManager = control(CONNECTION_MANAGER),
            )
        }

        fun resolve(base: String, path: String): String = try {
            URL(URL(base), path).toString()
        } catch (e: Exception) {
            path
        }
    }
}

/** 设备回了响应但表示失败（HTTP 非 2xx / UPnP 错误）；[upnpCode] 是 SOAP fault 里的 errorCode，没有为 null。网络层失败不是这个类型 */
internal class UpnpException(message: String, val httpStatus: Int = 0, val upnpCode: Int? = null) : Exception(message)

/** SOAP 控制（同步，调用方在后台线程）；UPnP 错误码带进异常信息，进诊断 */
internal object UpnpSoap {
    const val TIMEOUT_MS = 5000

    /** 打开连接的方式：投放时换成绑定到局域网 Network 的版本，免得走蜂窝 / VPN */
    @Volatile var connector: (URL) -> URLConnection = { it.openConnection() }

    fun call(controlUrl: String, service: String, action: String, args: List<Pair<String, String>>): Map<String, String> {
        val body = buildString {
            append("<?xml version=\"1.0\" encoding=\"utf-8\"?>")
            append("<s:Envelope xmlns:s=\"http://schemas.xmlsoap.org/soap/envelope/\" ")
            append("s:encodingStyle=\"http://schemas.xmlsoap.org/soap/encoding/\"><s:Body>")
            append("<u:$action xmlns:u=\"$service\">")
            for ((k, v) in args) append("<$k>").append(XmlLite.escape(v)).append("</$k>")
            append("</u:$action></s:Body></s:Envelope>")
        }.toByteArray(Charsets.UTF_8)
        val conn = connector(URL(controlUrl)) as HttpURLConnection
        try {
            conn.connectTimeout = TIMEOUT_MS
            conn.readTimeout = TIMEOUT_MS
            conn.requestMethod = "POST"
            conn.doOutput = true
            conn.setRequestProperty("Content-Type", "text/xml; charset=\"utf-8\"")
            conn.setRequestProperty("SOAPACTION", "\"$service#$action\"")
            conn.setFixedLengthStreamingMode(body.size)
            conn.outputStream.use { it.write(body) }
            val code = conn.responseCode
            val text = (if (code in 200..299) conn.inputStream else conn.errorStream)?.use { readAll(it) } ?: ""
            if (code !in 200..299) {
                val err = XmlLite.text(text, "errorCode")
                val desc = XmlLite.text(text, "errorDescription")
                throw UpnpException(
                    "$action HTTP $code${err?.let { " upnp=$it" } ?: ""}${desc?.let { " $it" } ?: ""}",
                    code,
                    err?.trim()?.toIntOrNull(),
                )
            }
            val resp = XmlLite.text(text, "${action}Response") ?: return emptyMap()
            return Regex("<(?:[\\w.-]+:)?([\\w.-]+)(?:\\s[^>]*)?>(.*?)</", RegexOption.DOT_MATCHES_ALL)
                .findAll(resp)
                .associate { it.groupValues[1] to XmlLite.unescape(it.groupValues[2].trim()) }
        } finally {
            conn.disconnect()
        }
    }

    /** 设备描述的原始响应：解码失败时把编码头和开头字节记进日志，好判断设备回的是什么 */
    class Body(val encoding: String?, val bytes: ByteArray) {
        fun text(): String = decodeBody(bytes)

        fun summary(): String =
            "enc=${encoding ?: "-"} len=${bytes.size} head=${bytes.take(16).joinToString("") { "%02x".format(it) }}"
    }

    fun get(url: String, timeoutMs: Int = TIMEOUT_MS): Body {
        val conn = connector(URL(url)) as HttpURLConnection
        try {
            conn.connectTimeout = timeoutMs
            conn.readTimeout = timeoutMs
            // 自己声明 identity：Android 默认带 gzip 并自动解压。实测有设备回的 gzip 正文已损坏（开头 1f ef，
            // 像是把二进制当文本转过一遍 UTF-8），解压必失败；不要压缩时它多半回明文
            conn.setRequestProperty("Accept-Encoding", "identity")
            if (conn.responseCode !in 200..299) throw UpnpException("GET $url HTTP ${conn.responseCode}", conn.responseCode)
            return Body(conn.contentEncoding, conn.inputStream.use { readBytes(it) })
        } finally {
            conn.disconnect()
        }
    }

    /** 不理会 identity、照样回标准 gzip 的设备按魔数解压，否则按 UTF-8 明文 */
    internal fun decodeBody(bytes: ByteArray): String {
        if (bytes.size >= 2 && bytes[0] == 0x1f.toByte() && bytes[1] == 0x8b.toByte()) {
            return GZIPInputStream(bytes.inputStream()).use { readAll(it) }
        }
        return String(bytes, Charsets.UTF_8).removePrefix("\uFEFF")
    }

    private fun readAll(input: java.io.InputStream): String = readBytes(input).toString(Charsets.UTF_8)

    private fun readBytes(input: java.io.InputStream): ByteArray {
        val out = ByteArrayOutputStream()
        val buf = ByteArray(8192)
        var total = 0
        while (true) {
            val n = input.read(buf)
            if (n < 0) break
            total += n
            if (total > 1 shl 20) throw UpnpException("response too large")
            out.write(buf, 0, n)
        }
        return out.toByteArray()
    }

    /** "H:MM:SS(.fff)" → 毫秒；NOT_IMPLEMENTED 等返回 null */
    fun parseTime(s: String?): Long? {
        val parts = s?.trim()?.split(':') ?: return null
        if (parts.size != 3) return null
        val h = parts[0].toLongOrNull() ?: return null
        val m = parts[1].toLongOrNull() ?: return null
        val sec = parts[2].toDoubleOrNull() ?: return null
        return h * 3_600_000 + m * 60_000 + (sec * 1000).toLong()
    }

    /** 只带标题「MusicFree」的 DIDL：实时流的标题不会随切歌变化，与其停在第一首不如统一 */
    fun didl(url: String, protocolInfo: String, duration: String? = null): String =
        "<DIDL-Lite xmlns=\"urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/\" " +
            "xmlns:dc=\"http://purl.org/dc/elements/1.1/\" xmlns:upnp=\"urn:schemas-upnp-org:metadata-1-0/upnp/\">" +
            "<item id=\"0\" parentID=\"-1\" restricted=\"1\"><dc:title>MusicFree</dc:title>" +
            "<upnp:class>object.item.audioItem.musicTrack</upnp:class>" +
            "<res protocolInfo=\"${XmlLite.escape(protocolInfo)}\"${duration?.let { " duration=\"$it\"" } ?: ""}>${XmlLite.escape(url)}</res></item></DIDL-Lite>"
}
