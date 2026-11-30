package io.ghostbee.app.wallpaper

import android.app.Activity
import android.app.WallpaperManager
import android.content.ActivityNotFoundException
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * GhostBee wallpapers from the app (Settings › Live wallpapers). Every call only starts a system
 * screen; the app sets nothing itself, so it needs no SET_WALLPAPER permission.
 *
 * - setLive(className): the system preview of one of our four live wallpapers
 *   (ACTION_CHANGE_LIVE_WALLPAPER + EXTRA_LIVE_WALLPAPER_COMPONENT), else the live wallpaper list
 *   (ACTION_LIVE_WALLPAPER_CHOOSER). "direct" | "chooser" | "blocked" | "none".
 * - currentLive(): the class name of our live wallpaper that is set now, or null.
 * - setStill(id): the system "crop and set wallpaper" screen for the still image of a style
 *   (GhostWallpaperImageProvider, read grant on the intent), else an "Use as" chooser
 *   (ACTION_ATTACH_DATA). "crop" | "chooser" | "blocked" | "none".
 *
 * Nothing here logs, stores or sends anything.
 */
class GhostWallpaperModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("GhostWallpaper")

    AsyncFunction("setLive") { className: String ->
      val activity = appContext.currentActivity ?: return@AsyncFunction "none"
      if (className !in LIVE_WALLPAPER_CLASSES) return@AsyncFunction "none"
      if (!allowed(activity)) return@AsyncFunction "blocked"
      val direct = Intent(WallpaperManager.ACTION_CHANGE_LIVE_WALLPAPER).putExtra(
        WallpaperManager.EXTRA_LIVE_WALLPAPER_COMPONENT,
        ComponentName(activity.packageName, className),
      )
      if (start(activity, direct)) return@AsyncFunction "direct"
      if (start(activity, Intent(WallpaperManager.ACTION_LIVE_WALLPAPER_CHOOSER))) {
        return@AsyncFunction "chooser"
      }
      return@AsyncFunction "none"
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("currentLive") {
      val context = appContext.reactContext ?: return@AsyncFunction null
      val info = try {
        WallpaperManager.getInstance(context).wallpaperInfo
      } catch (e: RuntimeException) {
        null
      }
      val component = info?.component ?: return@AsyncFunction null
      if (component.packageName != context.packageName) return@AsyncFunction null
      return@AsyncFunction component.className.takeIf { it in LIVE_WALLPAPER_CLASSES }
    }

    AsyncFunction("setStill") { id: String ->
      val activity = appContext.currentActivity ?: return@AsyncFunction "none"
      if (!GhostWallpaperImageProvider.known(id)) return@AsyncFunction "none"
      if (!allowed(activity)) return@AsyncFunction "blocked"
      val uri = GhostWallpaperImageProvider.uriFor(activity.packageName, id)
      // 1. The launcher's or the system's cropper, as WallpaperManager picks it.
      val crop = try {
        WallpaperManager.getInstance(activity).getCropAndSetWallpaperIntent(uri)
      } catch (e: IllegalArgumentException) {
        null
      } catch (e: SecurityException) {
        null
      }
      if (crop != null && start(activity, crop.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))) {
        return@AsyncFunction "crop"
      }
      // 2. Any cropper (WallpaperManager can't see the launcher's without package visibility).
      val anyCrop = Intent(WallpaperManager.ACTION_CROP_AND_SET_WALLPAPER)
        .setDataAndType(uri, GhostWallpaperImageProvider.MIME)
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      if (start(activity, anyCrop)) return@AsyncFunction "crop"
      // 3. "Use as…" (wallpaper, gallery apps).
      val attach = Intent(Intent.ACTION_ATTACH_DATA)
        .setDataAndType(uri, GhostWallpaperImageProvider.MIME)
        .putExtra("mimeType", GhostWallpaperImageProvider.MIME)
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      if (start(activity, Intent.createChooser(attach, null))) return@AsyncFunction "chooser"
      return@AsyncFunction "none"
    }.runOnQueue(Queues.MAIN)
  }

  /** False when this phone or user may not change the wallpaper (device policy). */
  private fun allowed(context: Context): Boolean {
    val wm = try {
      WallpaperManager.getInstance(context)
    } catch (e: RuntimeException) {
      return false
    } ?: return false
    if (!wm.isWallpaperSupported) return false
    return Build.VERSION.SDK_INT < Build.VERSION_CODES.N || wm.isSetWallpaperAllowed
  }

  private fun start(activity: Activity, intent: Intent): Boolean =
    try {
      activity.startActivity(intent)
      true
    } catch (e: ActivityNotFoundException) {
      false
    } catch (e: SecurityException) {
      false
    }
}
