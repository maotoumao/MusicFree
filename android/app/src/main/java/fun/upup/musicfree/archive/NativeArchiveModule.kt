package `fun`.upup.musicfree.archive

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.module.annotations.ReactModule
import `fun`.upup.musicfree.specs.NativeArchiveSpec
import java.util.concurrent.Executors

/**
 * zip 读写 TurboModule：薄适配 [ZipArchive]，每个调用派到单线程后台 executor
 * 失败以契约错误码 reject（E_ARCHIVE_INVALID / LIMIT / NOT_FOUND / IO），JS 侧原样透传
 * NativeArchiveSpec 由 codegen 生成，首次 build 后才存在
 */
@ReactModule(name = NativeArchiveModule.NAME)
class NativeArchiveModule(reactContext: ReactApplicationContext) : NativeArchiveSpec(reactContext) {

    private val executor = Executors.newSingleThreadExecutor { r -> Thread(r, "NativeArchive") }

    override fun list(zipPath: String, maxEntries: Double, promise: Promise) = dispatch(promise) {
        val arr = Arguments.createArray()
        ZipArchive.list(zipPath, toLimit(maxEntries).coerceAtMost(Int.MAX_VALUE.toLong()).toInt()).forEach { e ->
            val m = Arguments.createMap()
            m.putString("name", e.name)
            m.putDouble("size", e.size.toDouble())
            m.putBoolean("isDirectory", e.isDirectory)
            arr.pushMap(m)
        }
        arr
    }

    override fun readText(zipPath: String, entry: String, maxBytes: Double, promise: Promise) = dispatch(promise) {
        ZipArchive.readText(zipPath, entry, toLimit(maxBytes))
    }

    override fun extract(zipPath: String, entry: String, destDir: String, maxBytes: Double, promise: Promise) =
        dispatch(promise) {
            val r = ZipArchive.extract(zipPath, entry, destDir, toLimit(maxBytes))
            Arguments.createMap().apply {
                putString("path", r.path)
                putString("sha1", r.sha1)
                putDouble("size", r.size.toDouble())
            }
        }

    override fun create(destPath: String, entries: ReadableArray, promise: Promise) = dispatch(promise) {
        val sources = (0 until entries.size()).map { i ->
            val m = entries.getMap(i) ?: throw ArchiveException(ZipArchive.E_INVALID, "entry $i is not an object")
            ZipArchive.Source(
                name = if (m.hasKey("name")) m.getString("name") ?: "" else "",
                path = if (m.hasKey("path")) m.getString("path") else null,
                text = if (m.hasKey("text")) m.getString("text") else null,
            )
        }
        ZipArchive.create(destPath, sources)
        null
    }

    override fun invalidate() {
        executor.shutdown()
        super.invalidate()
    }

    /** 非有限数 / 负数一律按 0（即什么都不允许） */
    private fun toLimit(raw: Double): Long = if (raw.isFinite() && raw > 0) raw.toLong() else 0L

    private fun dispatch(promise: Promise, block: () -> Any?) {
        executor.execute {
            try {
                promise.resolve(block())
            } catch (e: ArchiveException) {
                promise.reject(e.code, e.message, e)
            } catch (e: Exception) {
                promise.reject(ZipArchive.E_IO, e.message, e)
            }
        }
    }

    companion object {
        const val NAME = "NativeArchive"
    }
}
