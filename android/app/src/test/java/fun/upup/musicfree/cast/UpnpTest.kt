package `fun`.upup.musicfree.cast

import `fun`.upup.musicfree.cast.dlna.UpnpDevice
import `fun`.upup.musicfree.cast.dlna.UpnpSoap
import `fun`.upup.musicfree.cast.dlna.XmlLite
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class UpnpTest {
    private val desc = """
        <?xml version="1.0"?>
        <root xmlns="urn:schemas-upnp-org:device-1-0">
          <URLBase>http://192.168.1.9:49152/</URLBase>
          <device>
            <deviceType>urn:schemas-upnp-org:device:MediaRenderer:1</deviceType>
            <friendlyName>客厅 &amp; 音箱</friendlyName>
            <manufacturer>Xiaomi</manufacturer>
            <modelName>L05B</modelName>
            <UDN>uuid:abc</UDN>
            <deviceList><device><serviceList>
              <service><serviceType>urn:schemas-upnp-org:service:AVTransport:1</serviceType>
                <controlURL>/upnp/control/AVTransport1</controlURL></service>
              <service><serviceType>urn:schemas-upnp-org:service:RenderingControl:1</serviceType>
                <controlURL>upnp/control/RenderingControl1</controlURL></service>
            </serviceList></device></deviceList>
          </device>
        </root>
    """.trimIndent()

    @Test
    fun parsesEmbeddedServicesAgainstUrlBase() {
        val d = UpnpDevice.parse("http://192.168.1.9:49152/desc.xml", desc)!!
        assertEquals("uuid:abc", d.udn)
        assertEquals("客厅 & 音箱", d.name)
        assertEquals("http://192.168.1.9:49152/upnp/control/AVTransport1", d.avTransport)
        assertEquals("http://192.168.1.9:49152/upnp/control/RenderingControl1", d.renderingControl)
        assertNull(d.connectionManager)
    }

    @Test
    fun parsesRelTime() {
        assertEquals(3_723_500L, UpnpSoap.parseTime("1:02:03.5"))
        assertNull(UpnpSoap.parseTime("NOT_IMPLEMENTED"))
    }

    @Test
    fun decodesPlainAndGzipBodies() {
        val gz = java.io.ByteArrayOutputStream().also { o ->
            java.util.zip.GZIPOutputStream(o).use { it.write(desc.toByteArray()) }
        }.toByteArray()
        assertEquals(desc, UpnpSoap.decodeBody(desc.toByteArray()))
        assertEquals(desc, UpnpSoap.decodeBody("\uFEFF$desc".toByteArray()))
        assertEquals(desc, UpnpSoap.decodeBody(gz))
    }

    @Test
    fun didlEscapesUrl() {
        val didl = UpnpSoap.didl("http://h/a?b=1&c=2", "http-get:*:audio/flac:*")
        assertTrue(didl.contains("b=1&amp;c=2"))
        assertEquals("MusicFree", XmlLite.text(didl, "title"))
    }

    /** 描述缓存的依据：没有 AVTransport 的设备照样解析出来（可负缓存）；没有 UDN 的算解析失败（不缓存，下轮重试） */
    @Test
    fun nonRendererStillParsesButMissingUdnDoesNot() {
        val router = """
            <root><device><deviceType>urn:schemas-upnp-org:device:InternetGatewayDevice:1</deviceType>
            <UDN>uuid:router</UDN><serviceList><service>
            <serviceType>urn:schemas-upnp-org:service:Layer3Forwarding:1</serviceType><controlURL>/l3f</controlURL>
            </service></serviceList></device></root>
        """.trimIndent()
        val d = UpnpDevice.parse("http://192.168.1.1:1900/igd.xml", router)!!
        assertEquals("uuid:router", d.udn)
        assertNull(d.avTransport)
        assertNull(UpnpDevice.parse("http://192.168.1.1/", "<html>login</html>"))
    }
}
