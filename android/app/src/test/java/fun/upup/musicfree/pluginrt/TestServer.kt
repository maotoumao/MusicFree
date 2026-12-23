package `fun`.upup.musicfree.pluginrt

import java.io.ByteArrayOutputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread

internal class Received(val method: String, val path: String, val headers: Map<String, String>, val body: ByteArray)

/** 本机 HTTP 服务：每个连接只回一次，记下收到的请求 */
internal class TestServer(private val answer: (Received, OutputStream) -> Unit) : AutoCloseable {
    private val socket = ServerSocket(0, 200, InetAddress.getByName("127.0.0.1"))
    val received = CopyOnWriteArrayList<Received>()
    val active = AtomicInteger()
    val peak = AtomicInteger()
    val url = "http://127.0.0.1:${socket.localPort}"
    val port get() = socket.localPort

    init {
        thread(isDaemon = true) {
            runCatching { while (true) socket.accept().let { client -> thread(isDaemon = true) { serve(client) } } }
        }
    }

    private fun serve(client: Socket) = runCatching {
        client.use {
            peak.accumulateAndGet(active.incrementAndGet(), ::maxOf)
            try {
                val input = it.getInputStream().buffered()
                val head = ByteArrayOutputStream()
                while (!head.toString("UTF-8").endsWith("\r\n\r\n")) head.write(input.read().also { b -> check(b >= 0) })
                val lines = head.toString("UTF-8").trim().lines()
                val headers = lines.drop(1).associate { line ->
                    line.substringBefore(':').lowercase() to line.substringAfter(':').trim()
                }
                val body = ByteArray(headers["content-length"]?.toInt() ?: 0)
                var read = 0
                while (read < body.size) read += input.read(body, read, body.size - read)
                val (method, path) = lines[0].split(' ')
                val request = Received(method, path, headers, body)
                received.add(request)
                answer(request, it.getOutputStream())
            } finally {
                active.decrementAndGet()
            }
        }
    }

    override fun close() = socket.close()
}

internal fun OutputStream.reply(status: Int = 200, vararg headers: String, body: ByteArray = ByteArray(0)) {
    val head = listOf("HTTP/1.1 $status X", "Connection: close", "Content-Length: ${body.size}") + headers
    write((head.joinToString("\r\n") + "\r\n\r\n").toByteArray())
    write(body)
    flush()
}
