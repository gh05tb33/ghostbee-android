package io.ghostbee.app.update

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * GhostBee in-app update (ADR 0135 amendment 2026-11-30): download, verify and install a new
 * GhostBee APK from ghostbee.io. The JS side (src/state/update.tsx) only decides WHEN; every check
 * that makes an APK trustworthy is here, against constants compiled into the app:
 *
 * - download(url, size, sha256, certSha256): only `https://ghostbee.io/download/<name>.apk`
 *   (no query, no redirect). Streams to the app's cache with progress events (`onProgress`) and
 *   can be cancelled. The byte count must equal `size` and the streamed SHA-256 must equal
 *   `sha256` (both from latest.json). Then PackageManager.getPackageArchiveInfo reads the archive:
 *   the package must be io.ghostbee.app, its versionCode must be higher than the installed one
 *   (no downgrade, no reinstall) and its signing certificate's SHA-256 must equal PINNED_CERT.
 *   latest.json's `certSha256` is only an extra consistency check: PINNED_CERT is the trust anchor.
 *   Any failure deletes the file.
 * - install(): a PackageInstaller session (no FileProvider) for the verified file, re-hashed while
 *   it is copied into the session. Status (`onInstallStatus`): pending (the system asks you),
 *   success, failure. The file is deleted after success or failure; cleanup() also runs at start.
 * - canInstall() / openInstallSettings(): the "Install unknown apps" switch for this app
 *   (REQUEST_INSTALL_PACKAGES; you grant it in Settings).
 *
 * The request carries no identifier: no query, no cookie, no cache, and a fixed User-Agent
 * ("GhostBee/<version>", the same as the app's other requests) instead of the platform default,
 * which names the phone model. Nothing here logs, stores or sends anything else.
 */
class GhostUpdateModule : Module() {
  private val executor = Executors.newSingleThreadExecutor()
  private val cancelled = AtomicBoolean(false)
  private val busy = AtomicBoolean(false)
  @Volatile private var connection: HttpURLConnection? = null
  @Volatile private var verified: Verified? = null
  private var receiver: BroadcastReceiver? = null
  private val nonce = ByteArray(16).also { SecureRandom().nextBytes(it) }.joinToString("") { "%02x".format(it) }

  private data class Verified(
    val file: File,
    val sha256: String,
    val versionCode: Long,
    val versionName: String,
  )

  private class UpdateError(val code: String, message: String) : Exception(message)

  override fun definition() = ModuleDefinition {
    Name("GhostUpdate")
    Events("onProgress", "onInstallStatus")

    AsyncFunction("installed") {
      val ctx = context() ?: return@AsyncFunction null
      val info = installedInfo(ctx) ?: return@AsyncFunction null
      return@AsyncFunction mapOf(
        "versionCode" to versionCodeOf(info).toDouble(),
        "versionName" to (info.versionName ?: ""),
      )
    }

    AsyncFunction("pinnedCert") {
      return@AsyncFunction PINNED_CERT
    }

    AsyncFunction("canInstall") {
      val ctx = context() ?: return@AsyncFunction false
      return@AsyncFunction canInstall(ctx)
    }

    AsyncFunction("openInstallSettings") {
      val activity = appContext.currentActivity ?: return@AsyncFunction false
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return@AsyncFunction false
      val intent = Intent(
        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
        Uri.parse("package:" + activity.packageName),
      )
      return@AsyncFunction try {
        activity.startActivity(intent)
        true
      } catch (e: RuntimeException) {
        false
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("download") { url: String, size: Double, sha256: String, certSha256: String?, promise: Promise ->
      val ctx = context() ?: return@AsyncFunction promise.reject("unavailable", "no context", null)
      if (!busy.compareAndSet(false, true)) {
        return@AsyncFunction promise.reject("busy", "an update is already running", null)
      }
      cancelled.set(false)
      executor.execute {
        try {
          val v = downloadAndVerify(ctx, url, size.toLong(), sha256.lowercase(), certSha256)
          verified = v
          promise.resolve(
            mapOf("versionCode" to v.versionCode.toDouble(), "versionName" to v.versionName),
          )
        } catch (e: UpdateError) {
          clean(ctx)
          promise.reject(e.code, e.message, null)
        } catch (e: Throwable) {
          clean(ctx)
          promise.reject(if (cancelled.get()) "cancelled" else "network", e.message ?: "failed", null)
        } finally {
          connection = null
          busy.set(false)
        }
      }
    }

    AsyncFunction("cancel") {
      cancelled.set(true)
      try {
        connection?.disconnect()
      } catch (e: RuntimeException) {
        // already closed
      }
      return@AsyncFunction true
    }

    AsyncFunction("install") { promise: Promise ->
      val ctx = context() ?: return@AsyncFunction promise.reject("unavailable", "no context", null)
      val v = verified ?: return@AsyncFunction promise.reject("not_verified", "nothing verified to install", null)
      if (!canInstall(ctx)) return@AsyncFunction promise.resolve("needs_permission")
      if (!busy.compareAndSet(false, true)) {
        return@AsyncFunction promise.reject("busy", "an update is already running", null)
      }
      executor.execute {
        try {
          commit(ctx, v)
          promise.resolve("committed")
        } catch (e: UpdateError) {
          clean(ctx)
          promise.reject(e.code, e.message, null)
        } catch (e: Throwable) {
          clean(ctx)
          promise.reject("install", e.message ?: "install failed", null)
        } finally {
          busy.set(false)
        }
      }
    }

    AsyncFunction("cleanup") {
      val ctx = context() ?: return@AsyncFunction false
      if (busy.get()) return@AsyncFunction false
      clean(ctx)
      return@AsyncFunction true
    }

    OnDestroy {
      unregister()
      executor.shutdownNow()
    }
  }

  private fun context(): Context? = appContext.reactContext?.applicationContext

  /* ---------------------------------------------------------------- download + verify */

  private fun downloadAndVerify(
    ctx: Context,
    url: String,
    size: Long,
    sha256: String,
    certSha256: String?,
  ): Verified {
    if (!isAllowedUrl(url)) throw UpdateError("url", "not a ghostbee.io download URL")
    if (size <= 0 || size > MAX_BYTES) throw UpdateError("size", "bad size")
    if (!HEX64.matches(sha256)) throw UpdateError("hash", "bad sha256")
    // latest.json's certificate must agree with the pinned one (consistency, not trust).
    if (certSha256 != null && normalizeCert(certSha256) != PINNED_CERT) {
      throw UpdateError("cert", "latest.json names another signing certificate")
    }
    val installed = installedInfo(ctx) ?: throw UpdateError("unavailable", "no package info")
    clean(ctx)
    val dir = File(ctx.cacheDir, DIR).apply { mkdirs() }
    val file = File(dir, "update.apk")

    val conn = URL(url).openConnection() as HttpURLConnection
    connection = conn
    conn.instanceFollowRedirects = false
    conn.useCaches = false
    conn.connectTimeout = 15_000
    conn.readTimeout = 30_000
    conn.setRequestProperty("User-Agent", userAgent(installed))
    conn.setRequestProperty("Accept-Encoding", "identity")
    val digest = MessageDigest.getInstance("SHA-256")
    var received = 0L
    try {
      val status = conn.responseCode
      if (status != 200) throw UpdateError("http", "HTTP $status")
      val length = conn.contentLengthLong
      if (length >= 0 && length != size) throw UpdateError("size", "server size $length != $size")
      conn.inputStream.use { input ->
        FileOutputStream(file).use { out ->
          val buf = ByteArray(64 * 1024)
          var lastEmit = 0L
          var lastAt = 0L
          while (true) {
            if (cancelled.get()) throw UpdateError("cancelled", "cancelled")
            val n = input.read(buf)
            if (n < 0) break
            received += n
            if (received > size) throw UpdateError("size", "more bytes than announced")
            digest.update(buf, 0, n)
            out.write(buf, 0, n)
            val now = System.currentTimeMillis()
            if (received - lastEmit >= 256 * 1024 || now - lastAt >= 200) {
              lastEmit = received
              lastAt = now
              progress(received, size)
            }
          }
          out.fd.sync()
        }
      }
    } catch (e: IOException) {
      if (cancelled.get()) throw UpdateError("cancelled", "cancelled")
      throw UpdateError("network", e.message ?: "network error")
    } finally {
      conn.disconnect()
    }
    if (cancelled.get()) throw UpdateError("cancelled", "cancelled")
    if (received != size) throw UpdateError("size", "got $received of $size bytes")
    progress(received, size)
    val got = hex(digest.digest())
    if (!MessageDigest.isEqual(got.toByteArray(), sha256.toByteArray())) {
      throw UpdateError("hash", "SHA-256 does not match")
    }
    return verifyArchive(ctx, file, sha256, installed)
  }

  private fun verifyArchive(ctx: Context, file: File, sha256: String, installed: PackageInfo): Verified {
    val pm = ctx.packageManager
    val info = archiveInfo(pm, file) ?: throw UpdateError("unreadable", "not a readable, signed APK")
    if (info.packageName != PACKAGE || info.packageName != ctx.packageName) {
      throw UpdateError("package", "APK is ${info.packageName}")
    }
    val code = versionCodeOf(info)
    if (code <= versionCodeOf(installed)) throw UpdateError("downgrade", "APK version $code is not newer")
    val certs = signerCerts(info)
    if (certs.size != 1 || certs[0] != PINNED_CERT) throw UpdateError("cert", "APK is signed by another key")
    return Verified(file, sha256, code, info.versionName ?: "")
  }

  @Suppress("DEPRECATION")
  private fun archiveInfo(pm: PackageManager, file: File): PackageInfo? {
    val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      PackageManager.GET_SIGNING_CERTIFICATES
    } else {
      PackageManager.GET_SIGNATURES
    }
    return try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        pm.getPackageArchiveInfo(file.path, PackageManager.PackageInfoFlags.of(flags.toLong()))
      } else {
        pm.getPackageArchiveInfo(file.path, flags)
      }
    } catch (e: RuntimeException) {
      null
    }
  }

  /** SHA-256 of the certificates that sign the APK now (upper-case hex, no colons). */
  @Suppress("DEPRECATION")
  private fun signerCerts(info: PackageInfo): List<String> {
    val sigs = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      info.signingInfo?.apkContentsSigners
    } else {
      info.signatures
    } ?: return emptyList()
    return sigs.map { hex(MessageDigest.getInstance("SHA-256").digest(it.toByteArray())).uppercase() }
  }

  /* ---------------------------------------------------------------- install */

  private fun commit(ctx: Context, v: Verified) {
    if (!v.file.isFile) throw UpdateError("not_verified", "file is gone")
    val installer = ctx.packageManager.packageInstaller
    val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
    params.setAppPackageName(PACKAGE)
    params.setSize(v.file.length())
    register(ctx)
    val id = installer.createSession(params)
    val session = installer.openSession(id)
    try {
      val digest = MessageDigest.getInstance("SHA-256")
      session.openWrite("ghostbee.apk", 0, v.file.length()).use { out ->
        FileInputStream(v.file).use { input ->
          val buf = ByteArray(64 * 1024)
          while (true) {
            val n = input.read(buf)
            if (n < 0) break
            digest.update(buf, 0, n)
            out.write(buf, 0, n)
          }
        }
        session.fsync(out)
      }
      // The file in our cache must still be the one that was verified.
      if (hex(digest.digest()) != v.sha256) throw UpdateError("hash", "file changed after verification")
      val intent = Intent(ACTION).setPackage(ctx.packageName).putExtra(EXTRA_NONCE, nonce)
      var flags = PendingIntent.FLAG_UPDATE_CURRENT
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) flags = flags or PendingIntent.FLAG_MUTABLE
      val pending = PendingIntent.getBroadcast(ctx, id, intent, flags)
      session.commit(pending.intentSender)
      session.close()
    } catch (e: Throwable) {
      try {
        session.abandon()
      } catch (x: RuntimeException) {
        // already gone
      }
      throw e
    }
  }

  private fun register(ctx: Context) {
    if (receiver != null) return
    val r = object : BroadcastReceiver() {
      override fun onReceive(context: Context, intent: Intent) {
        if (intent.getStringExtra(EXTRA_NONCE) != nonce) return
        onStatus(context, intent)
      }
    }
    val filter = IntentFilter(ACTION)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      ctx.registerReceiver(r, filter, Context.RECEIVER_NOT_EXPORTED)
    } else {
      // Same protection as AndroidX ContextCompat: only senders with our signature permission.
      ctx.registerReceiver(r, filter, "${ctx.packageName}.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION", null)
    }
    receiver = r
  }

  private fun unregister() {
    val r = receiver ?: return
    receiver = null
    try {
      context()?.unregisterReceiver(r)
    } catch (e: RuntimeException) {
      // not registered
    }
  }

  @Suppress("DEPRECATION")
  private fun onStatus(ctx: Context, intent: Intent) {
    val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
    val message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: ""
    when (status) {
      PackageInstaller.STATUS_PENDING_USER_ACTION -> {
        val confirm = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
          intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
        } else {
          intent.getParcelableExtra(Intent.EXTRA_INTENT)
        }
        val started = confirm != null && try {
          val activity = appContext.currentActivity
          if (activity != null) {
            activity.startActivity(confirm)
          } else {
            ctx.startActivity(confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
          }
          true
        } catch (e: RuntimeException) {
          false
        }
        if (started) {
          emitStatus("pending", "pending_user_action", message)
        } else {
          emitStatus("failure", "no_installer", message)
          clean(ctx)
        }
      }
      PackageInstaller.STATUS_SUCCESS -> {
        emitStatus("success", "success", message)
        clean(ctx)
      }
      else -> {
        val code = when (status) {
          PackageInstaller.STATUS_FAILURE_ABORTED -> "aborted"
          PackageInstaller.STATUS_FAILURE_BLOCKED -> "blocked"
          PackageInstaller.STATUS_FAILURE_CONFLICT -> "conflict"
          PackageInstaller.STATUS_FAILURE_INCOMPATIBLE -> "incompatible"
          PackageInstaller.STATUS_FAILURE_INVALID -> "invalid"
          PackageInstaller.STATUS_FAILURE_STORAGE -> "storage"
          else -> "failure"
        }
        emitStatus("failure", code, message)
        clean(ctx)
      }
    }
  }

  private fun emitStatus(status: String, code: String, message: String) {
    sendEvent("onInstallStatus", mapOf("status" to status, "code" to code, "message" to message))
  }

  private fun progress(received: Long, total: Long) {
    sendEvent("onProgress", mapOf("received" to received.toDouble(), "total" to total.toDouble()))
  }

  /* ---------------------------------------------------------------- helpers */

  private fun canInstall(ctx: Context): Boolean =
    Build.VERSION.SDK_INT < Build.VERSION_CODES.O || ctx.packageManager.canRequestPackageInstalls()

  private fun clean(ctx: Context) {
    verified = null
    File(ctx.cacheDir, DIR).deleteRecursively()
  }

  private fun installedInfo(ctx: Context): PackageInfo? = try {
    ctx.packageManager.getPackageInfo(ctx.packageName, 0)
  } catch (e: PackageManager.NameNotFoundException) {
    null
  }

  @Suppress("DEPRECATION")
  private fun versionCodeOf(info: PackageInfo): Long =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.longVersionCode else info.versionCode.toLong()

  private fun userAgent(info: PackageInfo): String = "GhostBee/${info.versionName ?: ""}"

  private fun hex(bytes: ByteArray): String = bytes.joinToString("") { "%02x".format(it) }

  companion object {
    const val PACKAGE = "io.ghostbee.app"

    /**
     * SHA-256 of the GhostBee release signing certificate: the only key an update may be signed
     * with. Same value as src/lib/config.ts SIGNING_CERT_SHA256, apps/ghost/src/worker/assetlinks.ts
     * and the API var GHOST_ANDROID_CERT_SHA256 (test/update-native.test.ts compares them).
     */
    const val PINNED_CERT = "A332BFBD27510C7C164EDF3FC16396FCF15678B5328CD1BF90391305EC14CC53"

    const val ALLOWED_PREFIX = "https://ghostbee.io/download/"
    const val MAX_BYTES = 64L * 1024 * 1024
    private const val DIR = "ghost-update"
    private const val ACTION = "io.ghostbee.app.update.INSTALL_STATUS"
    private const val EXTRA_NONCE = "io.ghostbee.app.update.NONCE"
    private val HEX64 = Regex("^[0-9a-f]{64}$")
    private val NAME = Regex("^[A-Za-z0-9][A-Za-z0-9._-]{0,99}\\.apk$")

    /** Test builds only (android/build.gradle); "" in a release build. */
    private val TEST_ORIGIN: String = BuildConfig.GHOST_UPDATE_TEST.substringAfter('=', "")

    fun normalizeCert(v: String): String = v.replace(":", "").trim().uppercase()

    /** `https://ghostbee.io/download/<name>.apk`, nothing else (no query, fragment, user, port). */
    fun isAllowedUrl(url: String): Boolean {
      val prefixes = if (TEST_ORIGIN.isNotEmpty()) listOf(ALLOWED_PREFIX, "$TEST_ORIGIN/download/") else listOf(ALLOWED_PREFIX)
      val prefix = prefixes.firstOrNull { url.startsWith(it) } ?: return false
      val name = url.substring(prefix.length)
      if (!NAME.matches(name) || name.contains("..")) return false
      return try {
        val u = URL(url)
        u.query == null && u.ref == null && u.userInfo == null &&
          "${u.protocol}://${u.authority}/download/$name" == url
      } catch (e: IOException) {
        false
      }
    }
  }
}
