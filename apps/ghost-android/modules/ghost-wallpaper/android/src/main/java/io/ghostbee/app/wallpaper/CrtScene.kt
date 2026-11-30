package io.ghostbee.app.wallpaper

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.ColorMatrix
import android.graphics.ColorMatrixColorFilter
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Shader
import kotlin.math.min
import kotlin.math.sin

/**
 * (6) CRT: the hooded bee in red phosphor behind scanlines, a soft roll bar drifting down
 * (6.5 s), and now and then a scanline tear: a band of lines below a bright tear line wobbles
 * sideways for 0.3 s (every 3.2 s, some skipped). Short bursts of VHS noise blocks, a faint
 * tracking strip near the bottom, and a tape counter. 20 fps.
 */
internal class CrtScene(context: Context) : WallpaperScene {
  override val stillMs = 3_450L

  private val dp = context.resources.displayMetrics.density
  private val mark: Bitmap? = loadMark(context)
  private val phosphor = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG).apply {
    colorFilter = ColorMatrixColorFilter(PHOSPHOR)
  }
  private val fill = Paint()
  private val scan = Paint().apply {
    color = Ghost.alpha(Ghost.BG, 110)
    strokeWidth = 1f
  }
  private val roll = Paint()
  private val text = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    typeface = monoTypeface(context)
    textSize = 12f * dp
    color = Ghost.alpha(Ghost.RED, 160)
  }
  private val calm = CalmBands()
  private val dst = RectF()
  private val tmp = RectF()
  private var lines = FloatArray(0)
  private var w = 0f
  private var h = 0f

  override fun resize(width: Int, height: Int) {
    w = width.toFloat()
    h = height.toFloat()
    val size = min(w * 0.6f, h * 0.29f)
    dst.set(w / 2f - size / 2f, h * 0.55f - size / 2f, w / 2f + size / 2f, h * 0.55f + size / 2f)
    val step = 3f * dp
    val n = ((h * 0.72f) / step).toInt()
    lines = FloatArray(n * 4)
    for (i in 0 until n) {
      val y = h * 0.20f + i * step
      lines[i * 4] = 0f
      lines[i * 4 + 1] = y
      lines[i * 4 + 2] = w
      lines[i * 4 + 3] = y
    }
    roll.shader = LinearGradient(
      0f,
      0f,
      0f,
      ROLL_DP * dp,
      intArrayOf(Ghost.alpha(Ghost.RED, 0), Ghost.alpha(Ghost.RED, 22), Ghost.alpha(Ghost.RED, 0)),
      floatArrayOf(0f, 0.5f, 1f),
      Shader.TileMode.CLAMP,
    )
    calm.resize(width, height)
  }

  private fun drawMark(canvas: Canvas, dx: Float) {
    val m = mark ?: return
    tmp.set(dst.left + dx, dst.top, dst.right + dx, dst.bottom)
    canvas.drawBitmap(m, null, tmp, phosphor)
  }

  override fun draw(canvas: Canvas, timeMs: Long, shift: Float) {
    canvas.drawColor(Ghost.BG)
    canvas.save()
    canvas.translate(shift, 0f)
    drawMark(canvas, 0f)

    // Scanline tear.
    val b = (timeMs / TEAR_PERIOD).toInt()
    val within = (timeMs % TEAR_PERIOD).toInt()
    if (unit(b, 1, 71) > 0.2f && within < 300) {
      val ty = h * 0.30f + unit(b, 2, 71) * h * 0.45f
      val th = (80f + 140f * unit(b, 3, 71)) * dp
      val amp = (10f + 30f * unit(b, 4, 71)) * dp
      val strip = 6f * dp
      var y = ty
      while (y < ty + th) {
        val k = (y - ty) / th
        val dx = amp * sin((y - ty) / (20f * dp) + within / 40f) * (1f - k)
        canvas.save()
        canvas.clipRect(-shift, y, w - shift, y + strip)
        fill.color = Ghost.BG
        canvas.drawRect(-shift, y, w - shift, y + strip, fill)
        drawMark(canvas, dx)
        canvas.restore()
        y += strip
      }
      fill.color = Ghost.alpha(Ghost.RED, 200)
      canvas.drawRect(-shift, ty, w - shift, ty + dp, fill)
    }
    canvas.restore()

    // Roll bar.
    val top = h * 0.22f - ROLL_DP * dp
    val ry = top + (timeMs % ROLL_PERIOD) / ROLL_PERIOD.toFloat() * (h * 0.9f - top)
    canvas.save()
    canvas.translate(0f, ry)
    canvas.drawRect(0f, 0f, w, ROLL_DP * dp, roll)
    canvas.restore()

    // VHS noise blocks.
    val b2 = (timeMs / NOISE_PERIOD).toInt()
    val w2 = (timeMs % NOISE_PERIOD).toInt()
    val cell = 4f * dp
    if (unit(b2, 1, 72) > 0.3f && w2 < 420) {
      val q = w2 / 60
      val n = 2 + hash(b2, 0, 73) % 3
      for (i in 0 until n) {
        val bw = (40f + 120f * unit(b2, i, 74)) * dp
        val bh = (6f + 16f * unit(b2, i, 75)) * dp
        val x0 = unit(b2, i, 76) * (w - bw)
        val y0 = h * 0.26f + unit(b2, i, 77) * (h * 0.6f - bh)
        val cols = (bw / cell).toInt()
        val rows = (bh / cell).toInt().coerceAtLeast(1)
        for (cx in 0 until cols) {
          for (cy in 0 until rows) {
            val v = unit(i * 977 + q, cx * 131 + cy, 78)
            if (v <= 0.45f) continue
            fill.color = Ghost.alpha(Ghost.FG, (20f + 120f * (v - 0.45f) / 0.55f).toInt())
            canvas.drawRect(x0 + cx * cell, y0 + cy * cell, x0 + (cx + 1) * cell, y0 + (cy + 1) * cell, fill)
          }
        }
      }
    }

    // Tracking strip.
    val ty = h * 0.855f
    val tc = 3f * dp
    val qq = (timeMs / 80).toInt()
    var k = 0
    var x = 0f
    while (x < w) {
      if (unit(qq, k, 79) > 0.6f) {
        fill.color = Ghost.alpha(Ghost.FG, 40)
        canvas.drawRect(x, ty, x + tc, ty + 5f * dp, fill)
      }
      x += tc
      k++
    }

    canvas.drawLines(lines, scan)

    // Tape counter.
    val s = timeMs / 1000 + 754
    val counter = "%02d:%02d:%02d".format(s / 3600, (s / 60) % 60, s % 60)
    val oy = h * 0.80f
    text.textAlign = Paint.Align.LEFT
    canvas.drawText("▶ CH 03", dst.left + shift, oy, text)
    text.textAlign = Paint.Align.RIGHT
    canvas.drawText(counter, dst.right + shift, oy, text)

    calm.draw(canvas)
  }

  override fun release() {
    mark?.recycle()
  }

  private companion object {
    const val TEAR_PERIOD = 3_200L
    const val NOISE_PERIOD = 1_700L
    const val ROLL_PERIOD = 6_500L
    const val ROLL_DP = 70f

    /** Luminance to red phosphor (#FF4438 at white). */
    val PHOSPHOR = ColorMatrix(
      floatArrayOf(
        0.30f, 0.59f, 0.11f, 0f, 0f,
        0.08f, 0.158f, 0.029f, 0f, 0f,
        0.066f, 0.13f, 0.024f, 0f, 0f,
        0f, 0f, 0f, 1f, 0f,
      ),
    )
  }
}
