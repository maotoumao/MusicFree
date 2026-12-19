package `fun`.upup.musicfree.cast

import `fun`.upup.musicfree.cast.dlna.UpnpDevice
import `fun`.upup.musicfree.cast.dlna.UpnpException
import `fun`.upup.musicfree.cast.dlna.UpnpSoap
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.net.ServerSocket
import kotlin.concurrent.thread

/** 设备回 UPnP 错误 → UpnpException（带错误码，算「设备拒绝」）；连不上 → 普通网络异常（不算拒绝） */
class UpnpErrorTest {
    private val fault = """
        <s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><s:Fault>
        <faultcode>s:Client</faultcode><faultstring>UPnPError</faultstring><detail>
        <UPnPError xmlns="urn:schemas-upnp-org:control-1-0"><errorCode>714</errorCode>
        <errorDescription>Illegal MIME-type</errorDescription></UPnPError></detail></s:Fault></s:Body></s:Envelope>
    """.trimIndent()

    /** 只回一次固定响应的最小 HTTP 服务 */
    private fun serveOnce(status: Int, body: String): ServerSocket {
        val server = ServerSocket(0, 1, java.net.InetAddress.getLoopbackAddress())
        thread(isDaemon = true) {
            runCatching {
                server.accept().use { s ->
                    val reader = s.getInputStream().bufferedReader()
                    var length = 0
                    while (true) {
                        val line = reader.readLine() ?: break
                        if (line.isEmpty()) break
                        if (line.lowercase().startsWith("content-length:")) length = line.substringAfter(':').trim().toInt()
                    }
                    repeat(length) { reader.read() }
                    val bytes = body.toByteArray()
                    s.getOutputStream().write(
                        ("HTTP/1.1 $status Error\r\nContent-Type: text/xml\r\nContent-Length: ${bytes.size}\r\n" +
                            "Connection: close\r\n\r\n").toByteArray() + bytes,
                    )
                    s.getOutputStream().flush()
                }
            }
        }
        return server
    }

    @Test
    fun upnpFaultCarriesErrorCode() {
        val server = serveOnce(500, fault)
        try {
            UpnpSoap.call("http://127.0.0.1:${server.localPort}/ctl", UpnpDevice.AV_TRANSPORT, "SetAVTransportURI", emptyList())
            fail("expected UpnpException")
        } catch (e: UpnpException) {
            assertEquals(500, e.httpStatus)
            assertEquals(714, e.upnpCode)
            assertTrue(CastRules.isDeviceRejection(e))
        } finally {
            server.close()
        }
    }

    @Test
    fun connectionFailureIsNotRejection() {
        val port = ServerSocket(0).use { it.localPort }
        try {
            UpnpSoap.call("http://127.0.0.1:$port/ctl", UpnpDevice.AV_TRANSPORT, "Play", emptyList())
            fail("expected network failure")
        } catch (e: Exception) {
            assertFalse(e is UpnpException)
            assertFalse(CastRules.isDeviceRejection(e))
        }
    }

    /** 回 [status] 不带 SOAP fault 的错误页：UpnpException 但没有错误码，不算拒绝（不进格式回退） */
    private fun assertPlainHttpErrorIsNotRejection(status: Int) {
        val server = serveOnce(status, "<html>Service Unavailable</html>")
        try {
            UpnpSoap.call("http://127.0.0.1:${server.localPort}/ctl", UpnpDevice.AV_TRANSPORT, "SetAVTransportURI", emptyList())
            fail("expected UpnpException")
        } catch (e: UpnpException) {
            assertEquals(status, e.httpStatus)
            assertEquals(null, e.upnpCode)
            assertFalse(CastRules.isDeviceRejection(e))
        } finally {
            server.close()
        }
    }

    @Test
    fun http500WithoutFaultIsNotRejection() = assertPlainHttpErrorIsNotRejection(500)

    @Test
    fun http503IsNotRejection() = assertPlainHttpErrorIsNotRejection(503)
}
