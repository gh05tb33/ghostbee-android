package io.ghostbee.app.wallpaper

import android.content.Context
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.SweepGradient
import java.util.Locale
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin

/**
 * (2) Radar: a slow HUD sweep (one turn in 6 s) over range rings and a bezel of ticks, a faint grid,
 * corner brackets and a few contacts that light up as the sweep passes. Below the clock area. 20 fps.
 */
internal class RadarScene(context: Context) : WallpaperScene {
  override val stillMs = 4_700L

  private val dp = context.resources.displayMetrics.density
  private val calm = CalmTop()
  private val grid = stroke(Ghost.alpha(Ghost.RED, 13), 1f)
  private val ring = stroke(Ghost.alpha(Ghost.RED, 64), 1f * dp)
  private val faint = stroke(Ghost.alpha(Ghost.RED, 40), 1f * dp)
  private val ticks = stroke(Ghost.alpha(Ghost.RED, 110), 1f * dp)
  private val edge = stroke(Ghost.alpha(Ghost.RED, 220), 1.5f * dp)
  private val bracket = stroke(Ghost.alpha(Ghost.RED, 200), 2f * dp)
  private val corner = stroke(Ghost.alpha(Ghost.RED, 120), 1.5f * dp)
  private val halo = stroke(Ghost.RED, 1f * dp)
  private val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
  private val sweep = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
  private val text = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    typeface = monoTypeface(context)
    textSize = 12f * dp
    color = Ghost.alpha(Ghost.RED, 170)
  }
  private val rotation = Matrix()
  private var shader: SweepGradient? = null
  private var tickLines = FloatArray(0)

  private var w = 0f
  private var h = 0f
  private var cx = 0f
  private var cy = 0f
  private var r = 0f

  override fun resize(width: Int, height: Int) {
    w = width.toFloat()
    h = height.toFloat()
    cx = w / 2f
    cy = h * 0.58f
    r = min(w * 0.42f, h * 0.3f)
    // Leading edge at angle 0 of the gradient, fading behind it (counter-clockwise).
    shader = SweepGradient(
      cx,
      cy,
      intArrayOf(Ghost.alpha(Ghost.RED, 0), Ghost.alpha(Ghost.RED, 0), Ghost.alpha(Ghost.RED, 120)),
      floatArrayOf(0f, 0.72f, 1f),
    )
    sweep.shader = shader
    // 72 bezel ticks (every 5°), longer every 30°.
    tickLines = FloatArray(72 * 4)
    for (i in 0 until 72) {
      val a = Math.toRadians(i * 5.0)
      val len = if (i % 6 == 0) 9f * dp else 4f * dp
      tickLines[i * 4] = cx + (r * cos(a)).toFloat()
      tickLines[i * 4 + 1] = cy + (r * sin(a)).toFloat()
      tickLines[i * 4 + 2] = cx + ((r - len) * cos(a)).toFloat()
      tickLines[i * 4 + 3] = cy + ((r - len) * sin(a)).toFloat()
    }
    calm.resize(width, height)
  }

  override fun draw(canvas: Canvas, timeMs: Long, shift: Float) {
    canvas.drawColor(Ghost.BG)
    drawGrid(canvas, shift * 0.4f)
    drawCorners(canvas)

    canvas.save()
    canvas.translate(shift, 0f)
    for (k in 1..4) canvas.drawCircle(cx, cy, r * k / 4f, if (k == 4) ring else faint)
    canvas.drawLine(cx - r, cy, cx + r, cy, faint)
    canvas.drawLine(cx, cy - r, cx, cy + r, faint)
    canvas.drawLines(tickLines, ticks)

    // Sweep: 0° points up, clockwise.
    val deg = (timeMs % SWEEP_MS) / SWEEP_MS.toFloat() * 360f - 90f
    rotation.setRotate(deg, cx, cy)
    shader?.setLocalMatrix(rotation)
    canvas.drawCircle(cx, cy, r, sweep)
    val rad = Math.toRadians(deg.toDouble())
    canvas.drawLine(cx, cy, cx + (r * cos(rad)).toFloat(), cy + (r * sin(rad)).toFloat(), edge)
    drawContacts(canvas, timeMs, deg)
    fill.color = Ghost.RED
    canvas.drawCircle(cx, cy, 2.5f * dp, fill)
    drawBrackets(canvas)
    drawReadout(canvas, timeMs, deg)
    canvas.restore()

    calm.draw(canvas)
  }

  /** Six contacts per 24 s; each one flares when the sweep passes it and fades over the turn. */
  private fun drawContacts(canvas: Canvas, timeMs: Long, deg: Float) {
    val epoch = (timeMs / EPOCH_MS).toInt()
    for (i in 0 until 6) {
      val a = unit(epoch, i, 21) * 360f - 90f
      val d = r * (0.18f + 0.76f * unit(epoch, i, 22))
      val age = ((deg - a) % 360f + 360f) % 360f
      val b = (1f - age / 360f).pow(2.2f)
      val rad = Math.toRadians(a.toDouble())
      val x = cx + (d * cos(rad)).toFloat()
      val y = cy + (d * sin(rad)).toFloat()
      fill.color = Ghost.alpha(Ghost.RED, (40 + 215 * b).toInt())
      canvas.drawCircle(x, y, 3f * dp, fill)
      halo.color = Ghost.alpha(Ghost.RED, (90 * b).toInt())
      canvas.drawCircle(x, y, 3f * dp + 10f * dp * (1f - b), halo)
    }
  }

  private fun drawGrid(canvas: Canvas, dx: Float) {
    val step = 40f * dp
    var x = (cx + dx) % step
    while (x < w) {
      canvas.drawLine(x, 0f, x, h, grid)
      x += step
    }
    var y = cy % step
    while (y < h) {
      canvas.drawLine(0f, y, w, y, grid)
      y += step
    }
  }

  private fun drawCorners(canvas: Canvas) {
    val inset = 18f * dp
    val len = 26f * dp
    bracketSet(canvas, inset, inset, w - inset, h - inset, len, corner)
  }

  private fun drawBrackets(canvas: Canvas) {
    val half = r + 14f * dp
    bracketSet(canvas, cx - half, cy - half, cx + half, cy + half, 22f * dp, bracket)
  }

  private fun drawReadout(canvas: Canvas, timeMs: Long, deg: Float) {
    val y = cy + r + 14f * dp + 26f * dp
    if (y > h - 24f * dp) return
    val half = r + 14f * dp
    val bearing = floor((deg + 90f + 360f) % 360f).toInt()
    text.textAlign = Paint.Align.LEFT
    canvas.drawText(String.format(Locale.ROOT, "%03d°", bearing), cx - half, y, text)
    text.textAlign = Paint.Align.RIGHT
    val hex = ((timeMs / 1000L) and 0xFFFFL).toInt()
    canvas.drawText(String.format(Locale.ROOT, "0x%04X", hex), cx + half, y, text)
  }

  private fun bracketSet(c: Canvas, l: Float, t: Float, rt: Float, b: Float, len: Float, p: Paint) {
    c.drawLine(l, t, l + len, t, p)
    c.drawLine(l, t, l, t + len, p)
    c.drawLine(rt, t, rt - len, t, p)
    c.drawLine(rt, t, rt, t + len, p)
    c.drawLine(l, b, l + len, b, p)
    c.drawLine(l, b, l, b - len, p)
    c.drawLine(rt, b, rt - len, b, p)
    c.drawLine(rt, b, rt, b - len, p)
  }

  private fun stroke(color: Int, width: Float) = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.STROKE
    strokeWidth = width
    this.color = color
  }

  private companion object {
    const val SWEEP_MS = 6_000L
    const val EPOCH_MS = 24_000L
  }
}
