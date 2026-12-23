package `fun`.upup.musicfree.appWidget

import android.content.Context
import android.content.SharedPreferences
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import org.json.JSONObject
import java.io.File
import java.util.concurrent.atomic.AtomicLong

/**
 * 小部件的持久数据：背景风格与不透明度（SharedPreferences）+ 进程被杀后用来重画的上一首快照（私有目录下的文件），不碰 App 的 MMKV
 * 快照的文字、收藏、取色与封面整体提交：每次写一张文件名不重复的封面，再原子替换索引文件（提交点），
 * 索引只指向这一次的封面，读到的永远是同一次写入的一套；作废时同步删索引
 */
internal class WidgetStore(context: Context) {

    /** 一代快照；cover 为 null = 这首歌没有封面 */
    data class Snapshot(
        val generation: Long,
        val track: WidgetTrack,
        val favorited: Boolean,
        val cover: Bitmap?,
        val tint: Int?,
    )

    private val prefs: SharedPreferences =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    private val dir = File(context.applicationContext.filesDir, DIR_NAME)
    private val index = File(dir, INDEX_FILE)
    private val commitLock = Any()

    /** 封面文件名的序号：起点取启动时刻，跨进程也不与残留文件重名 */
    private val coverSeq = AtomicLong(System.currentTimeMillis())

    var backgroundStyle: WidgetBackgroundStyle
        get() = WidgetBackgroundStyle.fromStored(prefs.getString(KEY_STYLE, null))
        set(value) {
            prefs.edit().putString(KEY_STYLE, value.storedValue).apply()
        }

    /** 背景不透明度（百分比） */
    var backgroundOpacity: Int
        get() = WidgetBackgroundOpacity.coerce(prefs.getInt(KEY_OPACITY, WidgetBackgroundOpacity.MAX))
        set(value) {
            prefs.edit().putInt(KEY_OPACITY, WidgetBackgroundOpacity.coerce(value)).apply()
        }

    /** 磁盘读，调用方自行决定线程；任何一部分坏了都当没有快照 */
    fun readSnapshot(): Snapshot? = runCatching {
        if (!index.isFile) return null
        val json = JSONObject(index.readText())
        val coverName = json.optString(KEY_COVER).takeIf { it.isNotEmpty() }
        val cover = coverName?.let { BitmapFactory.decodeFile(File(dir, it).path) ?: return null }
        Snapshot(
            generation = json.getLong(KEY_GENERATION),
            track = WidgetTrack(
                title = json.optString(KEY_TITLE),
                artist = json.optString(KEY_ARTIST),
                album = json.optString(KEY_ALBUM),
            ),
            favorited = json.optBoolean(KEY_FAVORITED),
            cover = cover,
            tint = if (json.has(KEY_TINT)) json.getInt(KEY_TINT) else null,
        )
    }.getOrNull()

    /** 磁盘写，调用方放后台线程；stillCurrent 在提交前核对（与 [invalidateSnapshot] 互斥），作废了就放弃 */
    fun writeSnapshot(snapshot: Snapshot, stillCurrent: () -> Boolean) {
        dir.mkdirs()
        val coverName = snapshot.cover?.let { bitmap ->
            val name = "$COVER_PREFIX${snapshot.generation}-${coverSeq.incrementAndGet()}$COVER_SUFFIX"
            if (!writeAtomically(File(dir, name)) { out -> bitmap.compress(Bitmap.CompressFormat.PNG, 100, out) }) {
                return
            }
            name
        }
        val json = JSONObject()
            .put(KEY_GENERATION, snapshot.generation)
            .put(KEY_TITLE, snapshot.track.title)
            .put(KEY_ARTIST, snapshot.track.artist)
            .put(KEY_ALBUM, snapshot.track.album)
            .put(KEY_FAVORITED, snapshot.favorited)
            .put(KEY_COVER, coverName ?: "")
        snapshot.tint?.let { json.put(KEY_TINT, it) }
        val committed = synchronized(commitLock) {
            stillCurrent() && writeAtomically(index) { out -> out.write(json.toString().toByteArray()); true }
        }
        if (!committed) {
            coverName?.let { File(dir, it).delete() }
            return
        }
        deleteCovers(except = coverName)
    }

    /** 队列被清空：同步删索引，返回时磁盘快照已失效；背景设置保留 */
    fun invalidateSnapshot() {
        synchronized(commitLock) { index.delete() }
    }

    /** 删掉全部封面图（索引已作废后调用，放后台线程） */
    fun deleteCovers() = deleteCovers(except = null)

    private fun deleteCovers(except: String?) {
        dir.listFiles { f -> f.name.startsWith(COVER_PREFIX) && f.name != except }?.forEach { it.delete() }
    }

    private inline fun writeAtomically(target: File, write: (java.io.OutputStream) -> Boolean): Boolean {
        val tmp = File(target.path + ".part")
        val ok = runCatching { tmp.outputStream().use(write) }.getOrDefault(false) && tmp.renameTo(target)
        if (!ok) tmp.delete()
        return ok
    }

    private companion object {
        const val PREFS_NAME = "app_widget"
        const val DIR_NAME = "appWidget"
        const val INDEX_FILE = "snapshot.json"
        const val COVER_PREFIX = "cover-"
        const val COVER_SUFFIX = ".png"

        const val KEY_STYLE = "background_style"
        const val KEY_OPACITY = "background_opacity"
        const val KEY_GENERATION = "generation"
        const val KEY_TITLE = "title"
        const val KEY_ARTIST = "artist"
        const val KEY_ALBUM = "album"
        const val KEY_FAVORITED = "favorited"
        const val KEY_COVER = "cover"
        const val KEY_TINT = "tint"
    }
}
