package io.ghostbee.app.wallpaper

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Canvas
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import android.service.wallpaper.WallpaperService
import android.view.SurfaceHolder

/**
 * One animated GhostBee wallpaper. Each style is its own service (Wallpapers.kt), so the system
 * picker lists one entry per style with its own thumbnail (res/xml/ghost_wallpaper_<id>.xml, written
 * by plugins/with-ghost-wallpapers.js).
 *
 * Battery rules:
 * - one frame every [frameMs] (50 ms = 20 fps, 84 ms ≈ 12 fps) on the main looper, no thread;
 * - nothing is scheduled while the wallpaper is not visible (onVisibilityChanged / surface gone);
 * - "Remove animations" (Settings.Global.ANIMATOR_DURATION_SCALE == 0) or Battery Saver
 *   (PowerManager.isPowerSaveMode, followed live): one still frame, no loop;
 * - at most 30 fps for any style (test/wallpapers.test.ts);
 * - the animation clock only runs while visible, so nothing jumps when the screen comes back.
 *
 * No network, no storage, no permission: the scenes draw from constants and the bundled mark.
 */
abstract class GhostWallpaperService : WallpaperService() {
  /** Milliseconds between frames. */
  abstract val frameMs: Long

  abstract fun createScene(context: Context): WallpaperScene

  override fun onCreateEngine(): Engine = GhostEngine()

  private companion object {
    const val CLOCK_WRAP_MS = 3_600_000L
  }

  private inner class GhostEngine : Engine() {
    private val handler = Handler(Looper.getMainLooper())
    private val tick = Runnable { drawFrame() }
    private var scene: WallpaperScene? = null
    private var visible = false
    private var still = false
    private var hardware = true
    private var width = 0
    private var height = 0
    private var xOffset = 0.5f
    private var clockMs = 0L
    private var lastUptime = 0L
    private var powerReceiver: BroadcastReceiver? = null

    override fun onCreate(surfaceHolder: SurfaceHolder) {
      super.onCreate(surfaceHolder)
      setTouchEventsEnabled(false)
      scene = createScene(this@GhostWallpaperService)
      still = calmMode()
      // Battery Saver switched on or off while the wallpaper is on screen.
      val r = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
          val was = still
          still = calmMode()
          if (visible && was != still) {
            lastUptime = SystemClock.uptimeMillis()
            drawFrame()
          }
        }
      }
      val filter = IntentFilter(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED)
      try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
          registerReceiver(r, filter, Context.RECEIVER_NOT_EXPORTED)
        } else {
          registerReceiver(r, filter)
        }
        powerReceiver = r
      } catch (e: RuntimeException) {
        // no live updates; calmMode() is still checked on every visibility change
      }
    }

    override fun onSurfaceChanged(holder: SurfaceHolder, format: Int, w: Int, h: Int) {
      super.onSurfaceChanged(holder, format, w, h)
      width = w
      height = h
      scene?.resize(w, h)
      still = calmMode()
      drawFrame()
    }

    override fun onVisibilityChanged(isVisible: Boolean) {
      visible = isVisible
      if (isVisible) {
        still = calmMode()
        lastUptime = SystemClock.uptimeMillis()
        drawFrame()
      } else {
        handler.removeCallbacks(tick)
      }
    }

    override fun onOffsetsChanged(
      xOffset: Float,
      yOffset: Float,
      xOffsetStep: Float,
      yOffsetStep: Float,
      xPixelOffset: Int,
      yPixelOffset: Int,
    ) {
      // A launcher without pages reports a step of 0 (or none): keep the scene centred.
      this.xOffset = if (xOffsetStep > 0f && xOffsetStep < 1f) xOffset.coerceIn(0f, 1f) else 0.5f
      // Animated scenes pick it up on the next frame; a still one is redrawn now.
      if (visible && still) drawFrame()
    }

    override fun onSurfaceDestroyed(holder: SurfaceHolder) {
      visible = false
      handler.removeCallbacks(tick)
      super.onSurfaceDestroyed(holder)
    }

    override fun onDestroy() {
      handler.removeCallbacks(tick)
      powerReceiver?.let {
        try {
          unregisterReceiver(it)
        } catch (e: RuntimeException) {
          // already gone
        }
      }
      powerReceiver = null
      scene?.release()
      scene = null
      super.onDestroy()
    }

    private fun drawFrame() {
      handler.removeCallbacks(tick)
      val s = scene ?: return
      if (width <= 0 || height <= 0) return
      val now = SystemClock.uptimeMillis()
      if (visible && !still) {
        clockMs += (now - lastUptime).coerceIn(0L, 250L)
        // Float precision in the scenes: wrap after an hour on screen (the radar sweep, the blips
        // and the eye pulse divide it evenly; the rain and the particles skip once).
        if (clockMs >= CLOCK_WRAP_MS) clockMs -= CLOCK_WRAP_MS
      }
      lastUptime = now
      val holder = surfaceHolder
      val canvas = lock(holder) ?: return
      try {
        s.draw(canvas, if (still) s.stillMs else clockMs, parallax())
      } finally {
        try {
          holder.unlockCanvasAndPost(canvas)
        } catch (e: IllegalStateException) {
          // the surface went away while drawing
        } catch (e: IllegalArgumentException) {
          // same
        }
      }
      if (visible && !still) handler.postDelayed(tick, frameMs)
    }

    /** Hardware canvas from Android 8 (GPU, cheaper than CPU raster), software canvas otherwise. */
    private fun lock(holder: SurfaceHolder): Canvas? {
      if (hardware && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        try {
          return holder.lockHardwareCanvas()
        } catch (e: IllegalStateException) {
          hardware = false
        } catch (e: IllegalArgumentException) {
          return null
        }
      }
      return try {
        holder.lockCanvas()
      } catch (e: IllegalStateException) {
        null
      } catch (e: IllegalArgumentException) {
        null
      }
    }

    /** Horizontal parallax in px: the home-screen page offset, at most 14 dp either way. */
    private fun parallax(): Float {
      val max = 14f * resources.displayMetrics.density
      return (0.5f - xOffset) * 2f * max
    }

    /** A still frame: animations removed, or Battery Saver on. */
    private fun calmMode(): Boolean = reduceMotion() || powerSave()

    private fun powerSave(): Boolean =
      try {
        (getSystemService(Context.POWER_SERVICE) as? PowerManager)?.isPowerSaveMode == true
      } catch (e: RuntimeException) {
        false
      }

    private fun reduceMotion(): Boolean =
      try {
        Settings.Global.getFloat(
          this@GhostWallpaperService.contentResolver,
          Settings.Global.ANIMATOR_DURATION_SCALE,
          1f,
        ) == 0f
      } catch (e: RuntimeException) {
        false
      }
  }
}

/** A full-frame scene: the surface is not kept between frames, so draw() paints everything. */
interface WallpaperScene {
  /** The time drawn when animations are off (a calm, representative frame). */
  val stillMs: Long

  fun resize(width: Int, height: Int)

  /** `timeMs`: animation clock; `shift`: horizontal parallax in px (positive = right). */
  fun draw(canvas: Canvas, timeMs: Long, shift: Float)

  fun release() {}
}
