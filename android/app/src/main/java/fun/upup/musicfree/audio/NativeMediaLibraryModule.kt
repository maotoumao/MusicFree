package `fun`.upup.musicfree.audio

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.module.annotations.ReactModule
import `fun`.upup.musicfree.specs.NativeMediaLibrarySpec

/**
 * 浏览树数据通道：JS 推列表快照、原生回推点播请求、JS 回报点播装入结果；模块初始化即接管浏览树。
 * 数组参数在方法内先解析成不可变快照，再交主线程
 * NativeMediaLibrarySpec 由 codegen 生成，首次 build 后才存在
 */
@ReactModule(name = NativeMediaLibraryModule.NAME)
class NativeMediaLibraryModule(reactContext: ReactApplicationContext) :
    NativeMediaLibrarySpec(reactContext) {

    override fun initialize() {
        super.initialize()
        MediaLibraryTree.attach(this, onPlayRequest = { request ->
            val payload = Arguments.createMap()
            payload.putInt("requestId", request.requestId)
            payload.putString("listId", request.listId)
            payload.putString("key", request.key)
            payload.putDouble("deadlineMs", request.deadlineMs.toDouble())
            payload.putDouble("startPositionMs", request.startPositionMs.toDouble())
            emitOnPlayRequest(payload)
        }, onPlayRequestCancel = { requestId ->
            val payload = Arguments.createMap()
            payload.putInt("requestId", requestId)
            emitOnPlayRequestCancel(payload)
        })
    }

    override fun setList(listId: String, entries: ReadableArray) {
        MediaLibraryTree.setList(this, listId, parseEntries(entries))
    }

    override fun completePlayRequest(requestId: Double, slotId: Double) {
        MediaLibraryTree.completePlayRequest(this, requestId.toInt(), slotId.toLong())
    }

    override fun invalidate() {
        MediaLibraryTree.detach(this)
        super.invalidate()
    }

    private fun parseEntries(array: ReadableArray): List<MediaLibraryTree.Entry> {
        val size = minOf(array.size(), MediaLibraryTree.MAX_ENTRIES)
        return (0 until size).mapNotNull { index ->
            val map = array.getMap(index) ?: return@mapNotNull null
            val key = map.getString("key")?.takeIf { it.isNotEmpty() } ?: return@mapNotNull null
            val duration = if (map.hasKey("duration")) map.getDouble("duration") else 0.0
            MediaLibraryTree.Entry(
                key = key,
                title = map.getString("title").orEmpty(),
                artist = map.getString("artist")?.takeIf { it.isNotEmpty() },
                album = map.getString("album")?.takeIf { it.isNotEmpty() },
                durationMs = if (duration.isFinite() && duration > 0) (duration * 1000).toLong() else null,
                artwork = map.getString("artwork")?.takeIf { it.isNotEmpty() },
            )
        }
    }

    companion object {
        const val NAME = "NativeMediaLibrary"
    }
}
