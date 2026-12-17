package `fun`.upup.musicfree.audio

import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.annotations.ReactModule
import `fun`.upup.musicfree.specs.NativeSessionLyricSpec

/**
 * 车机 / 蓝牙歌词通道：只转发开关、当前句与整首歌词，改写规则在 [SessionLyric]
 * NativeSessionLyricSpec 由 codegen 生成，首次 build 后才存在
 */
@ReactModule(name = NativeSessionLyricModule.NAME)
class NativeSessionLyricModule(reactContext: ReactApplicationContext) :
    NativeSessionLyricSpec(reactContext) {

    override fun setEnabled(enabled: Boolean) = SessionLyric.setEnabled(enabled)

    override fun setLine(platform: String, id: String, line: String?) =
        SessionLyric.setLine(platform, id, line)

    override fun setWholeLyric(platform: String, id: String, lrc: String?) =
        SessionLyric.setWholeLyric(platform, id, lrc)

    companion object {
        const val NAME = "NativeSessionLyric"
    }
}
