package `fun`.upup.musicfree.archive

import java.io.ByteArrayOutputStream
import java.io.EOFException
import java.io.File
import java.io.FileInputStream
import java.io.FileNotFoundException
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.URI
import java.net.URISyntaxException
import java.nio.charset.Charset
import java.security.MessageDigest
import java.util.zip.CRC32
import java.util.zip.ZipEntry
import java.util.zip.ZipException
import java.util.zip.ZipFile
import java.util.zip.ZipOutputStream

/** 带错误码的失败；code 原样透传给 JS（见 NativeArchive spec） */
class ArchiveException(val code: String, message: String, cause: Throwable? = null) : Exception(message, cause)

/**
 * zip 的机械读写（纯 JVM，零 Android / RN 依赖，便于 JVM 单测）
 * - 字节上限一律按实际读出 / 解压出的字节计，不信 zip 头里声明的大小；超限立刻停下
 * - 条目只按传入的名字精确匹配，从不把条目名拼到文件系统路径上（extract 的文件名由内容 sha1 决定）
 * - 解压结果按条目元数据复核长度与 CRC32（元数据缺失时跳过），不符算损坏
 * - 条目名先按 UTF-8 解，解不了（Windows 资源管理器等打出的 GBK 包）整包改按 GBK
 * - 不懂任何业务格式（manifest 等），校验与白名单在 JS
 */
object ZipArchive {
    const val E_INVALID = "E_ARCHIVE_INVALID"
    const val E_LIMIT = "E_ARCHIVE_LIMIT"
    const val E_NOT_FOUND = "E_ARCHIVE_NOT_FOUND"
    const val E_IO = "E_ARCHIVE_IO"

    private const val COPY_BUFFER_BYTES = 64 * 1024
    private val EXTENSION_PATTERN = Regex("[a-z0-9]{1,8}")
    private val FALLBACK_CHARSET: Charset = Charset.forName("GBK")

    data class Entry(val name: String, val size: Long, val isDirectory: Boolean)

    data class Extracted(val path: String, val sha1: String, val size: Long)

    /** 打包来源：path 与 text 恰好给一个 */
    data class Source(val name: String, val path: String?, val text: String?)

    /** 列出条目；条目数超过 maxEntries 即失败。size 是 zip 头声明的解压大小（未知为 -1），仅供参考 */
    fun list(zipPath: String, maxEntries: Int): List<Entry> = withZip(zipPath, maxEntries) { opened ->
        opened.entries.map { Entry(it.name, it.size, it.isDirectory) }
    }

    /** 读文本条目（UTF-8，非法序列替换为 U+FFFD）；实际解压出的字节超过 maxBytes 即失败 */
    fun readText(zipPath: String, entry: String, maxBytes: Long): String = withZip(zipPath) { opened ->
        val e = opened.find(entry)
        val buffer = ByteArrayOutputStream()
        val copied = opened.zip.getInputStream(e).use { copyBounded(it, buffer, maxBytes, null) }
        verify(e, copied)
        String(buffer.toByteArray(), Charsets.UTF_8)
    }

    /**
     * 解压单个条目到 destDir/<sha1>[.<扩展名>]：先写同目录临时文件，算完 sha1 再 rename
     * 扩展名只取条目名最后一段的后缀、转小写、且须是 1..8 位 [a-z0-9]，否则不加
     * 同名文件已存在（内容相同）时直接复用；rename 失败保留已有目标、删临时文件并报 E_IO
     */
    fun extract(zipPath: String, entry: String, destDir: String, maxBytes: Long): Extracted =
        withZip(zipPath) { opened ->
            val e = opened.find(entry)
            val dir = toFile(destDir)
            if (!dir.isDirectory && !dir.mkdirs()) throw ArchiveException(E_IO, "cannot create $destDir")
            val temp = File.createTempFile("extract-", ".tmp", dir)
            try {
                val digest = MessageDigest.getInstance("SHA-1")
                val copied = opened.zip.getInputStream(e).use { input ->
                    FileOutputStream(temp).use { output -> copyBounded(input, output, maxBytes, digest) }
                }
                verify(e, copied)
                val sha1 = digest.digest().joinToString("") { "%02x".format(it) }
                val ext = extensionOf(entry)
                val target = File(dir, if (ext.isEmpty()) sha1 else "$sha1.$ext")
                if (target.isFile && target.length() == copied.size) {
                    temp.delete()
                } else if (!temp.renameTo(target)) {
                    // rename(2) 本身会原子替换已存在的文件；仍失败（如目标是目录）就报错，不动目标
                    throw ArchiveException(E_IO, "cannot rename to ${target.path}")
                }
                Extracted(target.absolutePath, sha1, copied.size)
            } catch (t: Throwable) {
                temp.delete()
                throw t
            }
        }

    /** 打包：先写同目录临时文件，全部写完再 rename 到 destPath（原子覆盖已有文件；destPath 是目录等无法替换时报 E_IO） */
    fun create(destPath: String, sources: List<Source>) {
        val dest = toFile(destPath)
        val dir = dest.absoluteFile.parentFile ?: throw ArchiveException(E_IO, "invalid dest $destPath")
        if (!dir.isDirectory && !dir.mkdirs()) throw ArchiveException(E_IO, "cannot create ${dir.path}")
        for (s in sources) {
            if (s.name.isEmpty() || (s.path == null) == (s.text == null)) {
                throw ArchiveException(E_INVALID, "entry '${s.name}' needs exactly one of path / text")
            }
        }
        val temp = File.createTempFile("create-", ".tmp", dir)
        try {
            mapErrors {
                ZipOutputStream(FileOutputStream(temp)).use { zos ->
                    for (s in sources) {
                        zos.putNextEntry(ZipEntry(s.name))
                        if (s.text != null) {
                            zos.write(s.text.toByteArray(Charsets.UTF_8))
                        } else {
                            val file = toFile(s.path!!)
                            if (!file.isFile) throw ArchiveException(E_NOT_FOUND, "source not found: ${s.path}")
                            FileInputStream(file).use { it.copyTo(zos, COPY_BUFFER_BYTES) }
                        }
                        zos.closeEntry()
                    }
                }
            }
            if (!temp.renameTo(dest)) throw ArchiveException(E_IO, "cannot rename to $destPath")
        } catch (t: Throwable) {
            temp.delete()
            throw t
        }
    }

    /**
     * 打开的 zip 与枚举出的条目（名字已按最终编码解好）
     * 按名查找走这份枚举结果，不用 ZipFile.getEntry：后者按整包编码重新编码名字，
     * GBK 回退后混在包里的 UTF-8 标志条目会查不到；还会在找不到 "a" 时退而返回目录 "a/"
     */
    private class OpenedZip(val zip: ZipFile, val entries: List<ZipEntry>) {
        private val byName: Map<String, ZipEntry> by lazy {
            val m = HashMap<String, ZipEntry>(entries.size * 2)
            for (e in entries) m.putIfAbsent(e.name, e)
            m
        }

        /** 精确匹配非目录条目；返回的对象直接交给 getInputStream */
        fun find(name: String): ZipEntry {
            val e = byName[name]
            if (e == null || e.isDirectory) throw ArchiveException(E_NOT_FOUND, "entry not found: $name")
            return e
        }
    }

    /** 实际解压出的字节数与 CRC32 */
    private class Copied(val size: Long, val crc: Long)

    /** 拷贝并按实际字节计数；超过 maxBytes 立刻抛 E_LIMIT */
    private fun copyBounded(input: InputStream, output: OutputStream, maxBytes: Long, digest: MessageDigest?): Copied {
        val buf = ByteArray(COPY_BUFFER_BYTES)
        val crc = CRC32()
        var total = 0L
        while (true) {
            val n = input.read(buf)
            if (n < 0) break
            total += n
            if (total > maxBytes) throw limit("entry > $maxBytes bytes")
            crc.update(buf, 0, n)
            digest?.update(buf, 0, n)
            output.write(buf, 0, n)
        }
        return Copied(total, crc.value)
    }

    /** 与条目元数据（未知为 -1）对照，不符说明数据损坏或被篡改 */
    private fun verify(e: ZipEntry, copied: Copied) {
        if (e.size >= 0 && e.size != copied.size) throw ArchiveException(E_INVALID, "size mismatch: ${e.name}")
        if (e.crc >= 0 && e.crc != copied.crc) throw ArchiveException(E_INVALID, "crc mismatch: ${e.name}")
    }

    private fun extensionOf(entry: String): String {
        val last = entry.substringAfterLast('/').substringAfterLast('\\')
        val dot = last.lastIndexOf('.')
        if (dot < 0) return ""
        val ext = last.substring(dot + 1).lowercase()
        return if (EXTENSION_PATTERN.matches(ext)) ext else ""
    }

    /**
     * 接受裸绝对路径，或按 URI 规则解码的 file:///…
     * 沿用 File(URI) 的校验：带 authority / query / fragment、非绝对或不透明的 URI 一律 E_INVALID，
     * 免得 `…/pack.mfeffect#draft` 之类被静默截成另一个路径
     */
    private fun toFile(pathOrUri: String): File {
        if (!pathOrUri.startsWith("file:")) return File(pathOrUri)
        return try {
            File(URI(pathOrUri))
        } catch (e: URISyntaxException) {
            throw ArchiveException(E_INVALID, "invalid file uri: $pathOrUri", e)
        } catch (e: IllegalArgumentException) {
            throw ArchiveException(E_INVALID, "invalid file uri: $pathOrUri", e)
        }
    }

    private fun <T> withZip(zipPath: String, maxEntries: Int = Int.MAX_VALUE, block: (OpenedZip) -> T): T =
        mapErrors {
            val opened = openZip(toFile(zipPath), maxEntries)
            opened.zip.use { block(opened) }
        }

    /**
     * 先按 UTF-8 打开并枚举条目逼出名字解码（API 34+ 在构造时抛、24–33 在枚举时抛），
     * 解不了就关掉改按 GBK 重开；GBK 也打不开的异常照常向上抛
     * 条目数先按中央目录的计数判上限，超限不枚举、不解码
     */
    private fun openZip(file: File, maxEntries: Int): OpenedZip {
        val utf8 = try {
            ZipFile(file, Charsets.UTF_8)
        } catch (_: ZipException) {
            null
        } catch (_: IllegalArgumentException) {
            null
        }
        if (utf8 != null) {
            try {
                return enumerate(utf8, maxEntries)
            } catch (_: ZipException) {
                utf8.close()
            } catch (_: IllegalArgumentException) {
                utf8.close()
            } catch (t: Throwable) {
                utf8.close()
                throw t
            }
        }
        val gbk = ZipFile(file, FALLBACK_CHARSET)
        try {
            return enumerate(gbk, maxEntries)
        } catch (t: Throwable) {
            gbk.close()
            throw t
        }
    }

    private fun enumerate(zip: ZipFile, maxEntries: Int): OpenedZip {
        if (zip.size() > maxEntries) throw limit("entries > $maxEntries")
        val out = ArrayList<ZipEntry>(zip.size())
        val it = zip.entries()
        while (it.hasMoreElements()) {
            if (out.size >= maxEntries) throw limit("entries > $maxEntries")
            out.add(it.nextElement())
        }
        return OpenedZip(zip, out)
    }

    /** 把 JDK 异常归到契约错误码；已是 ArchiveException 的原样抛出 */
    private fun <T> mapErrors(block: () -> T): T = try {
        block()
    } catch (e: ArchiveException) {
        throw e
    } catch (e: FileNotFoundException) {
        throw ArchiveException(E_IO, e.message ?: "file not found", e)
    } catch (e: ZipException) {
        throw ArchiveException(E_INVALID, e.message ?: "invalid zip", e)
    } catch (e: EOFException) {
        throw ArchiveException(E_INVALID, e.message ?: "truncated zip", e)
    } catch (e: IOException) {
        throw ArchiveException(E_IO, e.message ?: "io error", e)
    } catch (e: IllegalArgumentException) {
        // 条目名不是合法 UTF-8 等
        throw ArchiveException(E_INVALID, e.message ?: "invalid zip", e)
    }

    private fun limit(message: String) = ArchiveException(E_LIMIT, message)
}
