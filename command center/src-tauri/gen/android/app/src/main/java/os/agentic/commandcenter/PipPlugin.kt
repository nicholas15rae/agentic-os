package os.agentic.commandcenter

import android.app.Activity
import android.app.PictureInPictureParams
import android.os.Build
import android.util.Rational
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

/** Shared with MainActivity (Android 8-11 enters picture-in-picture from onUserLeaveHint). */
object PipState {
    @Volatile var wanted = false
}

@InvokeArg
class PipArgs {
    var enabled: Boolean = false
}

/**
 * Floating map: with a route showing and Settings' "Floating map" on, leaving the app (Home,
 * app switch) shrinks it into Android's picture-in-picture window, where the page shows only the
 * map. Android lets you move, resize, tap to reopen or swipe it away. Rust: commands/pip.rs.
 */
@TauriPlugin
class PipPlugin(private val activity: Activity) : Plugin(activity) {
    fun params(enabled: Boolean): PictureInPictureParams {
        val b = PictureInPictureParams.Builder().setAspectRatio(Rational(3, 4))
        if (Build.VERSION.SDK_INT >= 31) b.setAutoEnterEnabled(enabled).setSeamlessResizeEnabled(true)
        return b.build()
    }

    @Command
    fun set(invoke: Invoke) {
        val enabled = invoke.parseArgs(PipArgs::class.java).enabled
        PipState.wanted = enabled
        activity.runOnUiThread {
            try {
                activity.setPictureInPictureParams(params(enabled))
            } catch (_: Exception) { /* PiP not supported on this device */ }
        }
        invoke.resolve()
    }

    @Command
    fun state(invoke: Invoke) {
        invoke.resolve(JSObject().apply { put("inPip", activity.isInPictureInPictureMode) })
    }
}
