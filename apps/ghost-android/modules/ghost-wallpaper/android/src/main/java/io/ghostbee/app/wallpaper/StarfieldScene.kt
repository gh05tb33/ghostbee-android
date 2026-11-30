package io.ghostbee.app.wallpaper

import android.content.Context
import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Shader
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * (10) Starfield: stars drift slowly outward from the lower middle (a very slow warp, 40 to 90 s
 * per star), twinkling. A red HUD sweep line glides down the screen every 7 s with ticks, a soft
 * trail and a bearing readout; stars it passes brighten and the nearest gets a lock bracket.
 * HUD corner brackets frame the middle of the screen. 24 fps.
 */
internal class StarfieldScene(context: Context) : WallpaperScene {
  override val stillMs = 2_600L

  private val dp = context.resources.displayMetrics.density
  private val star = Paint(Paint.ANTI_ALIAS_FLAG)
  private val line = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.STROKE
    strokeWidth = 1.5f * dp
  }
  private val trail = Paint()
  private val text = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    typeface = monoTypeface(context)
    textSize = 11f * dp
    color = Ghost.alpha(Ghost.RED, 190)
    textAlign = Paint.Align.RIGHT
  }
  private val calm = CalmBands()
  private var w = 0f
  private var h = 0f
  private var fx = 0f
  private var fy = 0f
  private var maxR = 1f
  private var top = 0f
  private var bottom = 0f

  override fun resize(width: Int, height: Int) {
    w = width.toFloat()
    h = height.toFloat()
    fx = w / 2f
    fy = h * 0.58f
    maxR = hypot(w, h) * 0.6f
    top = h * 0.24f
    bottom = h * 0.88f
    trail.shader = LinearGradient(
      0f,
      -TRAIL_DP * dp,
      0f,
      0f,
      intArrayOf(Ghost.alpha(Ghost.RED, 0), Ghost.alpha(Ghost.RED, 34)),
      floatArrayOf(0f, 1f),
      Shader.TileMode.CLAMP,
    )
    calm.resize(width, height)
  }

  override fun draw(canvas: Canvas, timeMs: Long, shift: Float) {
    canvas.drawColor(Ghost.BG)
    val sec = timeMs / 1000f
    // Sweep: eased from top to bottom, then a short rest.
    val p = (timeMs % SWEEP_MS) / SWEEP_MS.toFloat()
    val k = smoothstep(0f, 0.86f, p)
    val sweepY = top + (bottom - top) * k
    val sweeping = p < 0.86f

    var lockX = 0f
    var lockY = 0f
    var lockD = Float.MAX_VALUE
    for (i in 0 until STARS) {
      val period = 40f + 50f * unit(i, 1, 90)
      val life = ((sec / period + unit(i, 2, 90)) % 1f)
      val a = unit(i, 3, 90) * 6.2832f
      val r = maxR * life.pow(1.3f)
      val x = fx + cos(a) * r + shift * (0.3f + life)
      val y = fy + sin(a) * r
      if (x < -4f || x > w + 4f || y < -4f || y > h + 4f) continue
      val tw = 0.6f + 0.4f * sin(sec * (0.7f + 1.3f * unit(i, 4, 90)) + 6.28f * unit(i, 5, 90))
      var alpha = (90f + 165f * sqrt(life)) * tw
      val near = abs(y - sweepY)
      if (sweeping && near < 24f * dp) alpha += 120f * (1f - near / (24f * dp))
      star.color = Ghost.alpha(if (unit(i, 6, 90) < 0.12f) Ghost.FLARE else Ghost.FG, alpha.toInt())
      canvas.drawCircle(x, y, (0.8f + 1.8f * life) * dp, star)
      if (sweeping && near < lockD && y > top && y < bottom) {
        lockD = near
        lockX = x
        lockY = y
      }
    }

    // HUD corners around the middle.
    line.color = Ghost.alpha(Ghost.RED, 90)
    val inset = 18f * dp
    val len = 22f * dp
    brackets(canvas, inset, top, w - inset, bottom, len)

    if (sweeping) {
      canvas.save()
      canvas.translate(0f, sweepY)
      canvas.drawRect(0f, -TRAIL_DP * dp, w, 0f, trail)
      canvas.restore()
      line.color = Ghost.alpha(Ghost.RED, 170)
      canvas.drawLine(inset, sweepY, w - inset, sweepY, line)
      var x = inset
      var n = 0
      while (x < w - inset) {
        val t = if (n % 4 == 0) 7f * dp else 3.5f * dp
        canvas.drawLine(x, sweepY - t, x, sweepY, line)
        x += 24f * dp
        n++
      }
      canvas.drawText(
        "Y %03d".format(((sweepY - top) / (bottom - top) * 999f).toInt()),
        w - inset,
        sweepY - 8f * dp,
        text,
      )
      if (lockD < 60f * dp) {
        line.color = Ghost.alpha(Ghost.RED, 200)
        val s = 7f * dp
        brackets(canvas, lockX - s, lockY - s, lockX + s, lockY + s, 3.5f * dp)
      }
    }
    calm.draw(canvas)
  }

  private fun brackets(canvas: Canvas, l: Float, t: Float, r: Float, b: Float, len: Float) {
    canvas.drawLine(l, t, l + len, t, line)
    canvas.drawLine(l, t, l, t + len, line)
    canvas.drawLine(r, t, r - len, t, line)
    canvas.drawLine(r, t, r, t + len, line)
    canvas.drawLine(l, b, l + len, b, line)
    canvas.drawLine(l, b, l, b - len, line)
    canvas.drawLine(r, b, r - len, b, line)
    canvas.drawLine(r, b, r, b - len, line)
  }

  private companion object {
    const val STARS = 220
    const val SWEEP_MS = 7_000L
    const val TRAIL_DP = 46f
  }
}
