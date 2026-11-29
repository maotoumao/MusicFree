package `fun`.upup.musicfree.appWidget

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.os.Bundle

/**
 * 四种小部件共用的 provider：不持有状态，只把系统回调转给 [PlaybackWidgets]
 * 没有周期更新（updatePeriodMillis=0）：内容全靠播放状态变化推送
 */
abstract class PlaybackWidgetProvider internal constructor(private val kind: WidgetKind) : AppWidgetProvider() {

    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        PlaybackWidgets.onWidgetsChanged(context)
    }

    override fun onAppWidgetOptionsChanged(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetId: Int,
        newOptions: Bundle,
    ) {
        // 尺寸变化只影响低版本（S+ 由系统在多套尺寸布局间切换），低版本要按新尺寸重新取舍
        PlaybackWidgets.onWidgetResized(context, kind)
    }

    override fun onDeleted(context: Context, appWidgetIds: IntArray) = PlaybackWidgets.onWidgetsChanged(context)

    override fun onEnabled(context: Context) = PlaybackWidgets.onWidgetsChanged(context)

    override fun onDisabled(context: Context) = PlaybackWidgets.onWidgetsChanged(context)

    override fun onRestored(context: Context, oldWidgetIds: IntArray, newWidgetIds: IntArray) =
        PlaybackWidgets.onWidgetsChanged(context)

    internal companion object {
        fun classOf(kind: WidgetKind): Class<out PlaybackWidgetProvider> = when (kind) {
            WidgetKind.MINI -> MiniPlaybackWidget::class.java
            WidgetKind.SQUARE -> SquarePlaybackWidget::class.java
            WidgetKind.STANDARD -> StandardPlaybackWidget::class.java
            WidgetKind.LYRIC -> LyricPlaybackWidget::class.java
        }
    }
}

/** 4×1 迷你条 */
class MiniPlaybackWidget : PlaybackWidgetProvider(WidgetKind.MINI)

/** 2×2 方块 */
class SquarePlaybackWidget : PlaybackWidgetProvider(WidgetKind.SQUARE)

/** 4×2 标准 */
class StandardPlaybackWidget : PlaybackWidgetProvider(WidgetKind.STANDARD)

/** 4×3 歌词卡 */
class LyricPlaybackWidget : PlaybackWidgetProvider(WidgetKind.LYRIC)
