package io.ghostbee.app.wallpaper

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint

/**
 * (7) Terminal: a quiet shell in the middle of the screen. One line every 1.4 s, typed at about
 * 30 characters a second; older lines scroll up and dim. Commands in off-white after a red `$`,
 * output in grey, a yellow `[!]` now and then; a red block cursor blinks. The script loops; the
 * numbers in it change each round. Every line is a pure function of its number (no state), the
 * same in scripts/wallpapers.mjs. 12 fps.
 */
internal class TerminalScene(context: Context) : WallpaperScene {
  override val stillMs = 4_300L

  private val dp = context.resources.displayMetrics.density
  private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    typeface = monoTypeface(context)
    textSize = 13f * dp
  }
  private val fill = Paint()
  private val calm = CalmBands()
  private val adv = paint.measureText("0")
  private val lineH = paint.textSize * 1.45f
  private var left = 0f
  private var bottom = 0f
  private var rows = 0

  override fun resize(width: Int, height: Int) {
    left = 22f * dp
    val top = height * 0.24f
    bottom = height * 0.86f
    rows = ((bottom - top) / lineH).toInt()
    calm.resize(width, height)
  }

  override fun draw(canvas: Canvas, timeMs: Long, shift: Float) {
    canvas.drawColor(Ghost.BG)
    // Start with a full screen of history, not an empty shell.
    val t = timeMs + PRELOAD_MS
    val n = (t / LINE_MS).toInt()
    val inLine = (t % LINE_MS).toInt()
    for (r in 0 until rows) {
      val idx = n - r
      if (idx < 0) break
      val line = lineOf(idx)
      val typed = if (r == 0) min(line.length, inLine / CHAR_MS) else line.length
      val y = bottom - r * lineH
      val age = r.toFloat() / rows
      val fade = (255f * (1f - 0.75f * age)).toInt()
      val prompt = line.startsWith("$ ")
      var x = left + shift
      for (c in 0 until typed) {
        val ch = line[c]
        val color = when {
          prompt && c == 0 -> Ghost.RED
          line.startsWith("  [!]") && c in 2..4 -> Ghost.YELLOW
          prompt -> Ghost.FG
          else -> Ghost.DIM
        }
        paint.color = Ghost.alpha(color, fade)
        canvas.drawText(line, c, c + 1, x, y, paint)
        x += adv
      }
      if (r == 0 && (t / BLINK_MS) % 2 == 0L) {
        fill.color = Ghost.RED
        canvas.drawRect(x + 1f, y - paint.textSize * 0.82f, x + adv, y + paint.textSize * 0.18f, fill)
      }
    }
    calm.draw(canvas)
  }

  private fun min(a: Int, b: Int) = if (a < b) a else b

  companion object {
    const val LINE_MS = 1_400L
    const val PRELOAD_MS = 56_000L
    const val CHAR_MS = 33
    const val BLINK_MS = 530L
    private const val HEX = "0123456789abcdef"

    private val TEMPLATES = arrayOf(
      "$ ghostbee status",
      "  esim      ready",
      "  network   roaming",
      "  handle    ghost_#4",
      "$ verify --sig ghostbee.apk",
      "  sha256    #16",
      "  signer    A3:32:BF:BD  ok",
      "$ tail -f /dev/hive",
      "  [hive] cell %3 pulse",
      "  [ok] no email, no name",
      "  [ok] tls 1.3, system CAs",
      "$ uptime",
      "  %2 days, quiet",
      "$ ls ~/.ghost",
      "  phrase    (never stored)",
      "  [!] battery saver: still",
      "$ ping ghostbee.io",
      "  64 bytes  time=%2 ms",
      "$ whoami",
      "  ghost",
    )

    /** Line number → text (templates with deterministic hex / digits). */
    fun lineOf(n: Int): String {
      val t = TEMPLATES[n % TEMPLATES.size]
      val sb = StringBuilder()
      var i = 0
      var k = 0
      while (i < t.length) {
        val ch = t[i]
        if ((ch == '#' || ch == '%') && i + 1 < t.length && t[i + 1].isDigit()) {
          var j = i + 1
          while (j < t.length && t[j].isDigit()) j++
          val count = t.substring(i + 1, j).toInt()
          for (c in 0 until count) {
            val v = hash(n, k * 16 + c, 71)
            sb.append(if (ch == '#') HEX[v % 16] else ('0' + v % 10))
          }
          k++
          i = j
        } else {
          sb.append(ch)
          i++
        }
      }
      return sb.toString()
    }
  }
}
