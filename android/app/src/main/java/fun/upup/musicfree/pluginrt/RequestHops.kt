package `fun`.upup.musicfree.pluginrt

import okhttp3.Cookie
import okhttp3.Headers
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response

/**
 * 一次请求在重定向链里的每一跳。规则与桌面同一套，所以不用 OkHttp 自带的跟随和 CookieJar：
 * 它的 CookieJar 非空时会整条盖掉手写的 Cookie（#670）
 */
internal class RequestHops(private val source: PluginRequest, private val jar: PluginCookies.Jar?, userAgent: String) {
    /** 手写的 Cookie；跨站后不再带 */
    private var ownCookie: String? = null
    private var next: Request
    private var followed = 0

    init {
        val headers = Headers.Builder()
        for ((name, value) in source.headers) {
            // 与 React Native 一样：头名去掉不合法的字符，头值允许非 ASCII；换行一律去掉
            val key = name.filter { it > ' ' && it < '\u007f' }
            val text = value.filter { it != '\r' && it != '\n' }
            when {
                key.isEmpty() -> Unit
                key.equals("cookie", true) -> ownCookie = text
                // 交给 OkHttp：它自己加 gzip 并解压，长度按实际的写
                key.equals("accept-encoding", true) || key.equals("content-length", true) -> Unit
                else -> headers.addUnsafeNonAscii(key, text)
            }
        }
        if (headers["user-agent"] == null) headers["User-Agent"] = userAgent
        next = Request.Builder()
            // 直接给字符串的话，OkHttp 会把 ws:// 当成 http:// 发出去
            .url(source.url.toHttpUrl())
            .headers(headers.build())
            .method(source.method, bodyFor(source.method, source.body))
            .build()
    }

    /** 当前这一跳要发的请求 */
    fun current(): Request {
        val cookie = cookieHeader(next.url)
        return if (cookie.isEmpty()) next else next.newBuilder().headers(
            next.headers.newBuilder().addUnsafeNonAscii("Cookie", cookie).build(),
        ).build()
    }

    /** 记下响应种的 Cookie；要继续跟随时准备好下一跳并返回 true */
    fun advance(response: Response): Boolean {
        val from = next.url
        jar?.store(Cookie.parseAll(from, response.headers))
        if (source.maxRedirects == 0 || response.code !in REDIRECTS) return false
        // 没有地址或不是 http(s)：原样交给插件，与 OkHttp 一致
        val to = response.header("location")?.let(from::resolve) ?: return false
        if (followed++ >= minOf(source.maxRedirects ?: MAX_REDIRECTS, MAX_REDIRECTS)) throw TooManyRedirects()

        val builder = next.newBuilder().url(to)
        // 307 / 308 原样重发，其余的除这几个方法外都改成 GET，与 OkHttp 一致
        if (response.code != 307 && response.code != 308 && next.method !in KEEPS_METHOD)
            builder.method("GET", null).removeHeader("Content-Type")
        // 插件手写的 Host 只属于第一跳的地址
        if (from.host != to.host || from.port != to.port) builder.removeHeader("Host")
        val sameSite = isSameSite(from, to)
        if (!sameSite) ownCookie = null
        // 从 https 退到 http 时也不带，避免明文发出凭据
        if (!sameSite || (from.isHttps && !to.isHttps)) builder.removeHeader("Authorization")
        next = builder.build()
        return true
    }

    /** 手写的原样在前，罐里的只补没写到的名字 */
    private fun cookieHeader(url: HttpUrl): String {
        val own = ownCookie
        val stored = jar?.match(url).orEmpty()
        if (own == null) return stored.joinToString("; ") { "${it.name}=${it.value}" }
        val names = own.split(';').mapTo(HashSet()) { it.substringBefore('=').trim() }
        return (listOf(own) + stored.filter { it.name !in names }.map { "${it.name}=${it.value}" })
            .filter { it.isNotEmpty() }
            .joinToString("; ")
    }

    class TooManyRedirects : Exception()

    companion object {
        const val MAX_REDIRECTS = 20
        private val REDIRECTS = setOf(300, 301, 302, 303, 307, 308)
        private val KEEPS_METHOD = setOf("GET", "HEAD", "PROPFIND")
        private val NEEDS_BODY = setOf("POST", "PUT", "PATCH", "PROPPATCH", "REPORT")

        /** 同一个可注册域名；IP、localhost 等没有的，主机名要相同 */
        fun isSameSite(a: HttpUrl, b: HttpUrl): Boolean =
            a.host == b.host || a.topPrivateDomain().let { it != null && it == b.topPrivateDomain() }

        private fun bodyFor(method: String, bytes: ByteArray?): RequestBody? = when {
            method == "GET" || method == "HEAD" -> null
            // 类型只由请求头决定，不让 OkHttp 改写
            bytes != null -> bytes.toRequestBody(null)
            method in NEEDS_BODY -> ByteArray(0).toRequestBody(null)
            else -> null
        }
    }
}
