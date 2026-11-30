package io.ghostbee.app.secure

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.PersistableBundle
import android.os.UserManager
import android.provider.Settings
import android.telephony.euicc.EuiccManager
import android.view.WindowManager
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.security.MessageDigest

/**
 * GhostBee: the few native things the app needs, without a third-party dependency.
 *
 * - setSecure: FLAG_SECURE on the activity window while the recovery phrase or an activation code
 *   is on screen (no screenshots, no screen recording, blank thumbnail in Recents).
 * - copy: plain-text clip; `sensitive` marks it with EXTRA_IS_SENSITIVE (no preview in the
 *   Android 13+ clipboard overlay; keyboards that honour the flag keep it out of their history)
 *   and remembers only a SHA-256 of it, so clearIfOurs can later clear it without keeping the text.
 * - clearIfOurs: clears the clipboard if it still holds the sensitive value copied last. Android 10+
 *   lets an app read the clipboard only while it has focus, so it answers "unknown" otherwise and
 *   the app retries when it comes back to the foreground.
 * - openSettings: starts the first of the given Settings actions that exists on this phone
 *   (startActivity directly: Linking.sendIntent needs package visibility of the Settings app).
 * - openAppSettings: this app's own App info screen (Permissions › Network on GrapheneOS).
 * - esimStatus: EuiccManager.isEnabled() (false when GrapheneOS "eSIM support" is off, or the
 *   phone has no eSIM) and UserManager.isSystemUser() (eSIMs can only be added in the Owner user).
 *   Neither needs a permission; nothing about the eSIM or the SIM is read.
 *
 * Nothing here logs, stores or sends anything.
 */
class GhostSecureModule : Module() {
  private var sensitiveHash: String? = null

  override fun definition() = ModuleDefinition {
    Name("GhostSecure")

    AsyncFunction("setSecure") { on: Boolean ->
      val window = appContext.currentActivity?.window ?: return@AsyncFunction false
      if (on) {
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
      } else {
        window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
      }
      return@AsyncFunction true
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("copy") { text: String, sensitive: Boolean ->
      val cm = clipboard() ?: return@AsyncFunction false
      val clip = ClipData.newPlainText("", text)
      if (sensitive) {
        val extras = PersistableBundle()
        // ClipDescription.EXTRA_IS_SENSITIVE (API 33); keyboards read the same key on older versions.
        extras.putBoolean("android.content.extra.IS_SENSITIVE", true)
        clip.description.extras = extras
        sensitiveHash = sha256(text)
      } else {
        sensitiveHash = null
      }
      cm.setPrimaryClip(clip)
      return@AsyncFunction true
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("clearIfOurs") {
      return@AsyncFunction clearIfOurs()
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("openSettings") { actions: List<String> ->
      val activity = appContext.currentActivity ?: return@AsyncFunction ""
      return@AsyncFunction firstStartable(activity, actions)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("openAppSettings") {
      val activity = appContext.currentActivity ?: return@AsyncFunction false
      val intent = Intent(
        Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
        Uri.parse("package:" + activity.packageName),
      )
      return@AsyncFunction try {
        activity.startActivity(intent)
        true
      } catch (e: ActivityNotFoundException) {
        false
      } catch (e: SecurityException) {
        false
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("esimStatus") {
      val context = appContext.reactContext ?: return@AsyncFunction mapOf<String, Any?>(
        "euiccEnabled" to null,
        "systemUser" to null,
      )
      val euicc = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        try {
          (context.getSystemService(Context.EUICC_SERVICE) as? EuiccManager)?.isEnabled
        } catch (e: RuntimeException) {
          null
        }
      } else {
        null
      }
      val system = (context.getSystemService(Context.USER_SERVICE) as? UserManager)?.isSystemUser
      return@AsyncFunction mapOf<String, Any?>("euiccEnabled" to euicc, "systemUser" to system)
    }
  }

  private fun clipboard(): ClipboardManager? {
    val context = appContext.reactContext ?: return null
    return context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
  }

  /** "none" (nothing pending), "cleared", "changed" (the user copied something else), "unknown". */
  private fun clearIfOurs(): String {
    val hash = sensitiveHash ?: return "none"
    val focused = appContext.currentActivity?.hasWindowFocus() == true
    if (!focused) return "unknown"
    val cm = clipboard() ?: return "unknown"
    val clip = try {
      cm.primaryClip
    } catch (e: SecurityException) {
      return "unknown"
    }
    val text = clip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.text?.toString()
    if (text == null || sha256(text) != hash) {
      sensitiveHash = null
      return "changed"
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      cm.clearPrimaryClip()
    } else {
      cm.setPrimaryClip(ClipData.newPlainText("", ""))
    }
    sensitiveHash = null
    return "cleared"
  }

  /** The action that was started, or "" when none exists. */
  private fun firstStartable(activity: Activity, actions: List<String>): String {
    for (action in actions) {
      try {
        activity.startActivity(Intent(action))
        return action
      } catch (e: ActivityNotFoundException) {
        // try the next one
      } catch (e: SecurityException) {
        // try the next one
      }
    }
    return ""
  }

  private fun sha256(text: String): String {
    val digest = MessageDigest.getInstance("SHA-256").digest(text.toByteArray(Charsets.UTF_8))
    return digest.joinToString("") { "%02x".format(it) }
  }
}
