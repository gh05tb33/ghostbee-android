package io.ghostbee.app.wallpaper

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import kotlin.math.exp
import kotlin.math.hypot
import kotlin.math.sqrt

/**
 * (9) Honeycomb: a grid of thin graphite hexagons. Every 5.2 s a pulse ring spreads from the core
 * cell (lower middle), lighting the cells it passes in red; about one cell in 23 glows faint yellow
 * (honey) as the ring passes. The grid is one path built once per size. 15 fps.
 */
internal class HiveScene(context: Context) : WallpaperScene {
  override val stillMs = 1_900L

  private val dp = context.resources.displayMetrics.density
  private val radius = 17f * dp
  private val grid = Path()
  private val hex = Path()
  private val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.STROKE
    strokeWidth = dp
  }
  private val fill = Paint(Paint.ANTI_ALIAS_FLAG)
  private val calm = CalmBands()
  private var cx = FloatArray(0)
  private var cy = FloatArray(0)
  private var dist = FloatArray(0)
  private var honey = BooleanArray(0)
  private var maxD = 1f
  private var core = 0

  override fun resize(width: Int, height: Int) {
    val w = width.toFloat()
    val h = height.toFloat()
    val hw = sqrt(3f) * radius
    val rowH = 1.5f * radius
    val cols = (w / hw).toInt() + 3
    val rows = (h / rowH).toInt() + 3
    val fx = w / 2f
    val fy = h * 0.58f
    val n = cols * rows
    cx = FloatArray(n)
    cy = FloatArray(n)
    dist = FloatArray(n)
    honey = BooleanArray(n)
    hex.reset()
    for (k in 0 until 6) {
      val a = Math.toRadians(60.0 * k - 30.0)
      val px = (radius * 0.92f * Math.cos(a)).toFloat()
      val py = (radius * 0.92f * Math.sin(a)).toFloat()
      if (k == 0) hex.moveTo(px, py) else hex.lineTo(px, py)
    }
    hex.close()
    grid.reset()
    var best = Float.MAX_VALUE
    var i = 0
    for (r in 0 until rows) {
      for (c in 0 until cols) {
        val x = (c - 1) * hw + if (r % 2 == 1) hw / 2f else 0f
        val y = (r - 1) * rowH
        cx[i] = x
        cy[i] = y
        dist[i] = hypot(x - fx, y - fy)
        honey[i] = hash(c, r, 80) % 23 == 0
        if (dist[i] < best) {
          best = dist[i]
          core = i
        }
        grid.addPath(hex, x, y)
        i++
      }
    }
    maxD = hypot(w, h) * 0.62f
    calm.resize(width, height)
  }

  override fun draw(canvas: Canvas, timeMs: Long, shift: Float) {
    canvas.drawColor(Ghost.BG)
    if (cx.isEmpty()) return
    canvas.save()
    canvas.translate(shift, 0f)
    stroke.color = Ghost.LINE
    canvas.drawPath(grid, stroke)
    val ring = (timeMs % PERIOD) / PERIOD.toFloat() * maxD
    val band = 42f * dp
    for (i in cx.indices) {
      val k = (dist[i] - ring) / band
      val v = exp(-k * k)
      if (v < 0.03f) continue
      canvas.save()
      canvas.translate(cx[i], cy[i])
      if (honey[i]) {
        fill.color = Ghost.alpha(Ghost.YELLOW, (30f + 90f * v).toInt())
        canvas.drawPath(hex, fill)
      } else {
        fill.color = Ghost.alpha(Ghost.DEEP, (60f * v).toInt())
        canvas.drawPath(hex, fill)
      }
      stroke.color = Ghost.alpha(Ghost.RED, (255f * v).toInt())
      canvas.drawPath(hex, stroke)
      canvas.restore()
    }
    // The core cell breathes.
    val breath = 0.5f - 0.5f * Math.cos(2.0 * Math.PI * (timeMs % PERIOD) / PERIOD).toFloat()
    canvas.save()
    canvas.translate(cx[core], cy[core])
    fill.color = Ghost.alpha(Ghost.RED, (90f + 120f * breath).toInt())
    canvas.drawPath(hex, fill)
    canvas.restore()
    canvas.restore()
    calm.draw(canvas)
  }

  private companion object {
    const val PERIOD = 5_200L
  }
}
