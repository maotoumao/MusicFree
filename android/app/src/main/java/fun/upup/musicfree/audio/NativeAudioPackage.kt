package `fun`.upup.musicfree.audio

import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider

// app 内 TurboModule，非 autolink，在 MainApplication 手动注册。
class NativeAudioPackage : BaseReactPackage() {

    override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? =
        when (name) {
            NativeAudioEngineModule.NAME -> NativeAudioEngineModule(reactContext)
            NativeMediaLibraryModule.NAME -> NativeMediaLibraryModule(reactContext)
            NativeSessionLyricModule.NAME -> NativeSessionLyricModule(reactContext)
            else -> null
        }

    override fun getReactModuleInfoProvider(): ReactModuleInfoProvider = ReactModuleInfoProvider {
        listOf(
            NativeAudioEngineModule.NAME,
            NativeMediaLibraryModule.NAME,
            NativeSessionLyricModule.NAME,
        ).associateWith { name ->
            ReactModuleInfo(
                name, // name
                name, // className
                false, // canOverrideExistingModule
                false, // needsEagerInit
                false, // isCxxModule
                true,  // isTurboModule
            )
        }
    }
}
