package `fun`.upup.musicfree.cast

import `fun`.upup.musicfree.cast.stream.StreamEncoder
import `fun`.upup.musicfree.cast.stream.StreamFormat
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File
import kotlin.math.PI
import kotlin.math.sin

class StreamEncodersTest {
    private fun sineBlock(index: Int): ShortArray {
        val n = StreamFormat.BLOCK_FRAMES
        return ShortArray(n * 2) { i ->
            val t = (index * n + i / 2).toDouble() / StreamFormat.SAMPLE_RATE
            val f = if (i % 2 == 0) 440.0 else 660.0
            (sin(2 * PI * f * t) * 12000).toInt().toShort()
        }
    }

    @Test
    fun crcMatchesFlacReferenceValues() {
        // "123456789" 的 CRC-8 (poly 0x07) = 0xF4，CRC-16 (poly 0x8005, init 0) = 0xFEE8
        val data = "123456789".toByteArray()
        assertEquals(0xF4, StreamEncoder.crc8(data))
        assertEquals(0xFEE8, StreamEncoder.crc16(data))
    }

    @Test
    fun wavHeaderDeclaresStreamFormat() {
        val h = StreamEncoder.Wav().header()
        assertEquals(44, h.size)
        assertEquals("RIFF", String(h, 0, 4))
        assertEquals(44100, (h[24].toInt() and 0xFF) or ((h[25].toInt() and 0xFF) shl 8) or ((h[26].toInt() and 0xFF) shl 16))
    }

    @Test
    fun l16IsBigEndian() {
        val b = StreamEncoder.L16().encode(shortArrayOf(0x1234, -2))
        assertEquals(listOf(0x12, 0x34, 0xFF, 0xFE), b.map { it.toInt() and 0xFF })
    }

    /** 写出 3 秒样本到临时目录，供人工用 ffmpeg 交叉校验（见 cast-probe 交付说明） */
    @Test
    fun writesSampleFiles() {
        val dir = File(System.getProperty("java.io.tmpdir"), "cast-probe-samples").apply { mkdirs() }
        val blocks = 3 * StreamFormat.SAMPLE_RATE / StreamFormat.BLOCK_FRAMES
        for ((name, enc) in listOf("sample.flac" to StreamEncoder.Flac(), "sample.wav" to StreamEncoder.Wav(), "sample.l16" to StreamEncoder.L16())) {
            File(dir, name).outputStream().use { out ->
                out.write(enc.header())
                repeat(blocks) { out.write(enc.encode(sineBlock(it))) }
            }
        }
        assertEquals(true, File(dir, "sample.flac").length() > 0)
    }
}
