package io.ghostbee.app.wallpaper

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin

/**
 * (8) Wire: a wireframe terrain gliding slowly towards you under a low yellow sun cut by bars. Red
 * lines near, deep red far, a flatter valley in the middle. The terrain is a fixed sum of sines,
 * so every frame is a pure function of time. 20 fps.
 */
internal class WireScene(context: Context) : WallpaperScene {
  override val stillMs = 5_000L

  private val dp = context.resources.displayMetrics.density
  private val line = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.STROKE
    strokeWidth = 1.2f * dp
  }
  private val fill = Paint(Paint.ANTI_ALIAS_FLAG)
  private val calm = CalmBands()
  private val path = Path()
  private var segs = FloatArray(NX * 4)
  private val sx = Array(NZ) { FloatArray(NX) }
  private val sy = Array(NZ) { FloatArray(NX) }
  private val alpha = IntArray(NZ)
  private var w = 0f
  private var h = 0f
  private var horizon = 0f
  private var focal = 0f

  override fun resize(width: Int, height: Int) {
    w = width.toFloat()
    h = height.toFloat()
    horizon = h * 0.42f
    focal = w * 0.9f
    calm.resize(width, height)
  }

  override fun draw(canvas: Canvas, timeMs: Long, shift: Float) {
    canvas.drawColor(Ghost.BG)
    val sec = timeMs / 1000f
    val cx = w / 2f + shift

    // Sun: a yellow half disc on the horizon, cut by background bars.
    val r = 46f * dp
    fill.color = Ghost.alpha(Ghost.YELLOW, 200)
    canvas.drawCircle(cx, horizon, r, fill)
    fill.color = Ghost.BG
    canvas.drawRect(cx - r - 2f, horizon, cx + r + 2f, horizon + r + 2f, fill)
    for (i in 0 until 4) {
      val y = horizon - r * (0.12f + 0.16f * i)
      canvas.drawRect(cx - r - 2f, y, cx + r + 2f, y + (1.5f + i) * dp, fill)
    }
    line.color = Ghost.alpha(Ghost.RED, 120)
    canvas.drawLine(0f, horizon, w, horizon, line)

    // Terrain grid, far rows first.
    val travel = sec * SPEED
    val off = travel % DZ
    for (i in 0 until NZ) {
      val z = Z0 + i * DZ - off
      val zw = z + travel
      val near = smoothstep(Z0, Z0 + DZ, z)
      val far = 1f - smoothstep(Z0 + (NZ - 3) * DZ, Z0 + (NZ - 1) * DZ, z)
      val depth = (z - Z0) / ((NZ - 1) * DZ)
      alpha[i] = ((20f + 200f * (1f - depth).pow(1.2f)) * near * far).toInt()
      for (j in 0 until NX) {
        val x = X_SPAN * (j / (NX - 1f) * 2f - 1f)
        sx[i][j] = cx + x * focal / z
        sy[i][j] = horizon + (CAM - height(x, zw)) * focal / z
      }
    }
    for (i in NZ - 1 downTo 0) {
      if (alpha[i] <= 0) continue
      line.color = Ghost.alpha(if (i > NZ / 2) Ghost.DEEP else Ghost.RED, alpha[i])
      path.reset()
      path.moveTo(sx[i][0], sy[i][0])
      for (j in 1 until NX) path.lineTo(sx[i][j], sy[i][j])
      canvas.drawPath(path, line)
      if (i > 0) {
        for (j in 0 until NX) {
          segs[j * 4] = sx[i][j]
          segs[j * 4 + 1] = sy[i][j]
          segs[j * 4 + 2] = sx[i - 1][j]
          segs[j * 4 + 3] = sy[i - 1][j]
        }
        canvas.drawLines(segs, line)
      }
    }
    calm.draw(canvas)
  }

  companion object {
    const val NX = 23
    const val NZ = 26
    const val Z0 = 0.5f
    const val DZ = 0.32f
    const val X_SPAN = 3.5f
    const val CAM = 0.64f
    const val SPEED = 0.18f

    /** Terrain height (world units): a sum of sines, flatter in the middle valley. */
    fun height(x: Float, z: Float): Float {
      val hgt = 0.35f * sin(0.9f * x + 0.6f * z) * cos(0.5f * z) +
        0.22f * sin(1.7f * x - 1.1f * z + 1.3f) +
        0.12f * sin(3.1f * x + 2.3f * z)
      return 0.3f * hgt * (0.35f + 0.65f * min(1f, abs(x) / 1.6f)) + 0.04f
    }
  }
}
