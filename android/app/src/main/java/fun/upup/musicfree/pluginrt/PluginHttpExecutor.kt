package `fun`.upup.musicfree.pluginrt

import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.Inet4Address
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import okhttp3.Call
import okhttp3.Callback
import okhttp3.CookieJar
import okhttp3.Dispatcher
import okhttp3.Dns
import okhttp3.OkHttpClient
import okhttp3.Response

/** 插件实例的完整身份：哪个运行时、哪个槽、第几代 */
internal data class InstanceKey(val rt: Int, val pid: Int, val igen: Int)

/** 插件发出的一次请求；字段含义见 src/pluginRuntime/protocol.ts 的 RequestSpec */
internal class PluginRequest(
    val url: String,
    val method: String,
    val headers: List<Pair<String, String>>,
    val body: ByteArray?,
    /** 毫秒，0 = 插件不限时 */
    val timeoutMs: Long,
    val maxRedirects: Int?,
    val maxContentLength: Long?,
    val withCredentials: Boolean,
    val asText: Boolean,
    val family: Int?,
)

internal class PluginResponse(
    val status: Int,
    val statusText: String,
    /** 名字小写；set-cookie 每条单独一个元素 */
    val headers: Map<String, List<String>>,
    val finalUrl: String,
    /** 由 [ResponseSink.openBody] 打开，已写完 */
    val body: OutputStream,
    val isText: Boolean,
)

/** 失败时插件看到的错误码与原文；cause 是真实原因，只供排查 */
internal class PluginRequestError(val code: String, val message: String, val cause: String?)

internal interface ResponseSink {
    /** 响应体写到哪；放 Java 堆会被几个大响应撑爆。没走到 onResponse 的由执行器 close */
    fun openBody(): OutputStream
    fun onResponse(from: InstanceKey, rid: Int, response: PluginResponse)
    fun onError(from: InstanceKey, rid: Int, error: PluginRequestError)
}

/** 执行插件的网络请求：授权、超时、重定向、Cookie、内存额度。任意线程可调用 */
internal class PluginHttpExecutor(
    base: OkHttpClient,
    private val cookies: PluginCookies,
    private val userAgent: String,
    private val timers: ScheduledExecutorService,
    private val sink: ResponseSink,
    private val budget: ResponseBudget = ResponseBudget(),
    private val hardLimitMs: Long = 120_000,
) {
    private class Key(val rt: Int, val rid: Int) {
        override fun hashCode() = rt * 31 + rid
        override fun equals(other: Any?) = other is Key && other.rt == rt && other.rid == rid
    }

    // 连接池与 App 共用；排队单独一套（总 64、每主机 5），插件请求挤不掉 App 自己的
    private val client = base.newBuilder()
        .cache(null)
        .cookieJar(CookieJar.NO_COOKIES)
        .followRedirects(false)
        .dispatcher(Dispatcher())
        // 时限自己管：从真正开始执行算起，覆盖整条重定向链
        .callTimeout(0, TimeUnit.MILLISECONDS)
        .connectTimeout(0, TimeUnit.MILLISECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .writeTimeout(0, TimeUnit.MILLISECONDS)
        .addInterceptor { chain ->
            chain.request().tag(Task::class.java)?.begin()
            chain.proceed(chain.request())
        }
        .build()
    private val ipv4 by lazy { client.newBuilder().dns(FamilyDns(base.dns, 4)).build() }
    private val ipv6 by lazy { client.newBuilder().dns(FamilyDns(base.dns, 6)).build() }

    /** 值是插件 id，空串表示不用 Cookie 罐（探测加载） */
    private val grants = ConcurrentHashMap<InstanceKey, String>()
    private val tasks = ConcurrentHashMap<Key, Task>()

    fun grant(instance: InstanceKey, pluginId: String) {
        grants[instance] = pluginId
    }

    fun revoke(instance: InstanceKey) {
        grants.remove(instance)
        tasks.values.filter { it.from == instance }.forEach(Task::drop)
    }

    fun revokeRuntime(rt: Int) {
        grants.keys.removeAll { it.rt == rt }
        tasks.values.filter { it.from.rt == rt }.forEach(Task::drop)
    }

    fun clearCookies(pluginId: String) = cookies.clear(pluginId)

    fun execute(from: InstanceKey, rid: Int, request: PluginRequest) {
        val pluginId = grants[from] ?: return
        val task = Task(from, rid, request, pluginId)
        tasks[Key(from.rt, rid)] = task
        // 登记期间可能刚好被撤销
        if (grants.containsKey(from)) task.start() else task.drop()
    }

    fun abort(from: InstanceKey, rid: Int) {
        tasks[Key(from.rt, rid)]?.cancel()
    }

    /** 插件侧已取走响应，占的额度可以还了 */
    fun acknowledge(from: InstanceKey, rid: Int) {
        tasks[Key(from.rt, rid)]?.acknowledge()
    }

    private inner class Task(
        val from: InstanceKey,
        private val rid: Int,
        private val request: PluginRequest,
        private val pluginId: String,
    ) : Callback {
        private val lease = budget.Lease()
        private val begun = AtomicBoolean()
        private val submittedAt = System.nanoTime()
        /** 已给过回应，或插件已不要了 */
        private val settled = AtomicBoolean()
        private lateinit var hops: RequestHops
        private val limit = minOf(request.maxContentLength ?: Long.MAX_VALUE, ResponseBudget.LARGE_BYTES)

        // 下面三个在 this 上加锁读写
        private var call: Call? = null
        private var deadline: ScheduledFuture<*>? = null
        private var released = false

        fun start() {
            expireAfter(hardLimitMs)
            try {
                val jar = if (request.withCredentials && pluginId.isNotEmpty()) cookies.jar(pluginId) else null
                hops = RequestHops(request, jar, userAgent)
            } catch (e: IllegalArgumentException) {
                // 地址不合法、不是 http(s)、方法名不合法
                return fail(e)
            }
            enqueue()
        }

        /** 轮到执行时才开始算插件自己的时限，同主机排队的时间不算 */
        fun begin() {
            if (!begun.compareAndSet(false, true)) return
            if (request.timeoutMs in 1 until hardLimitLeft()) expireAfter(request.timeoutMs)
        }

        /** 硬顶从提交算起，包括响应送出后等确认的时间 */
        private fun hardLimitLeft() = hardLimitMs - TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - submittedAt)

        fun cancel() {
            if (settled.compareAndSet(false, true)) release()
        }

        /** 还没送出响应的确认不算数 */
        fun acknowledge() {
            if (settled.get()) release()
        }

        /** 实例没了：不管到哪一步都收回 */
        fun drop() {
            settled.set(true)
            release()
        }

        @Synchronized
        fun release() {
            if (released) return
            released = true
            tasks.remove(Key(from.rt, rid))
            lease.close()
            deadline?.cancel(false)
            call?.cancel()
        }

        private fun expireAfter(ms: Long) = synchronized(this) {
            if (released) return
            deadline?.cancel(false)
            deadline = timers.schedule(::expire, ms, TimeUnit.MILLISECONDS)
        }

        /** 响应已经送出的只收回额度，不再报错 */
        private fun expire() {
            fail(IOException("timeout"))
            release()
        }

        private fun enqueue() {
            val next = hops.current().newBuilder().tag(Task::class.java, this).build()
            val http = when (request.family) {
                4 -> ipv4
                6 -> ipv6
                else -> client
            }
            synchronized(this) {
                if (released) return
                call = http.newCall(next).also { it.enqueue(this) }
            }
        }

        override fun onFailure(call: Call, e: IOException) = fail(e)

        override fun onResponse(call: Call, response: Response) {
            // 刚好被撤销或取消：不再往 Cookie 罐里写
            if (synchronized(this) { released }) return response.close()
            try {
                val redirected = response.use { hops.advance(it).also { follow -> if (!follow) deliver(response) } }
                if (redirected) enqueue()
            } catch (e: RequestHops.TooManyRedirects) {
                fail(e, "ERR_FR_TOO_MANY_REDIRECTS", "Maximum number of redirects exceeded")
            } catch (e: TooLarge) {
                fail(e, "ERR_BAD_RESPONSE", "maxContentLength size of $limit exceeded")
            } catch (e: Exception) {
                fail(e)
            }
        }

        private fun deliver(response: Response) {
            val headers = response.headers.names().associate { name ->
                val values = response.headers.values(name)
                val key = name.lowercase()
                key to if (key == "set-cookie") values else listOf(values.joinToString(", "))
            }
            val url = response.request.url.toString()
            val body = sink.openBody()
            var delivered = false
            try {
                read(response, body)
                if (!settled.compareAndSet(false, true)) return
                // 之后只等插件侧确认，插件自己的时限不再适用
                expireAfter(hardLimitLeft())
                delivered = true
                sink.onResponse(
                    from,
                    rid,
                    PluginResponse(response.code, response.message, headers, url, body, request.asText),
                )
            } finally {
                if (!delivered) body.close()
            }
        }

        private fun read(response: Response, output: OutputStream) {
            val body = response.body ?: return
            if (request.method != "HEAD" && body.contentLength() > limit) throw TooLarge()
            acquired(lease.acquireSmall())
            Metered(body.byteStream()).run {
                if (request.asText) copyAsUtf8(output, body.contentType()?.let(::charsetOf)) else copyTo(output)
            }
        }

        private fun acquired(granted: Boolean) {
            if (!granted) throw IOException("canceled")
        }

        /** 边读边查上限；读满基础额度后要拿到大额度才继续 */
        private inner class Metered(private val source: InputStream) : InputStream() {
            private var total = 0L

            override fun read(): Int = ByteArray(1).let { if (read(it, 0, 1) < 0) -1 else it[0].toInt() and 0xFF }

            override fun read(bytes: ByteArray, offset: Int, length: Int): Int {
                val count = source.read(bytes, offset, length)
                if (count <= 0) return count
                val before = total
                total += count
                if (total > limit) throw TooLarge()
                if (before <= ResponseBudget.SMALL_BYTES && total > ResponseBudget.SMALL_BYTES)
                    acquired(lease.acquireLarge())
                return count
            }
        }

        private fun fail(e: Exception, code: String = "ERR_NETWORK", message: String = "Network Error") {
            if (!settled.compareAndSet(false, true)) return
            release()
            sink.onError(from, rid, PluginRequestError(code, message, e.toString()))
        }
    }

    private class TooLarge : Exception()

    /** 只用指定的 IP 版本；一个都没有时不强求，请求照常发出 */
    private class FamilyDns(private val dns: Dns, private val family: Int) : Dns {
        override fun lookup(hostname: String) = dns.lookup(hostname).let { all ->
            all.filter { (it is Inet4Address) == (family == 4) }.ifEmpty { all }
        }
    }
}
