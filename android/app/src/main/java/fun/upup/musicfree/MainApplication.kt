package `fun`.upup.musicfree

import android.app.Application
import android.content.res.Configuration
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import `fun`.upup.musicfree.appWidget.NativeAppWidgetPackage
import `fun`.upup.musicfree.appWidget.PlaybackWidgets
import `fun`.upup.musicfree.archive.NativeArchivePackage
import `fun`.upup.musicfree.audio.NativeAudioPackage
import `fun`.upup.musicfree.cast.NativeCastPackage
import `fun`.upup.musicfree.download.NativeDownloadPackage
import `fun`.upup.musicfree.floatingLyric.NativeFloatingLyricPackage
import `fun`.upup.musicfree.mediaScanner.NativeMediaScannerPackage
import `fun`.upup.musicfree.pluginrt.PluginRuntimePlatform
import `fun`.upup.musicfree.sharedStorage.NativeSharedStoragePackage
import `fun`.upup.musicfree.system.NativeSystemPackage
import `fun`.upup.musicfree.tags.NativeAudioTagsPackage
import `fun`.upup.musicfree.timer.NativeTimerPackage
import expo.modules.ApplicationLifecycleDispatcher
import expo.modules.ExpoReactHostFactory

class MainApplication : Application(), ReactApplication {

  override val reactHost: ReactHost by lazy {
    ExpoReactHostFactory.getDefaultReactHost(
      context = applicationContext,
      packageList =
        PackageList(this).packages.apply {
          // Packages that cannot be autolinked yet can be added manually here, for example:
          // add(MyReactNativePackage())
          add(NativeAudioPackage())
          add(NativeDownloadPackage())
          add(NativeSystemPackage())
          add(NativeTimerPackage())
          add(NativeAudioTagsPackage())
          add(NativeFloatingLyricPackage())
          add(NativeMediaScannerPackage())
          add(NativeSharedStoragePackage())
          add(NativeAppWidgetPackage())
          add(NativeArchivePackage())
          add(NativeCastPackage())
        },
    )
  }

  override fun onCreate() {
    super.onCreate()
    PluginRuntimePlatform.attach(this)
    loadReactNative(this)
    ApplicationLifecycleDispatcher.onApplicationCreate(this)
    // 进程新起时 JS 尚未接上引擎：小部件先画成快照态（按钮打开 App），接上后自会重画
    PlaybackWidgets.refresh(this)
  }

  override fun onLowMemory() {
    super.onLowMemory()
    // RN 在安卓上不发这个事件；JS 侧见 infra/memoryWarning
    reactHost.currentReactContext?.emitDeviceEvent("memoryWarning")
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    ApplicationLifecycleDispatcher.onConfigurationChanged(this, newConfig)
    // 深浅色 / 语言 / 字号变化：低版本的颜色与文案是渲染时解析的，S+ 的尺寸取舍也依赖字号
    PlaybackWidgets.refresh(this)
  }
}
