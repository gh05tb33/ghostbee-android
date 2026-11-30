package io.ghostbee.app.wallpaper

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Shader
import android.graphics.Typeface

/** Brand colours (apps/ghost-android/src/ui/theme.ts). */
internal object Ghost {
  const val BG = 0xFF07080A.toInt()
  const val RED = 0xFFFF4438.toInt()
  const val DEEP = 0xFFB3150F.toInt()
  const val GREEN = 0xFF3BE38A.toInt()
  const val GREEN_DEEP = 0xFF0F6B3A.toInt()
  /** A code-rain head that flares (pale red, almost white). */
  const val FLARE = 0xFFFFD6CF.toInt()
  /** Bee yellow: sparingly (a sun, a few honey cells, a warning token). */
  const val YELLOW = 0xFFF5B400.toInt()
  const val FG = 0xFFE8E6E1.toInt()
  const val DIM = 0xFF8B9198.toInt()
  const val PANEL2 = 0xFF14171B.toInt()
  const val LINE = 0xFF262A30.toInt()
  const val LINE2 = 0xFF3A3F47.toInt()

  fun alpha(color: Int, a: Int): Int = (color and 0x00FFFFFF) or (a.coerceIn(0, 255) shl 24)
}

/**
 * Deterministic hash → [0, 2^31): every scene is a pure function of time, so there is no state to
 * update, no allocation per frame, and the still frame is just one more time value. Same integer
 * arithmetic as scripts/wallpapers.mjs (the static images and thumbnails).
 */
internal fun hash(a: Int, b: Int, c: Int): Int {
  var h = (a * -0x61c88647) xor (b * 0x27d4eb2d) xor (c * 0x165667b1)
  h = h xor (h ushr 15)
  h *= 0x2c1b3c6d
  h = h xor (h ushr 12)
  h *= 0x297a2d39
  h = h xor (h ushr 15)
  return h and 0x7fffffff
}

/** [0, 1] from [hash]. */
internal fun unit(a: Int, b: Int, c: Int): Float = hash(a, b, c) / 2147483647f

internal fun smoothstep(edge0: Float, edge1: Float, x: Float): Float {
  val t = ((x - edge0) / (edge1 - edge0)).coerceIn(0f, 1f)
  return t * t * (3f - 2f * t)
}

/** The app's bundled JetBrains Mono (expo-font copies it to assets/fonts), else the system mono. */
internal fun monoTypeface(context: Context): Typeface =
  try {
    Typeface.createFromAsset(context.assets, "fonts/JetBrainsMono-Regular.ttf")
  } catch (e: RuntimeException) {
    Typeface.MONOSPACE
  }

/**
 * Lock-screen safe: the top of the screen (clock, date, notifications) fades to the background, so
 * nothing busy sits behind the clock.
 */
internal class CalmTop {
  private val paint = Paint()
  private var bottom = 0f
  private var right = 0f

  fun resize(width: Int, height: Int) {
    right = width.toFloat()
    bottom = height * 0.36f
    paint.shader = LinearGradient(
      0f,
      0f,
      0f,
      bottom,
      intArrayOf(Ghost.alpha(Ghost.BG, 235), Ghost.alpha(Ghost.BG, 160), Ghost.alpha(Ghost.BG, 0)),
      floatArrayOf(0f, 0.55f, 1f),
      Shader.TileMode.CLAMP,
    )
  }

  fun draw(canvas: Canvas) {
    if (bottom > 0f) canvas.drawRect(0f, 0f, right, bottom, paint)
  }
}

/**
 * The 0.3.0 wallpapers keep the top 22 % (lock-screen clock, date, notifications) and the bottom
 * 10 % (navigation, shortcuts) calm: both fade to the background.
 */
internal class CalmBands {
  private val top = Paint()
  private val bottom = Paint()
  private var topEnd = 0f
  private var bottomStart = 0f
  private var right = 0f
  private var height = 0f

  fun resize(width: Int, h: Int) {
    right = width.toFloat()
    height = h.toFloat()
    topEnd = h * TOP
    bottomStart = h * (1f - BOTTOM)
    top.shader = LinearGradient(
      0f,
      0f,
      0f,
      topEnd,
      intArrayOf(Ghost.alpha(Ghost.BG, 245), Ghost.alpha(Ghost.BG, 190), Ghost.alpha(Ghost.BG, 0)),
      floatArrayOf(0f, 0.6f, 1f),
      Shader.TileMode.CLAMP,
    )
    bottom.shader = LinearGradient(
      0f,
      bottomStart,
      0f,
      height,
      intArrayOf(Ghost.alpha(Ghost.BG, 0), Ghost.alpha(Ghost.BG, 220)),
      floatArrayOf(0f, 1f),
      Shader.TileMode.CLAMP,
    )
  }

  fun draw(canvas: Canvas) {
    if (topEnd > 0f) canvas.drawRect(0f, 0f, right, topEnd, top)
    if (height > 0f) canvas.drawRect(0f, bottomStart, right, height, bottom)
  }

  companion object {
    const val TOP = 0.22f
    const val BOTTOM = 0.10f
  }
}

/**
 * The hooded bee mark (res/drawable-nodpi, 512 px), or null when it can't be decoded. `online`:
 * the red eye (and its anti-aliased edge) turned green, the rest untouched; done once here rather
 * than bundling a second image (same rule as scripts/wallpapers.mjs greenEye).
 */
internal fun loadMark(context: Context, online: Boolean = false): Bitmap? {
  val bitmap = try {
    BitmapFactory.decodeResource(
      context.resources,
      R.drawable.ghost_wallpaper_mark,
      BitmapFactory.Options().apply {
        inScaled = false
        inMutable = online
      },
    )
  } catch (e: RuntimeException) {
    null
  } catch (e: OutOfMemoryError) {
    null
  } ?: return null
  if (!online) return bitmap
  val w = bitmap.width
  val h = bitmap.height
  val px = IntArray(w * h)
  bitmap.getPixels(px, 0, w, 0, 0, w, h)
  for (i in px.indices) {
    val c = px[i]
    val a = c ushr 24
    if (a == 0) continue
    val r = (c shr 16) and 0xFF
    val g = (c shr 8) and 0xFF
    val b = c and 0xFF
    if (r > 40 && r > 2 * g && r > 2 * b) {
      // Premultiplied-safe enough for the eye: scale green by the red channel's strength.
      px[i] = (a shl 24) or ((0x3B * r / 255) shl 16) or ((0xE3 * r / 255) shl 8) or (0x8A * r / 255)
    }
  }
  bitmap.setPixels(px, 0, w, 0, 0, w, h)
  return bitmap
}
