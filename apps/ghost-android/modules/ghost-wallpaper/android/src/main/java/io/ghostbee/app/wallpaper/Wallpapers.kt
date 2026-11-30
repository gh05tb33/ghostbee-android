package io.ghostbee.app.wallpaper

import android.content.Context

/*
 * The services, one per style (live-wallpapers.json is the list; the manifest entries come
 * from plugins/with-ghost-wallpapers.js). Their class names are public: the system stores the
 * chosen component, and ghostbee.io's App Kit starts them by name. Never rename them.
 */

/** (1) Code rain, 20 fps. */
class CodeRainWallpaper : GhostWallpaperService() {
  override val frameMs = 50L

  override fun createScene(context: Context): WallpaperScene = CodeRainScene(context)
}

/** (2) Radar, 20 fps. */
class RadarWallpaper : GhostWallpaperService() {
  override val frameMs = 50L

  override fun createScene(context: Context): WallpaperScene = RadarScene(context)
}

/** (3) Eye (red), 12 fps. */
class EyeWallpaper : GhostWallpaperService() {
  override val frameMs = 84L

  override fun createScene(context: Context): WallpaperScene = EyeScene(context, online = false)
}

/** (4) Online (green eye), 12 fps. */
class OnlineWallpaper : GhostWallpaperService() {
  override val frameMs = 84L

  override fun createScene(context: Context): WallpaperScene = EyeScene(context, online = true)
}

/* 0.3.0 (versionCode 3): six more, at most 24 fps. */

/** (5) Glitch: RGB channel tears and datamosh bands, 20 fps. */
class GlitchWallpaper : GhostWallpaperService() {
  override val frameMs = 50L

  override fun createScene(context: Context): WallpaperScene = GlitchScene(context)
}

/** (6) CRT: scanline tear and VHS noise blocks, 20 fps. */
class CrtWallpaper : GhostWallpaperService() {
  override val frameMs = 50L

  override fun createScene(context: Context): WallpaperScene = CrtScene(context)
}

/** (7) Terminal: a quiet shell with a cursor, 12 fps. */
class TerminalWallpaper : GhostWallpaperService() {
  override val frameMs = 84L

  override fun createScene(context: Context): WallpaperScene = TerminalScene(context)
}

/** (8) Wire: wireframe terrain, 20 fps. */
class WireWallpaper : GhostWallpaperService() {
  override val frameMs = 50L

  override fun createScene(context: Context): WallpaperScene = WireScene(context)
}

/** (9) Honeycomb: a hex pulse, 15 fps. */
class HoneycombWallpaper : GhostWallpaperService() {
  override val frameMs = 67L

  override fun createScene(context: Context): WallpaperScene = HiveScene(context)
}

/** (10) Starfield with a HUD sweep, 24 fps. */
class StarfieldWallpaper : GhostWallpaperService() {
  override val frameMs = 42L

  override fun createScene(context: Context): WallpaperScene = StarfieldScene(context)
}

/** Style id (live-wallpapers.json) → its scene, for the still images (GhostWallpaperImageProvider). */
internal val STYLE_IDS: Set<String> =
  setOf("rain", "radar", "eye", "online", "glitch", "crt", "terminal", "wire", "hive", "stars")

internal fun sceneFor(context: Context, id: String): WallpaperScene? = when (id) {
  "rain" -> CodeRainScene(context)
  "radar" -> RadarScene(context)
  "eye" -> EyeScene(context, online = false)
  "online" -> EyeScene(context, online = true)
  "glitch" -> GlitchScene(context)
  "crt" -> CrtScene(context)
  "terminal" -> TerminalScene(context)
  "wire" -> WireScene(context)
  "hive" -> HiveScene(context)
  "stars" -> StarfieldScene(context)
  else -> null
}

/** Class names the app may ask the system to show (GhostWallpaperModule). */
internal val LIVE_WALLPAPER_CLASSES: Set<String> = setOf(
  CodeRainWallpaper::class.java.name,
  RadarWallpaper::class.java.name,
  EyeWallpaper::class.java.name,
  OnlineWallpaper::class.java.name,
  GlitchWallpaper::class.java.name,
  CrtWallpaper::class.java.name,
  TerminalWallpaper::class.java.name,
  WireWallpaper::class.java.name,
  HoneycombWallpaper::class.java.name,
  StarfieldWallpaper::class.java.name,
)
