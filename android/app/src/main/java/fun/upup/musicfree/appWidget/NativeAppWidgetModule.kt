package `fun`.upup.musicfree.appWidget

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.module.annotations.ReactModule
import `fun`.upup.musicfree.specs.NativeAppWidgetSpec
import kotlin.math.roundToInt

/**
 * 桌面小部件 TurboModule：全局设置（背景风格与不透明度）读写 + 当前曲的收藏态与歌词卡两行（都带曲目身份）
 * + 小部件收藏键请求（带身份）与正在播放页入口的一次性消费
 * 曲目与播放态由原生自取，不经此桥；NativeAppWidgetSpec 由 codegen 生成，首次 build 后才存在
 */
@ReactModule(name = NativeAppWidgetModule.NAME)
class NativeAppWidgetModule(reactContext: ReactApplicationContext) : NativeAppWidgetSpec(reactContext) {

    init {
        UiThreadUtil.runOnUiThread {
            PlaybackWidgets.setLyricPresenceListener { present ->
                val payload = Arguments.createMap()
                payload.putBoolean("present", present)
                emitOnLyricWidgetPresenceChange(payload)
            }
            PlaybackWidgets.setFavoriteRequestListener { key ->
                val payload = Arguments.createMap()
                payload.putString("platform", key.platform)
                payload.putString("id", key.id)
                emitOnFavoriteRequest(payload)
            }
        }
    }

    override fun getBackgroundStyle(promise: Promise) {
        UiThreadUtil.runOnUiThread {
            promise.resolve(PlaybackWidgets.backgroundStyle(reactApplicationContext).storedValue)
        }
    }

    override fun setBackgroundStyle(style: String, promise: Promise) {
        val parsed = WidgetBackgroundStyle.entries.firstOrNull { it.storedValue == style }
        if (parsed == null) {
            promise.reject("E_INVALID_STYLE", "unknown background style: $style")
            return
        }
        UiThreadUtil.runOnUiThread {
            PlaybackWidgets.setBackgroundStyle(reactApplicationContext, parsed)
            promise.resolve(null)
        }
    }

    override fun getBackgroundOpacity(promise: Promise) {
        UiThreadUtil.runOnUiThread {
            promise.resolve(PlaybackWidgets.backgroundOpacity(reactApplicationContext).toDouble())
        }
    }

    override fun setBackgroundOpacity(percent: Double, promise: Promise) {
        UiThreadUtil.runOnUiThread {
            PlaybackWidgets.setBackgroundOpacity(reactApplicationContext, percent.roundToInt())
            promise.resolve(null)
        }
    }

    override fun setFavorite(platform: String, id: String, favorited: Boolean) {
        UiThreadUtil.runOnUiThread { PlaybackWidgets.onFavorite(TrackKey(platform, id), favorited) }
    }

    override fun setLyricLines(platform: String, id: String, current: String, next: String) {
        UiThreadUtil.runOnUiThread { PlaybackWidgets.onLyricLines(TrackKey(platform, id), current, next) }
    }

    override fun hasLyricWidget(promise: Promise) {
        UiThreadUtil.runOnUiThread {
            promise.resolve(PlaybackWidgets.hasLyricWidget(reactApplicationContext))
        }
    }

    override fun consumeNowPlayingRequest(promise: Promise) {
        promise.resolve(WidgetIntents.consumeNowPlayingRequest())
    }

    override fun invalidate() {
        UiThreadUtil.runOnUiThread {
            PlaybackWidgets.setLyricPresenceListener(null)
            PlaybackWidgets.setFavoriteRequestListener(null)
        }
        super.invalidate()
    }

    companion object {
        const val NAME = "NativeAppWidget"
    }
}
