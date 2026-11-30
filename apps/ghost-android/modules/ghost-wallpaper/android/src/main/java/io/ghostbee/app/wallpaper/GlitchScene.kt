package io.ghostbee.app.wallpaper

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.PorterDuffColorFilter
import android.graphics.RectF
import kotlin.math.min

/**
 * (5) Glitch: the hooded bee with a faint red channel offset. Every 2.4 s (some periods stay
 * quiet) a short burst of 0.26 to 0.6 s tears horizontal slices of it sideways, with red (and
 * once yellow) channel copies, and a thin tear line or two. Datamosh bands of blocks (graphite,
 * line grey, deep red) drift down slowly all the time, stronger during a burst. No full-screen
 * flash: only slices change, at most about 11 times a second. 20 fps.
 */
internal class GlitchScene(context: Context) : WallpaperScene {
  override val stillMs = 14_600L

  private val dp = context.resources.displayMetrics.density
  private val mark: Bitmap? = loadMark(context)
  private val bitmap = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
  private val red = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG).apply {
    colorFilter = PorterDuffColorFilter(Ghost.RED, PorterDuff.Mode.SRC_IN)
  }
  private val yellow = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG).apply {
    colorFilter = PorterDuffColorFilter(Ghost.YELLOW, PorterDuff.Mode.SRC_IN)
  }
  private val fill = Paint()
  private val calm = CalmBands()
  private val dst = RectF()
  private val tmp = RectF()
  private var w = 0f
  private var h = 0f

  override fun resize(width: Int, height: Int) {
    w = width.toFloat()
    h = height.toFloat()
    val size = min(w * 0.62f, h * 0.30f)
    dst.set(w / 2f - size / 2f, h * 0.56f - size / 2f, w / 2f + size / 2f, h * 0.56f + size / 2f)
    calm.resize(width, height)
  }

  private fun drawMark(canvas: Canvas, dx: Float, paint: Paint) {
    val m = mark ?: return
    tmp.set(dst.left + dx, dst.top, dst.right + dx, dst.bottom)
    canvas.drawBitmap(m, null, tmp, paint)
  }

  override fun draw(canvas: Canvas, timeMs: Long, shift: Float) {
    canvas.drawColor(Ghost.BG)
    val sec = timeMs / 1000f
    val b = (timeMs / PERIOD).toInt()
    val within = (timeMs % PERIOD).toInt()
    val dur = 260 + (340f * unit(b, 1, 51)).toInt()
    val burst = unit(b, 2, 51) >= 0.25f && within < dur
    val seed = b * 31 + within / 90

    // Datamosh bands.
    val span = h * 0.62f
    val top0 = h * 0.24f
    val fq = (timeMs / 220).toInt()
    for (j in 0 until BANDS) {
      val speed = (6f + 14f * unit(j, 1, 60)) * dp
      val y = top0 + (sec * speed + unit(j, 2, 60) * span) % span
      val bh = (8f + 22f * unit(j, 3, 60)) * dp
      var x = 0f
      var k = 0
      while (x < w && k < 80) {
        val bw = (6f + 58f * unit(j, k, 62)) * dp
        if (unit(j, k * 7 + fq, 63) >= 0.4f) {
          val color = BAND_COLORS[hash(j, k, 64) % BAND_COLORS.size]
          var a = 40f + 100f * unit(j, k, 65)
          if (burst) a *= 1.6f
          fill.color = Ghost.alpha(color, a.toInt())
          canvas.drawRect(x + shift, y, x + shift + bw, y + bh, fill)
        }
        x += bw + 2f * unit(j, k, 66) * dp
        k++
      }
    }

    // The mark, with a faint red channel offset.
    canvas.save()
    canvas.translate(shift, 0f)
    red.alpha = 110
    drawMark(canvas, -2f * dp, red)
    bitmap.alpha = 255
    drawMark(canvas, 0f, bitmap)

    if (burst) {
      val n = 3 + hash(seed, 0, 52) % 4
      for (i in 0 until n) {
        val y0 = dst.top + unit(seed, i, 53) * dst.height()
        val hh = (4f + 26f * unit(seed, i, 54)) * dp
        val mag = (8f + 36f * unit(seed, i, 56)) * dp
        val dx = (unit(seed, i, 55) * 2f - 1f) * mag
        canvas.save()
        canvas.clipRect(-shift, y0, w - shift, y0 + hh)
        fill.color = Ghost.BG
        canvas.drawRect(-shift, y0, w - shift, y0 + hh, fill)
        red.alpha = 170
        drawMark(canvas, dx - 5f * dp, red)
        if (i == 0) {
          yellow.alpha = 80
          drawMark(canvas, dx + 4f * dp, yellow)
        }
        drawMark(canvas, dx, bitmap)
        canvas.restore()
      }
      val lines = 1 + hash(seed, 1, 57) % 2
      fill.color = Ghost.alpha(Ghost.RED, 150)
      for (j in 0 until lines) {
        val y = dst.top - 20f * dp + unit(seed, j, 58) * (dst.height() + 40f * dp)
        canvas.drawRect(-shift, y, w - shift, y + dp, fill)
      }
    }
    canvas.restore()
    calm.draw(canvas)
  }

  override fun release() {
    mark?.recycle()
  }

  private companion object {
    const val PERIOD = 2_400L
    const val BANDS = 4
    val BAND_COLORS = intArrayOf(Ghost.PANEL2, Ghost.LINE, Ghost.DEEP)
  }
}
