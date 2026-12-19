package `fun`.upup.musicfree.cast.stream

import java.io.ByteArrayOutputStream

/** 推给音箱的容器格式；预研阶段三种都做，由真机矩阵决定默认顺序 */
internal enum class StreamCodec(val key: String, val ext: String, val defaultMime: String) {
    FLAC("flac", "flac", "audio/flac"),
    WAV("wav", "wav", "audio/wav"),
    L16("l16", "pcm", "audio/L16;rate=44100;channels=2"),
    ;

    /** DIDL res / contentFeatures 的第 4 段：流式、不可 seek */
    val dlnaFeatures: String
        get() = (if (this == L16) "DLNA.ORG_PN=LPCM;" else "") +
            "DLNA.ORG_OP=00;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000"

    companion object {
        fun of(key: String): StreamCodec? = entries.firstOrNull { it.key == key }
    }
}

/**
 * 把会话 PCM 块编码成某种容器的字节流；每条 HTTP 连接一个实例（各自从头写头部）
 * 输入恒为 [StreamFormat] 格式、每块 BLOCK_FRAMES 帧的交错立体声
 */
internal sealed class StreamEncoder {
    abstract fun header(): ByteArray
    abstract fun encode(block: ShortArray): ByteArray

    /** 「伪造长度」成帧时写进 Content-Length 的值 */
    open val declaredLength: Long = FAKE_LENGTH

    class Wav : StreamEncoder() {
        override val declaredLength: Long = WAV_HEADER_SIZE + WAV_DATA_SIZE

        override fun header(): ByteArray {
            val rate = StreamFormat.SAMPLE_RATE
            val ch = StreamFormat.CHANNELS
            val b = ByteArrayOutputStream(WAV_HEADER_SIZE.toInt())
            b.ascii("RIFF")
            b.le32(WAV_DATA_SIZE + 36)
            b.ascii("WAVE")
            b.ascii("fmt ")
            b.le32(16)
            b.le16(1)
            b.le16(ch)
            b.le32(rate.toLong())
            b.le32(rate.toLong() * ch * 2)
            b.le16(ch * 2)
            b.le16(16)
            b.ascii("data")
            b.le32(WAV_DATA_SIZE)
            return b.toByteArray()
        }

        override fun encode(block: ShortArray): ByteArray {
            val out = ByteArray(block.size * 2)
            for (i in block.indices) {
                val v = block[i].toInt()
                out[i * 2] = v.toByte()
                out[i * 2 + 1] = (v shr 8).toByte()
            }
            return out
        }
    }

    /** DLNA LPCM：大端、无头 */
    class L16 : StreamEncoder() {
        override fun header(): ByteArray = ByteArray(0)

        override fun encode(block: ShortArray): ByteArray {
            val out = ByteArray(block.size * 2)
            for (i in block.indices) {
                val v = block[i].toInt()
                out[i * 2] = (v shr 8).toByte()
                out[i * 2 + 1] = v.toByte()
            }
            return out
        }
    }

    /**
     * FLAC，全部用 VERBATIM 子帧（不压缩，码率同 WAV）：预研只验证音箱接不接受 FLAC 实时流，
     * 压缩留给正式实现（MediaCodec 编码器或自写定阶预测）
     */
    class Flac : StreamEncoder() {
        private var frameNumber = 0L

        override fun header(): ByteArray {
            val b = ByteArrayOutputStream(42)
            b.ascii("fLaC")
            // 最后一个元数据块（STREAMINFO，长 34）
            b.write(0x80)
            b.write(0x00)
            b.write(0x00)
            b.write(34)
            val block = StreamFormat.BLOCK_FRAMES
            b.be16(block)
            b.be16(block)
            b.be24(0) // 最小帧长未知
            b.be24(0) // 最大帧长未知
            // 采样率 20 bit | 声道数-1 3 bit | 位深-1 5 bit | 总样本数 36 bit（0 = 未知）
            val packed = (StreamFormat.SAMPLE_RATE.toLong() shl 44) or
                ((StreamFormat.CHANNELS - 1).toLong() shl 41) or
                (15L shl 36)
            for (shift in 56 downTo 0 step 8) b.write((packed shr shift).toInt() and 0xFF)
            repeat(16) { b.write(0) } // MD5 未知
            return b.toByteArray()
        }

        override fun encode(block: ShortArray): ByteArray {
            val frames = block.size / StreamFormat.CHANNELS
            require(frames == StreamFormat.BLOCK_FRAMES) { "FLAC 块长必须是 ${StreamFormat.BLOCK_FRAMES}" }
            val b = ByteArrayOutputStream(frames * 4 + 32)
            b.write(0xFF)
            b.write(0xF8) // 同步码 + 固定块长
            b.write(0xC9) // 块长 4096（0b1100）| 采样率 44.1 kHz（0b1001）
            b.write(0x18) // 两路独立声道（0b0001）| 16 bit（0b100）
            utf8(b, frameNumber++)
            b.write(crc8(b.toByteArray()))
            for (ch in 0 until StreamFormat.CHANNELS) {
                b.write(0x02) // VERBATIM 子帧，无 wasted bits
                for (i in 0 until frames) b.be16(block[i * StreamFormat.CHANNELS + ch].toInt())
            }
            val body = b.toByteArray()
            val crc = crc16(body)
            return body + byteArrayOf((crc shr 8).toByte(), crc.toByte())
        }

        private fun utf8(b: ByteArrayOutputStream, n: Long) {
            when {
                n < 0x80 -> b.write(n.toInt())
                n < 0x800 -> {
                    b.write(0xC0 or (n shr 6).toInt())
                    b.write(0x80 or (n and 0x3F).toInt())
                }
                n < 0x10000 -> {
                    b.write(0xE0 or (n shr 12).toInt())
                    b.write(0x80 or ((n shr 6) and 0x3F).toInt())
                    b.write(0x80 or (n and 0x3F).toInt())
                }
                n < 0x200000 -> {
                    b.write(0xF0 or (n shr 18).toInt())
                    b.write(0x80 or ((n shr 12) and 0x3F).toInt())
                    b.write(0x80 or ((n shr 6) and 0x3F).toInt())
                    b.write(0x80 or (n and 0x3F).toInt())
                }
                else -> {
                    b.write(0xF8 or (n shr 24).toInt())
                    b.write(0x80 or ((n shr 18) and 0x3F).toInt())
                    b.write(0x80 or ((n shr 12) and 0x3F).toInt())
                    b.write(0x80 or ((n shr 6) and 0x3F).toInt())
                    b.write(0x80 or (n and 0x3F).toInt())
                }
            }
        }
    }

    companion object {
        const val FAKE_LENGTH = 0x7FFFFFFFL
        private const val WAV_HEADER_SIZE = 44L

        /** 约 3.4 小时；有的解析器把长度当有符号数，不用 0xFFFFFFFF */
        private const val WAV_DATA_SIZE = 0x7FFFF000L

        fun of(codec: StreamCodec): StreamEncoder = when (codec) {
            StreamCodec.FLAC -> Flac()
            StreamCodec.WAV -> Wav()
            StreamCodec.L16 -> L16()
        }

        fun crc8(data: ByteArray): Int {
            var crc = 0
            for (byte in data) {
                crc = crc xor (byte.toInt() and 0xFF)
                repeat(8) { crc = if (crc and 0x80 != 0) (crc shl 1) xor 0x07 else crc shl 1 }
                crc = crc and 0xFF
            }
            return crc
        }

        fun crc16(data: ByteArray): Int {
            var crc = 0
            for (byte in data) {
                crc = crc xor ((byte.toInt() and 0xFF) shl 8)
                repeat(8) { crc = if (crc and 0x8000 != 0) (crc shl 1) xor 0x8005 else crc shl 1 }
                crc = crc and 0xFFFF
            }
            return crc
        }
    }
}

private fun ByteArrayOutputStream.ascii(s: String) = write(s.toByteArray(Charsets.US_ASCII))

private fun ByteArrayOutputStream.le16(v: Int) {
    write(v and 0xFF)
    write((v shr 8) and 0xFF)
}

private fun ByteArrayOutputStream.le32(v: Long) {
    for (i in 0 until 4) write(((v shr (8 * i)) and 0xFF).toInt())
}

private fun ByteArrayOutputStream.be16(v: Int) {
    write((v shr 8) and 0xFF)
    write(v and 0xFF)
}

private fun ByteArrayOutputStream.be24(v: Int) {
    write((v shr 16) and 0xFF)
    write((v shr 8) and 0xFF)
    write(v and 0xFF)
}
