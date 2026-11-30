package io.ghostbee.app.wallpaper

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RadialGradient
import android.graphics.RectF
import android.graphics.Shader
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.sin

/**
 * (3) Eye / (4) Online: the hooded c4 bee mark (res/drawable-nodpi, 512 px) in the lower middle,
 * its eye glowing in a slow pulse (4.8 s), a soft halo behind it and dust drifting up that fades
 * out before the clock area. `online`: the green-eyed mark and a green accent. 12 fps.
 */
internal class EyeScene(context: Context, private val online: Boolean) : WallpaperScene {
  override val stillMs = 2_400L

  private val dp = context.resources.displayMetrics.density
  private val accent = if (online) Ghost.GREEN else Ghost.RED
  private val deep = if (online) Ghost.GREEN_DEEP else Ghost.DEEP
  private val mark: Bitmap? = loadMark(context, online)
  private val bitmapPaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
  private val haloPaint = Paint(Paint.ANTI_ALIAS_FLAG)
  private val eyePaint = Paint(Paint.ANTI_ALIAS_FLAG)
  private val dust = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
  private val calm = CalmTop()
  private val dst = RectF()

  private var w = 0f
  private var h = 0f
  private var cx = 0f
  private var cy = 0f
  private var size = 0f
  private var eyeX = 0f
  private var eyeY = 0f
  private var eyeR = 0f

  override fun resize(width: Int, height: Int) {
    w = width.toFloat()
    h = height.toFloat()
    size = min(w * 0.8f, h * 0.4f)
    cx = w / 2f
    cy = h * 0.57f
    eyeX = cx - size / 2f + size * EYE_X
    eyeY = cy - size / 2f + size * EYE_Y
    eyeR = size * 0.17f
    haloPaint.shader = RadialGradient(
      cx,
      cy,
      size * 0.72f,
      intArrayOf(Ghost.alpha(deep, 70), Ghost.alpha(deep, 0)),
      null,
      Shader.TileMode.CLAMP,
    )
    eyePaint.shader = RadialGradient(
      eyeX,
      eyeY,
      eyeR,
      intArrayOf(Ghost.alpha(accent, 255), Ghost.alpha(accent, 90), Ghost.alpha(accent, 0)),
      floatArrayOf(0f, 0.35f, 1f),
      Shader.TileMode.CLAMP,
    )
    calm.resize(width, height)
  }

  override fun draw(canvas: Canvas, timeMs: Long, shift: Float) {
    canvas.drawColor(Ghost.BG)
    val sec = timeMs / 1000f
    val pulse = 0.5f - 0.5f * cos(2f * PI.toFloat() * (timeMs % PULSE_MS) / PULSE_MS)

    canvas.save()
    canvas.translate(shift * 0.3f, 0f)
    haloPaint.alpha = (255 * (0.75f + 0.25f * pulse)).toInt()
    canvas.drawCircle(cx, cy, size * 0.72f, haloPaint)
    canvas.restore()

    drawDust(canvas, sec, shift * 0.6f, back = true)

    canvas.save()
    canvas.translate(shift * 0.5f, 0f)
    val bmp = mark
    if (bmp != null) {
      dst.set(cx - size / 2f, cy - size / 2f, cx + size / 2f, cy + size / 2f)
      canvas.drawBitmap(bmp, null, dst, bitmapPaint)
    }
    eyePaint.alpha = (60 + 170 * pulse).toInt()
    canvas.drawCircle(eyeX, eyeY, eyeR, eyePaint)
    canvas.restore()

    drawDust(canvas, sec, shift, back = false)
    calm.draw(canvas)
  }

  /** Dust rising slowly with a small sideways sway; half behind the mark, half in front. */
  private fun drawDust(canvas: Canvas, sec: Float, dx: Float, back: Boolean) {
    val span = h * 1.15f
    for (i in 0 until DUST) {
      if ((i % 2 == 0) != back) continue
      val speed = (8f + 20f * unit(i, 31, 0)) * dp
      val y = h + 10f * dp - ((sec * speed + unit(i, 32, 0) * span) % span)
      val sway = sin(sec * (0.3f + 0.5f * unit(i, 34, 0)) + 6.28f * unit(i, 35, 0))
      val x = dx + unit(i, 33, 0) * w + sway * (5f + 14f * unit(i, 36, 0)) * dp
      val twinkle = 0.55f + 0.45f * sin(sec * (0.8f + 1.2f * unit(i, 38, 0)) + 6.28f * unit(i, 39, 0))
      val a = (40f + 150f * unit(i, 40, 0)) * twinkle * smoothstep(h * 0.24f, h * 0.46f, y)
      if (a < 2f) continue
      dust.color = Ghost.alpha(if (unit(i, 41, 0) < 0.7f) accent else deep, a.toInt())
      canvas.drawCircle(x, y, (0.8f + 1.6f * unit(i, 37, 0)) * dp, dust)
    }
  }

  private companion object {
    /** Centre of the red eye in the 512 px mark (scripts/wallpapers.mjs measures it). */
    const val EYE_X = 0.588f
    const val EYE_Y = 0.422f
    const val PULSE_MS = 4_800L
    const val DUST = 30
  }
}
