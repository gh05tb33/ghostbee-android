package io.ghostbee.app.wallpaper

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.pow

/**
 * (1) Code rain: columns of falling hex / fastboot-like glyphs on a fixed grid, red trails fading
 * to deep red, one column in five with a bright head. Glyphs change slowly per cell. 20 fps.
 */
internal class CodeRainScene(context: Context) : WallpaperScene {
  override val stillMs = 9_400L

  private val density = context.resources.displayMetrics.density
  private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    typeface = monoTypeface(context)
    textSize = 15f * density
    textAlign = Paint.Align.CENTER
  }
  private val calm = CalmTop()
  private val colW = paint.measureText("0") * 1.3f
  private val rowH = paint.textSize * 1.2f

  private var cols = 0
  private var rows = 0
  private var speed = FloatArray(0)
  private var phase = FloatArray(0)
  private var cycle = FloatArray(0)
  private var trail = IntArray(0)
  private var bright = BooleanArray(0)

  override fun resize(width: Int, height: Int) {
    // One spare column on each side for the parallax shift.
    cols = ceil(width / colW).toInt() + 2
    rows = ceil(height / rowH).toInt() + 1
    speed = FloatArray(cols) { 2.5f + 7.5f * unit(it, 1, 0) }
    trail = IntArray(cols) { 9 + (unit(it, 2, 0) * 21f).toInt() }
    cycle = FloatArray(cols) { rows + trail[it] + floor(unit(it, 5, 0) * rows * 0.35f) }
    phase = FloatArray(cols) { unit(it, 3, 0) * cycle[it] }
    bright = BooleanArray(cols) { unit(it, 4, 0) < 0.2f }
    calm.resize(width, height)
  }

  override fun draw(canvas: Canvas, timeMs: Long, shift: Float) {
    canvas.drawColor(Ghost.BG)
    val sec = timeMs / 1000f
    for (c in 0 until cols) {
      val x = shift + (c - 1) * colW + colW / 2f
      val head = (sec * speed[c] + phase[c]) % cycle[c]
      val headRow = floor(head).toInt()
      val frac = head - headRow
      val n = trail[c]
      for (i in 0..n) {
        val r = headRow - i
        if (r < 0) break
        if (r >= rows) continue
        val fade = 1f - (i + frac) / (n + 1)
        val color = when {
          i == 0 -> if (bright[c]) Ghost.FLARE else Ghost.RED
          i <= n * 0.45f -> Ghost.RED
          else -> Ghost.DEEP
        }
        val a = if (i == 0) 255 else (235f * fade.pow(1.6f)).toInt()
        paint.color = Ghost.alpha(color, a)
        val period = 0.35f + 1.4f * unit(c, r, 7)
        val k = floor(sec / period + unit(c, r, 8) * 7f).toInt()
        val g = hash(c, r, k * 16 + 9) % GLYPHS.size
        canvas.drawText(GLYPHS, g, 1, x, (r + 1) * rowH - rowH * 0.22f, paint)
      }
    }
    calm.draw(canvas)
  }

  private companion object {
    val GLYPHS = "0123456789ABCDEF:>_#/".toCharArray()
  }
}
