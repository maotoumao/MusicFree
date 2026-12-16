package `fun`.upup.musicfree.archive

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.ByteArrayOutputStream
import java.io.FileOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.charset.Charset
import java.security.MessageDigest
import java.util.zip.CRC32
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

class ZipArchiveTest {

    @get:Rule
    val tmp = TemporaryFolder()

    private fun zipOf(vararg entries: Pair<String, ByteArray>): File = zipOf(Charsets.UTF_8, *entries)

    private fun zipOf(charset: Charset, vararg entries: Pair<String, ByteArray>): File {
        val f = tmp.newFile()
        ZipOutputStream(FileOutputStream(f), charset).use { zos ->
            for ((name, data) in entries) {
                zos.putNextEntry(ZipEntry(name))
                zos.write(data)
                zos.closeEntry()
            }
        }
        return f
    }

    private fun expectCode(code: String, block: () -> Unit) {
        try {
            block()
            fail("expected $code")
        } catch (e: ArchiveException) {
            assertEquals(code, e.code)
        }
    }

    private fun sha1(data: ByteArray) =
        MessageDigest.getInstance("SHA-1").digest(data).joinToString("") { "%02x".format(it) }

    @Test
    fun `list 原样列出条目且超过上限即失败`() {
        val zip = zipOf("manifest.json" to "{}".toByteArray(), "ir/" to ByteArray(0), "../evil.wav" to ByteArray(3))
        val entries = ZipArchive.list(zip.path, 32)
        assertEquals(listOf("manifest.json", "ir/", "../evil.wav"), entries.map { it.name })
        assertTrue(entries[1].isDirectory)
        expectCode(ZipArchive.E_LIMIT) { ZipArchive.list(zip.path, 2) }
    }

    @Test
    fun `readText 按 UTF-8 读出并支持中文条目名`() {
        val zip = zipOf("音效/说明.json" to "{\"name\":\"大厅\"}".toByteArray(Charsets.UTF_8))
        assertEquals("音效/说明.json", ZipArchive.list(zip.path, 8).single().name)
        assertEquals("{\"name\":\"大厅\"}", ZipArchive.readText(zip.path, "音效/说明.json", 1024))
    }

    @Test
    fun `zip bomb 按实际解压字节截停`() {
        // 8 MB 的 0 压缩后只有几 KB，声明大小不可信，必须按读出字节计
        val zip = zipOf("bomb.json" to ByteArray(8 * 1024 * 1024))
        assertTrue(zip.length() < 64 * 1024)
        expectCode(ZipArchive.E_LIMIT) { ZipArchive.readText(zip.path, "bomb.json", 256 * 1024) }
        val dest = tmp.newFolder()
        expectCode(ZipArchive.E_LIMIT) { ZipArchive.extract(zip.path, "bomb.json", dest.path, 1024 * 1024) }
        assertEquals("超限后不留临时文件", 0, dest.listFiles()!!.size)
    }

    @Test
    fun `恰好等于上限可以读`() {
        val zip = zipOf("a.txt" to ByteArray(100) { 'x'.code.toByte() })
        assertEquals(100, ZipArchive.readText(zip.path, "a.txt", 100).length)
        expectCode(ZipArchive.E_LIMIT) { ZipArchive.readText(zip.path, "a.txt", 99) }
    }

    @Test
    fun `条目不存在或只是目录都算 NOT_FOUND，且不做目录名回退`() {
        val zip = zipOf("ir/" to ByteArray(0), "ir/a.wav" to ByteArray(4))
        expectCode(ZipArchive.E_NOT_FOUND) { ZipArchive.readText(zip.path, "missing.json", 10) }
        expectCode(ZipArchive.E_NOT_FOUND) { ZipArchive.readText(zip.path, "ir", 10) }
        expectCode(ZipArchive.E_NOT_FOUND) { ZipArchive.readText(zip.path, "ir/", 10) }
        expectCode(ZipArchive.E_NOT_FOUND) { ZipArchive.extract(zip.path, "./ir/a.wav", tmp.newFolder().path, 10) }
    }

    @Test
    fun `不是 zip 或已损坏算 INVALID，文件不存在算 IO`() {
        val garbage = tmp.newFile().apply { writeText("definitely not a zip") }
        expectCode(ZipArchive.E_INVALID) { ZipArchive.list(garbage.path, 8) }
        val good = zipOf("a.txt" to ByteArray(4096) { it.toByte() })
        val truncated = tmp.newFile().apply { writeBytes(good.readBytes().copyOf((good.length() / 2).toInt())) }
        expectCode(ZipArchive.E_INVALID) { ZipArchive.list(truncated.path, 8) }
        expectCode(ZipArchive.E_IO) { ZipArchive.list(File(tmp.root, "nope.zip").path, 8) }
    }

    @Test
    fun `extract 以 sha1 命名，扩展名只取合法后缀，路径穿越的条目名不影响落盘位置`() {
        val wav = ByteArray(1000) { (it * 7).toByte() }
        val zip = zipOf("ir/Hall.WAV" to wav, "../../evil" to wav, "x/y.bad-ext!" to wav, "/abs/z.toolongext" to wav)
        val dest = tmp.newFolder("fx-ir")
        val hash = sha1(wav)

        val a = ZipArchive.extract(zip.path, "ir/Hall.WAV", dest.path, 10_000)
        assertEquals(File(dest, "$hash.wav").absolutePath, a.path)
        assertEquals(hash, a.sha1)
        assertEquals(1000L, a.size)
        assertTrue(File(a.path).readBytes().contentEquals(wav))

        val b = ZipArchive.extract(zip.path, "../../evil", "file://" + dest.path, 10_000)
        assertEquals(File(dest, hash).absolutePath, b.path)
        assertEquals(File(dest, hash).absolutePath, ZipArchive.extract(zip.path, "x/y.bad-ext!", dest.path, 10_000).path)
        assertEquals(File(dest, hash).absolutePath, ZipArchive.extract(zip.path, "/abs/z.toolongext", dest.path, 10_000).path)

        // 目标目录里只有 sha1 命名的文件，没有临时文件残留，也没有写到 dest 之外
        assertEquals(setOf("$hash.wav", hash), dest.list()!!.toSet())
        assertFalse(File(tmp.root, "evil").exists())
    }

    @Test
    fun `create 打包文本与文件后可读回，并覆盖已有文件`() {
        val src = tmp.newFile("hall.wav").apply { writeBytes(ByteArray(10) { it.toByte() }) }
        val dest = File(tmp.root, "out/pack.mfeffect")
        ZipArchive.create(
            dest.path,
            listOf(
                ZipArchive.Source("manifest.json", null, "{\"name\":\"中文\"}"),
                ZipArchive.Source("ir/hall.wav", src.path, null),
            ),
        )
        assertEquals(listOf("manifest.json", "ir/hall.wav"), ZipArchive.list(dest.path, 8).map { it.name })
        assertEquals("{\"name\":\"中文\"}", ZipArchive.readText(dest.path, "manifest.json", 1024))

        ZipArchive.create(dest.path, listOf(ZipArchive.Source("only.txt", null, "1")))
        assertEquals(listOf("only.txt"), ZipArchive.list(dest.path, 8).map { it.name })
        assertEquals(setOf("pack.mfeffect"), dest.parentFile!!.list()!!.toSet())
    }

    @Test
    fun `create 来源不合法或重复条目名算 INVALID，来源文件不存在算 NOT_FOUND`() {
        val dest = File(tmp.root, "bad.zip").path
        expectCode(ZipArchive.E_INVALID) { ZipArchive.create(dest, listOf(ZipArchive.Source("a", null, null))) }
        expectCode(ZipArchive.E_INVALID) { ZipArchive.create(dest, listOf(ZipArchive.Source("a", "/x", "t"))) }
        expectCode(ZipArchive.E_INVALID) {
            ZipArchive.create(dest, listOf(ZipArchive.Source("a", null, "1"), ZipArchive.Source("a", null, "2")))
        }
        expectCode(ZipArchive.E_NOT_FOUND) {
            ZipArchive.create(dest, listOf(ZipArchive.Source("a", File(tmp.root, "missing").path, null)))
        }
        assertFalse("失败不留目标文件", File(dest).exists())
        assertEquals("失败不留临时文件", 0, tmp.root.listFiles()!!.count { it.name.startsWith("create-") })
    }

    @Test
    fun `GBK 条目名（无 UTF-8 标志）回退按 GBK 解码`() {
        val wav = ByteArray(64) { it.toByte() }
        val zip = zipOf(
            Charset.forName("GBK"),
            "说明.json" to "{\"name\":\"大厅\"}".toByteArray(Charsets.UTF_8),
            "音效/大厅.wav" to wav,
        )
        assertEquals(listOf("说明.json", "音效/大厅.wav"), ZipArchive.list(zip.path, 8).map { it.name })
        assertEquals("{\"name\":\"大厅\"}", ZipArchive.readText(zip.path, "说明.json", 1024))
        val r = ZipArchive.extract(zip.path, "音效/大厅.wav", tmp.newFolder().path, 1024)
        assertEquals("${sha1(wav)}.wav", File(r.path).name)
    }

    @Test
    fun `CRC 与元数据不符算 INVALID，且不留文件`() {
        val zip = zipOf("a.txt" to "hello world".toByteArray())
        val bytes = zip.readBytes()
        // 中央目录条目头 PK\u0001\u0002，CRC32 在其后第 16 字节；ZipEntry.crc 取自这里
        val cen = (bytes.size - 4 downTo 0).first {
            bytes[it] == 0x50.toByte() && bytes[it + 1] == 0x4B.toByte() &&
                bytes[it + 2] == 0x01.toByte() && bytes[it + 3] == 0x02.toByte()
        }
        bytes[cen + 16] = (bytes[cen + 16].toInt() xor 0xFF).toByte()
        zip.writeBytes(bytes)
        expectCode(ZipArchive.E_INVALID) { ZipArchive.readText(zip.path, "a.txt", 1024) }
        val dest = tmp.newFolder()
        expectCode(ZipArchive.E_INVALID) { ZipArchive.extract(zip.path, "a.txt", dest.path, 1024) }
        assertEquals(0, dest.listFiles()!!.size)
    }

    @Test
    fun `file URI 按 URI 规则解码，带 authority 或非法 URI 算 INVALID`() {
        val dir = tmp.newFolder("with space")
        val zip = File(dir, "a b.zip")
        zipOf("a.txt" to "ok".toByteArray()).copyTo(zip)
        assertEquals("ok", ZipArchive.readText(zip.toURI().toString(), "a.txt", 10))
        assertEquals("ok", ZipArchive.readText(zip.path, "a.txt", 10))
        expectCode(ZipArchive.E_INVALID) { ZipArchive.readText("file://host" + zip.path, "a.txt", 10) }
        expectCode(ZipArchive.E_INVALID) { ZipArchive.readText("file://" + zip.path, "a.txt", 10) }
    }

    @Test
    fun `file URI 带 query 或 fragment 算 INVALID，不会被截成另一个路径`() {
        val zip = zipOf("a.txt" to "ok".toByteArray())
        val uri = zip.toURI().toString()
        expectCode(ZipArchive.E_INVALID) { ZipArchive.readText("$uri#draft", "a.txt", 10) }
        expectCode(ZipArchive.E_INVALID) { ZipArchive.readText("$uri?v=1", "a.txt", 10) }
        val dest = File(tmp.root, "pack.mfeffect")
        expectCode(ZipArchive.E_INVALID) {
            ZipArchive.create(dest.toURI().toString() + "#draft", listOf(ZipArchive.Source("a", null, "1")))
        }
        assertFalse(dest.exists())
    }

    @Test
    fun `目标是目录时 rename 失败报 IO，且不删除该目录`() {
        val wav = ByteArray(16) { 1 }
        val zip = zipOf("x.wav" to wav)
        val dest = tmp.newFolder()
        val blocker = File(dest, "${sha1(wav)}.wav").apply { mkdirs() }
        File(blocker, "keep").writeText("1")
        expectCode(ZipArchive.E_IO) { ZipArchive.extract(zip.path, "x.wav", dest.path, 1024) }
        assertTrue(File(blocker, "keep").isFile)
        assertEquals(setOf(blocker.name), dest.list()!!.toSet())

        val destDir = tmp.newFolder("pack.mfeffect")
        File(destDir, "keep").writeText("1")
        expectCode(ZipArchive.E_IO) {
            ZipArchive.create(destDir.path, listOf(ZipArchive.Source("a", null, "1")))
        }
        assertTrue(File(destDir, "keep").isFile)
    }

    /** 手写 STORED 条目的 zip：可逐条决定名字字节与是否置 UTF-8 标志（JDK 的 ZipOutputStream 只能整包一种编码） */
    private fun rawZip(vararg entries: Triple<ByteArray, Boolean, ByteArray>): File {
        val out = ByteArrayOutputStream()
        val central = ByteArrayOutputStream()
        fun le(size: Int, fill: ByteBuffer.() -> Unit): ByteArray =
            ByteBuffer.allocate(size).order(ByteOrder.LITTLE_ENDIAN).apply(fill).array()
        for ((name, utf8, data) in entries) {
            val crc = CRC32().apply { update(data) }.value.toInt()
            val flags: Short = if (utf8) 0x0800 else 0
            val offset = out.size()
            out.write(le(30) {
                putInt(0x04034b50); putShort(20); putShort(flags); putShort(0); putShort(0); putShort(0)
                putInt(crc); putInt(data.size); putInt(data.size); putShort(name.size.toShort()); putShort(0)
            })
            out.write(name)
            out.write(data)
            central.write(le(46) {
                putInt(0x02014b50); putShort(20); putShort(20); putShort(flags); putShort(0); putShort(0); putShort(0)
                putInt(crc); putInt(data.size); putInt(data.size); putShort(name.size.toShort())
                putShort(0); putShort(0); putShort(0); putShort(0); putInt(0); putInt(offset)
            })
            central.write(name)
        }
        val cdOffset = out.size()
        out.write(central.toByteArray())
        out.write(le(22) {
            putInt(0x06054b50); putShort(0); putShort(0)
            putShort(entries.size.toShort()); putShort(entries.size.toShort())
            putInt(central.size()); putInt(cdOffset); putShort(0)
        })
        return tmp.newFile().apply { writeBytes(out.toByteArray()) }
    }

    @Test
    fun `混合包：GBK 回退后带 UTF-8 标志的条目仍能按列出的名字取到`() {
        val gbk = Charset.forName("GBK")
        val wav = ByteArray(32) { (it * 3).toByte() }
        val zip = rawZip(
            Triple("说明.json".toByteArray(gbk), false, "{\"a\":1}".toByteArray()),
            Triple("音效/大厅.wav".toByteArray(Charsets.UTF_8), true, wav),
        )
        val names = ZipArchive.list(zip.path, 8).map { it.name }
        assertEquals(listOf("说明.json", "音效/大厅.wav"), names)
        assertEquals("{\"a\":1}", ZipArchive.readText(zip.path, "说明.json", 64))
        val r = ZipArchive.extract(zip.path, "音效/大厅.wav", tmp.newFolder().path, 64)
        assertTrue(File(r.path).readBytes().contentEquals(wav))
    }

    @Test
    fun `GBK 回退路径同样先判条目数上限`() {
        // JDK 与 Android 14+ 在构造时就校验名字编码，枚举前后之分在 JVM 上测不出，这里只钉住回退后仍判上限
        val gbk = Charset.forName("GBK")
        val zip = rawZip(
            Triple("一.txt".toByteArray(gbk), false, ByteArray(1)),
            Triple("二.txt".toByteArray(gbk), false, ByteArray(1)),
        )
        expectCode(ZipArchive.E_LIMIT) { ZipArchive.list(zip.path, 1) }
        assertEquals(listOf("一.txt", "二.txt"), ZipArchive.list(zip.path, 2).map { it.name })
    }
}
