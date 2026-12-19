package `fun`.upup.musicfree.cast.stream

import android.util.Log
import java.io.BufferedOutputStream
import java.io.InputStream
import java.io.OutputStream
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.SocketException
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference
import kotlin.concurrent.thread

/** 响应成帧方式：真机兼容的另一个变量（swyh-rs / Sonos / HEOS 各有偏好） */
internal enum class StreamFraming(val key: String) {
    CHUNKED("chunked"),

    /** 伪造一个很大的 Content-Length */
    LENGTH("length"),

    /** 不给长度，写完即关连接 */
    CLOSE("close"),
    ;

    companion object {
        fun of(key: String): StreamFraming? = entries.firstOrNull { it.key == key }
    }
}

/**
 * 局域网 HTTP 推流服务（预研原型）：只服务一条当前流 `/cast/<token>.<ext>`。
 * - 新的 GET 顶掉旧连接（「最新者胜」，预研记录音箱的重复探测行为）
 * - HEAD 只回头部、不消费数据；Range 一律按 200 整流回，记进诊断
 * - 每条连接一个线程：从 [CastStream] 取块 → 编码 → 按成帧方式写出
 */
internal class StreamServer(private val diag: (String) -> Unit) {
    class Route(
        val token: String,
        val codec: StreamCodec,
        val mime: String,
        val framing: StreamFraming,
        val stream: CastStream,
        /** 一条 GET 开始取流、发出第一个字节之前调用（在该连接的线程上） */
        val onGet: () -> Unit = {},
    )

    private var server: ServerSocket? = null
    private val route = AtomicReference<Route?>(null)
    private val current = AtomicReference<Socket?>(null)

    /** current / connected / clientActive 三者一起变，避免新旧连接交替时时钟被旧线程冻住 */
    private val connLock = Any()
    private val requests = AtomicInteger(0)

    /** 所有在服务中的连接（含还在读请求头的），close 时一并关掉，不留阻塞在读上的线程 */
    private val sockets = java.util.Collections.newSetFromMap(java.util.concurrent.ConcurrentHashMap<Socket, Boolean>())

    @Volatile
    private var closed = false

    val port: Int get() = server?.localPort ?: 0
    val requestCount: Int get() = requests.get()

    @Volatile
    var connected = false
        private set

    fun start(preferredPort: Int) {
        if (server != null) return
        val s = ServerSocket()
        s.reuseAddress = true
        try {
            s.bind(InetSocketAddress(preferredPort))
        } catch (e: SocketException) {
            s.bind(InetSocketAddress(0))
        }
        server = s
        thread(name = "MusicFreeCastHttp", isDaemon = true) { acceptLoop(s) }
    }

    fun setRoute(r: Route?) {
        val old = route.getAndSet(r)
        dropCurrent(old)
    }

    fun close() {
        closed = true
        val old = route.getAndSet(null)
        dropCurrent(old)
        server?.closeQuietly()
        server = null
        sockets.forEach { it.closeQuietly() }
        sockets.clear()
    }

    /** 关掉当前取流连接（音箱连着却不读时用），之后音箱要重新 GET */
    fun dropConnection() = dropCurrent(route.get())

    private fun dropCurrent(old: Route?) {
        val prev = synchronized(connLock) {
            current.getAndSet(null)?.also {
                connected = false
                old?.stream?.setClientActive(false)
            }
        }
        prev?.closeQuietly()
    }

    private fun acceptLoop(s: ServerSocket) {
        while (!closed) {
            val socket = try {
                s.accept()
            } catch (e: Exception) {
                if (!closed) Log.w(TAG, "accept failed", e)
                return
            }
            // 局域网里任何设备都能连：限并发，超出直接关
            if (closed || sockets.size >= MAX_CONNECTIONS) {
                socket.closeQuietly()
                continue
            }
            sockets.add(socket)
            thread(name = "MusicFreeCastConn", isDaemon = true) {
                try {
                    serve(socket)
                } finally {
                    sockets.remove(socket)
                }
            }
        }
    }

    private fun serve(socket: Socket) {
        try {
            socket.soTimeout = 15_000
            socket.tcpNoDelay = true
            val req = readRequest(socket.getInputStream()) ?: return socket.closeQuietly()
            requests.incrementAndGet()
            val ua = req.headers["user-agent"] ?: "-"
            val range = req.headers["range"]
            diag("${req.method} ${req.path} http/${req.version} ua=$ua" +
                (range?.let { " range=$it" } ?: "") +
                (req.headers["getcontentfeatures.dlna.org"]?.let { " getcf=$it" } ?: "") +
                (req.headers["icy-metadata"]?.let { " icy=$it" } ?: ""))
            val r = route.get()
            if (r == null || req.path != "/cast/${r.token}.${r.codec.ext}") {
                write(socket.getOutputStream(), "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                return socket.closeQuietly()
            }
            if (req.method != "GET" && req.method != "HEAD") {
                write(socket.getOutputStream(), "HTTP/1.1 405 Method Not Allowed\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                return socket.closeQuietly()
            }
            val framing = if (r.framing == StreamFraming.CHUNKED && req.version == "1.0") StreamFraming.CLOSE else r.framing
            val encoder = StreamEncoder.of(r.codec)
            val head = StringBuilder()
                .append("HTTP/1.1 200 OK\r\n")
                .append("Content-Type: ${r.mime}\r\n")
                .append("Server: Android UPnP/1.0 DLNADOC/1.50 MusicFree\r\n")
                .append("transferMode.dlna.org: Streaming\r\n")
                .append("contentFeatures.dlna.org: ${r.codec.dlnaFeatures}\r\n")
                .append("Cache-Control: no-cache\r\n")
                .append("Accept-Ranges: none\r\n")
            when (framing) {
                StreamFraming.CHUNKED -> head.append("Transfer-Encoding: chunked\r\n")
                StreamFraming.LENGTH -> head.append("Content-Length: ${encoder.declaredLength}\r\n")
                StreamFraming.CLOSE -> Unit
            }
            head.append("Connection: close\r\n\r\n")
            val out = BufferedOutputStream(socket.getOutputStream(), 64 * 1024)
            write(out, head.toString())
            if (req.method == "HEAD") {
                out.flush()
                return socket.closeQuietly()
            }
            pump(socket, out, r, encoder, framing)
        } catch (e: Exception) {
            diag("conn end: ${e.javaClass.simpleName} ${e.message ?: ""}")
            socket.closeQuietly()
        }
    }

    private fun pump(socket: Socket, out: OutputStream, r: Route, encoder: StreamEncoder, framing: StreamFraming) {
        val prev = synchronized(connLock) {
            // 读请求头期间路由已换（切格式 / 重开流）：旧 token 的请求不能顶掉新连接
            if (closed || route.get() !== r) return socket.closeQuietly()
            val old = current.getAndSet(socket)
            connected = true
            r.stream.onClientConnected()
            r.stream.setClientActive(true)
            old
        }
        // 旧连接最多再发完手上那一块，之后的数据都归这条连接
        r.onGet()
        prev?.let {
            diag("new GET replaces previous connection")
            it.closeQuietly()
        }
        val started = System.nanoTime()
        var bytes = 0L
        try {
            bytes += emit(out, encoder.header(), framing)
            out.flush()
            while (!closed && current.get() === socket && route.get() === r) {
                val block = r.stream.nextBlock()
                if (block == null) {
                    out.flush()
                    // 只有还是当前连接时才记：被新连接顶掉的旧连接不能把位置写回去
                    if (current.get() === socket) r.stream.markFlushed()
                    // 暂停时退避，免得长时间暂停也每 15ms 唤醒一次
                    Thread.sleep(if (r.stream.isPaused) PAUSED_IDLE_MS else PUMP_IDLE_MS)
                    continue
                }
                bytes += emit(out, encoder.encode(block), framing)
            }
        } finally {
            // 诊断：这条连接交给输出流多少数据、撑了多久（含断开时还没 flush 出去的，音箱未必读完）
            diag("conn stats: $bytes bytes in ${(System.nanoTime() - started) / 1_000_000} ms")
            val wasCurrent = synchronized(connLock) {
                current.compareAndSet(socket, null).also {
                    if (it) {
                        connected = false
                        r.stream.setClientActive(false)
                    }
                }
            }
            if (wasCurrent) diag("stream connection closed")
            socket.closeQuietly()
        }
    }

    private fun emit(out: OutputStream, data: ByteArray, framing: StreamFraming): Int {
        if (data.isEmpty()) return 0
        if (framing == StreamFraming.CHUNKED) {
            out.write("${Integer.toHexString(data.size)}\r\n".toByteArray(Charsets.US_ASCII))
            out.write(data)
            out.write(CRLF)
        } else {
            out.write(data)
        }
        return data.size
    }

    private class Request(val method: String, val path: String, val version: String, val headers: Map<String, String>)

    private fun readRequest(input: InputStream): Request? {
        val lines = ArrayList<String>()
        val line = StringBuilder()
        var total = 0
        while (true) {
            val c = input.read()
            if (c < 0) return null
            if (++total > MAX_HEADER_BYTES) return null
            if (c == '\n'.code) {
                val l = line.toString().trimEnd('\r')
                if (l.isEmpty()) break
                lines.add(l)
                line.setLength(0)
            } else {
                line.append(c.toChar())
            }
        }
        val first = lines.firstOrNull()?.split(' ') ?: return null
        if (first.size < 3) return null
        val headers = HashMap<String, String>()
        for (h in lines.drop(1)) {
            val i = h.indexOf(':')
            if (i > 0) headers[h.substring(0, i).trim().lowercase()] = h.substring(i + 1).trim()
        }
        val version = first[2].substringAfter("HTTP/", "1.1")
        return Request(first[0].uppercase(), first[1].substringBefore('?'), version, headers)
    }

    private fun write(out: OutputStream, s: String) {
        out.write(s.toByteArray(Charsets.US_ASCII))
        out.flush()
    }

    private companion object {
        const val TAG = "MusicFreeCast"
        const val PUMP_IDLE_MS = 15L
        const val PAUSED_IDLE_MS = 100L
        const val MAX_HEADER_BYTES = 16 * 1024
        const val MAX_CONNECTIONS = 8
        val CRLF = "\r\n".toByteArray(Charsets.US_ASCII)
    }
}

private fun java.io.Closeable.closeQuietly() {
    try {
        close()
    } catch (_: Exception) {
    }
}
