package io.ghostbee.app.wallpaper

import android.content.ContentProvider
import android.content.ContentValues
import android.graphics.Bitmap
import android.graphics.Canvas
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.OpenableColumns
import java.io.File
import java.io.FileNotFoundException
import java.io.FileOutputStream

/**
 * The still GhostBee wallpapers, read-only, for the system's "crop and set wallpaper" screen:
 * content://io.ghostbee.app.wallpaper-images/<id>.jpg.
 *
 * Each still is drawn once on the phone by the live wallpaper's own scene at its `stillMs`, at the
 * phone's screen size (sharper than a bundled image, and nothing extra in the APK, which must stay
 * under the 25 MiB ghostbee.io download limit), then kept as a JPEG in the app's own cache (a
 * whole file: some croppers open a file descriptor).
 *
 * Not exported: only an app the user hands a URI to (FLAG_GRANT_READ_URI_PERMISSION on the
 * intent) can read it, and only the style names. No permission, no shared storage.
 */
class GhostWallpaperImageProvider : ContentProvider() {
  override fun onCreate(): Boolean = true

  override fun getType(uri: Uri): String? = if (idFor(uri) != null) MIME else null

  override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
    if (mode != "r") throw FileNotFoundException("read only")
    val id = idFor(uri) ?: throw FileNotFoundException("unknown image")
    return ParcelFileDescriptor.open(cached(id), ParcelFileDescriptor.MODE_READ_ONLY)
  }

  override fun query(
    uri: Uri,
    projection: Array<out String>?,
    selection: String?,
    selectionArgs: Array<out String>?,
    sortOrder: String?,
  ): Cursor? {
    val id = idFor(uri) ?: return null
    val name = "$id.jpg"
    val cols = projection ?: arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)
    val size = try {
      cached(id).length()
    } catch (e: FileNotFoundException) {
      null
    }
    val row = cols.map {
      when (it) {
        OpenableColumns.DISPLAY_NAME -> "ghostbee-$name"
        OpenableColumns.SIZE -> size
        else -> null
      }
    }
    return MatrixCursor(cols, 1).apply { addRow(row) }
  }

  override fun insert(uri: Uri, values: ContentValues?): Uri? = null

  override fun update(
    uri: Uri,
    values: ContentValues?,
    selection: String?,
    selectionArgs: Array<out String>?,
  ): Int = 0

  override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int = 0

  @Synchronized
  private fun cached(id: String): File {
    val ctx = context ?: throw FileNotFoundException("no context")
    val dir = File(ctx.cacheDir, "ghost-wallpapers")
    val dm = ctx.resources.displayMetrics
    // Portrait, at the screen's size (the cropper scales it to the wallpaper size it needs).
    val w = minOf(dm.widthPixels, dm.heightPixels).coerceIn(360, 2160)
    val h = maxOf(dm.widthPixels, dm.heightPixels).coerceIn(640, 4096)
    // Version and size in the file name: an app update or another screen never gets a stale copy.
    val file = File(dir, "$VERSION-$id-${w}x$h.jpg")
    if (file.isFile && file.length() > 0L) return file
    if (!dir.isDirectory && !dir.mkdirs()) throw FileNotFoundException("no cache")
    val tmp = File(dir, "${file.name}.tmp")
    val scene = sceneFor(ctx, id) ?: throw FileNotFoundException("unknown image")
    var bitmap: Bitmap? = null
    try {
      bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
      scene.resize(w, h)
      scene.draw(Canvas(bitmap), scene.stillMs, 0f)
      FileOutputStream(tmp).use { out ->
        if (!bitmap.compress(Bitmap.CompressFormat.JPEG, QUALITY, out)) throw FileNotFoundException("encode")
      }
    } catch (e: Exception) {
      tmp.delete()
      throw FileNotFoundException("render failed")
    } catch (e: OutOfMemoryError) {
      tmp.delete()
      throw FileNotFoundException("render failed")
    } finally {
      scene.release()
      bitmap?.recycle()
    }
    if (!tmp.renameTo(file)) {
      tmp.delete()
      throw FileNotFoundException("copy failed")
    }
    return file
  }

  companion object {
    const val MIME = "image/jpeg"
    /** Bump when a scene's still frame changes. */
    private const val VERSION = 2
    private const val QUALITY = 90

    /** The style ids with a still (live-wallpapers.json). */
    internal fun known(id: String): Boolean = id in STYLE_IDS

    private fun idFor(uri: Uri): String? {
      val seg = uri.pathSegments
      if (seg.size != 1) return null
      val name = seg[0]
      if (!name.endsWith(".jpg")) return null
      return name.removeSuffix(".jpg").takeIf { known(it) }
    }

    fun uriFor(packageName: String, id: String): Uri =
      Uri.parse("content://$packageName$AUTHORITY_SUFFIX/$id.jpg")

    /** Same as plugins/with-ghost-wallpapers.js (authority `${applicationId}.wallpaper-images`). */
    const val AUTHORITY_SUFFIX = ".wallpaper-images"
  }
}
