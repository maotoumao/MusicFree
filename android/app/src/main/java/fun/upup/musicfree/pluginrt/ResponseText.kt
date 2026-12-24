package `fun`.upup.musicfree.pluginrt

import java.io.InputStream
import java.io.OutputStream
import java.io.SequenceInputStream
import java.nio.charset.Charset
import okhttp3.MediaType

/** 按 BOM、响应头里的编码（缺省 UTF-8）解码，边读边转成合法的 UTF-8；解不了的字节换成 U+FFFD */
internal fun InputStream.copyAsUtf8(output: OutputStream, declared: Charset?) {
    val head = ByteArray(3)
    var size = 0
    while (size < head.size) {
        val count = read(head, size, head.size - size)
        if (count < 0) break
        size += count
    }
    val bom = BOMS.firstOrNull { (mark, _) -> mark.size <= size && mark.indices.all { head[it] == mark[it] } }
    val skip = bom?.first?.size ?: 0
    val text = SequenceInputStream(head.inputStream(skip, size - skip), this)
    val writer = output.writer()
    text.reader(bom?.second ?: declared ?: Charsets.UTF_8).copyTo(writer)
    writer.flush()
}

/** 标 gb2312 的内容常含 GBK 才有的字，浏览器也按 GBK 解 */
internal fun charsetOf(type: MediaType): Charset? =
    if (type.parameter("charset").equals("gb2312", true)) charset("GB18030") else type.charset()

private val BOMS = listOf(
    byteArrayOf(0xEF.toByte(), 0xBB.toByte(), 0xBF.toByte()) to Charsets.UTF_8,
    byteArrayOf(0xFE.toByte(), 0xFF.toByte()) to Charsets.UTF_16BE,
    byteArrayOf(0xFF.toByte(), 0xFE.toByte()) to Charsets.UTF_16LE,
)
