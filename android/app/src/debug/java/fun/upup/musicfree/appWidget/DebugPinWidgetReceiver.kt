package `fun`.upup.musicfree.appWidget

import android.appwidget.AppWidgetManager
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build

/**
 * debug 构建的开发入口：`adb shell am broadcast -n fun.upup.musicfree/.appWidget.DebugPinWidgetReceiver --es kind mini`
 * kind 取 mini / square / standard / lyric；桌面会弹系统确认框
 */
class DebugPinWidgetReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val kind = WidgetKind.entries.firstOrNull {
            it.name.equals(intent.getStringExtra("kind"), ignoreCase = true)
        } ?: return
        // 钉小部件的接口从 Android 8.0 起才有
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = AppWidgetManager.getInstance(context) ?: return
        if (!manager.isRequestPinAppWidgetSupported) return
        manager.requestPinAppWidget(ComponentName(context, PlaybackWidgetProvider.classOf(kind)), null, null)
    }
}
