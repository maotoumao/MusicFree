package `fun`.upup.musicfree.cast

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CastDiagnosticsTest {
    @Test
    fun ringBufferKeepsOnlyLatestLines() {
        val d = CastDiagnostics(capacity = 5) { 0L }
        repeat(12) { d.log("line $it") }
        val lines = d.snapshot()
        assertEquals(5, lines.size)
        assertTrue(lines.first().endsWith("line 7"))
        assertTrue(lines.last().endsWith("line 11"))
    }

    @Test
    fun overlongLineIsTruncated() {
        val d = CastDiagnostics(capacity = 5) { 0L }
        d.log("x".repeat(10_000))
        assertTrue(d.snapshot().single().length < 2100)
    }

    @Test
    fun pluginSourceUrlsAreRedactedButLanUrlsKept() {
        val d = CastDiagnostics(capacity = 10) { 0L }
        d.log("desc http://192.168.1.9:49152/desc.xml ok")
        d.log("GET /cast/abc.flac url=http://10.0.0.5:8080/cast/abc.flac")
        d.log("oops https://m701.music.126.net/2026/a.mp3?vuutv=token&x=1 leaked")
        d.log("cdn http://ws.stream.qqmusic.qq.com/C400.m4a?guid=1 and rtsp://example.com/live")
        d.log("public ip http://8.8.8.8/a.mp3")
        val text = d.export("devices:\n  TV | http://172.20.1.2:1400/xml")
        assertTrue(text.contains("http://192.168.1.9:49152/desc.xml"))
        assertTrue(text.contains("http://10.0.0.5:8080/cast/abc.flac"))
        assertTrue(text.contains("http://172.20.1.2:1400/xml"))
        assertFalse(text.contains("music.126.net"))
        assertFalse(text.contains("vuutv"))
        assertFalse(text.contains("qqmusic"))
        assertFalse(text.contains("example.com"))
        assertFalse(text.contains("8.8.8.8"))
        assertTrue(text.contains("oops [url] leaked"))
    }

    @Test
    fun lanHostRecognition() {
        assertTrue(CastDiagnostics.isLanHost("192.168.0.1"))
        assertTrue(CastDiagnostics.isLanHost("172.31.255.1"))
        assertTrue(CastDiagnostics.isLanHost("tv.local"))
        assertFalse(CastDiagnostics.isLanHost("172.32.0.1"))
        assertFalse(CastDiagnostics.isLanHost("192.168.1"))
        assertFalse(CastDiagnostics.isLanHost("music.example.com"))
    }
}
