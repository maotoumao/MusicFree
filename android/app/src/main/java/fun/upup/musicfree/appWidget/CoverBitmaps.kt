package `fun`.upup.musicfree.appWidget

import android.graphics.Bitmap
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Shader
import android.os.Build

/**
 * 封面位图加工：裁成正方形缩小（RemoteViews 走 IPC，单张控制在 256px 内）、预裁圆角、取代表色
 * 在后台线程调用；只读源位图（可能与通知栏共用同一实例）
 */
internal object CoverBitmaps {
    /** 2×2 封面铺满、4×2 左侧大封面用 */
    const val SQUARE_PX = 256

    /** 其余的小封面：常规显示 64dp，480dpi 下约 192px */
    const val THUMB_PX = 192

    /** 小封面圆角 = 边长的 17%（64dp 时约 10.9dp，与 20dp 外圆角 + 12dp 内边距形成同心比例） */
    const val THUMB_RADIUS_FRACTION = 0.17f

    private const val SAMPLE_PX = 24

    fun squareCrop(source: Bitmap, sizePx: Int): Bitmap {
        val src = softwareCopy(source)
        val side = minOf(src.width, src.height)
        val left = (src.width - side) / 2
        val top = (src.height - side) / 2
        val target = minOf(sizePx, side)
        val out = Bitmap.createBitmap(target, target, Bitmap.Config.ARGB_8888)
        Canvas(out).drawBitmap(
            src,
            Rect(left, top, left + side, top + side),
            Rect(0, 0, target, target),
            Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG),
        )
        return out
    }

    /** radiusFraction 按宽计 */
    fun rounded(source: Bitmap, radiusFraction: Float): Bitmap {
        val out = Bitmap.createBitmap(source.width, source.height, Bitmap.Config.ARGB_8888)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG).apply {
            shader = BitmapShader(source, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP)
        }
        val radius = source.width * radiusFraction
        Canvas(out).drawRoundRect(
            RectF(0f, 0f, source.width.toFloat(), source.height.toFloat()),
            radius,
            radius,
            paint,
        )
        return out
    }

    /**
     * 按实例宽高比把正方形封面居中裁满，并裁出外圆角（低版本 2×2 没有系统裁切时用）
     * 长边固定 [SQUARE_PX]、短边按比例（IPC 体积不超过正方形那张）；圆角按 dp 换算到这个像素尺度
     */
    fun fillRounded(square: Bitmap, widthDp: Float, heightDp: Float, radiusDp: Float): Bitmap {
        val (w, h) = fillSize(widthDp, heightDp)
        val scale = maxOf(w.toFloat() / square.width, h.toFloat() / square.height)
        val srcW = (w / scale).toInt().coerceAtMost(square.width)
        val srcH = (h / scale).toInt().coerceAtMost(square.height)
        val left = (square.width - srcW) / 2
        val top = (square.height - srcH) / 2
        val filled = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        Canvas(filled).drawBitmap(
            square,
            Rect(left, top, left + srcW, top + srcH),
            Rect(0, 0, w, h),
            Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG),
        )
        return rounded(filled, radiusDp / widthDp)
    }

    /** 长边 [SQUARE_PX]、短边按宽高比，至少 1px */
    fun fillSize(widthDp: Float, heightDp: Float): Pair<Int, Int> =
        if (heightDp > widthDp) {
            (SQUARE_PX * widthDp / heightDp).toInt().coerceAtLeast(1) to SQUARE_PX
        } else {
            SQUARE_PX to (SQUARE_PX * heightDp / widthDp).toInt().coerceAtLeast(1)
        }

    fun dominantColor(square: Bitmap): Int? {
        val sample = Bitmap.createScaledBitmap(square, SAMPLE_PX, SAMPLE_PX, true)
        val pixels = IntArray(SAMPLE_PX * SAMPLE_PX)
        sample.getPixels(pixels, 0, SAMPLE_PX, 0, 0, SAMPLE_PX, SAMPLE_PX)
        return CoverTint.dominantColor(pixels)
    }

    /** 硬件位图不能在软件 Canvas 上画，先拷一份 */
    private fun softwareCopy(source: Bitmap): Bitmap =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && source.config == Bitmap.Config.HARDWARE) {
            source.copy(Bitmap.Config.ARGB_8888, false)
        } else {
            source
        }
}
