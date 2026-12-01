package os.agentic.commandcenter

import android.app.Activity
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.provider.Settings
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

/** Where the listener's settings and the check-in times live (this app's private prefs). */
private const val PREFS = "gym_notify"

@InvokeArg
class GymNotifyArgs {
    var on: Boolean = false
    var pkg: String = ""
    var pattern: String = ""
}

/**
 * Fix pass 12-01 (item 5c), the gym check-in backup. Android's notification access (granted by Nic
 * in Settings → Notification access) lets [GymCheckInListener] see notifications as they post. It
 * looks ONLY at the one package set in the app (LA Fitness by default), matches the title / text
 * against the set pattern, and keeps nothing but the time of a match. The webview takes the times
 * (`pending`) and sends "gym visit, notification" to the gateway, once a day. Rust: commands/gym_notify.rs.
 */
@TauriPlugin
class GymNotifyPlugin(private val activity: Activity) : Plugin(activity) {
    @Command
    fun status(invoke: Invoke) {
        val r = JSObject()
        r.put("granted", granted(activity))
        invoke.resolve(r)
    }

    @Command
    fun configure(invoke: Invoke) {
        val a = invoke.parseArgs(GymNotifyArgs::class.java)
        activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putBoolean("on", a.on)
            .putString("pkg", a.pkg.trim().take(120))
            .putString("pattern", a.pattern.take(120))
            .apply()
        invoke.resolve()
    }

    /** Opens Android's Notification access screen (only Nic can grant it there). */
    @Command
    fun openSettings(invoke: Invoke) {
        val i = Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        activity.startActivity(i)
        invoke.resolve()
    }

    /** Check-in times (ms epoch) since the last call; each is returned once. */
    @Command
    fun pending(invoke: Invoke) {
        val prefs = activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val times = (prefs.getString("checkins", "") ?: "").split(',').mapNotNull { it.trim().toLongOrNull() }
        prefs.edit().putString("checkins", "").apply()
        val arr = JSArray()
        times.forEach { arr.put(it) }
        val r = JSObject()
        r.put("times", arr)
        invoke.resolve(r)
    }

    companion object {
        fun granted(ctx: Context): Boolean {
            val flat = Settings.Secure.getString(ctx.contentResolver, "enabled_notification_listeners") ?: return false
            val me = ComponentName(ctx, GymCheckInListener::class.java).flattenToString()
            return flat.split(':').any { it == me }
        }
    }
}

/** Sees each posted notification; keeps the time of a gym check-in, nothing else. */
class GymCheckInListener : NotificationListenerService() {
    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        val n = sbn ?: return
        val prefs = applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        if (!prefs.getBoolean("on", false)) return
        val pkg = prefs.getString("pkg", "") ?: ""
        if (pkg.isEmpty() || n.packageName != pkg) return
        val extras = n.notification?.extras
        val body = "${extras?.getCharSequence("android.title") ?: ""} ${extras?.getCharSequence("android.text") ?: ""}"
        val pattern = prefs.getString("pattern", "") ?: ""
        val hit = if (pattern.isBlank()) true else try {
            Regex(pattern, RegexOption.IGNORE_CASE).containsMatchIn(body)
        } catch (e: Exception) {
            body.contains(pattern, ignoreCase = true)
        }
        if (!hit) return
        val kept = (prefs.getString("checkins", "") ?: "").split(',').filter { it.isNotBlank() }.takeLast(29)
        prefs.edit().putString("checkins", (kept + n.postTime.toString()).joinToString(",")).apply()
    }
}
