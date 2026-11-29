package os.agentic.commandcenter

import android.app.Activity
import android.os.Build
import android.view.HapticFeedbackConstants
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin

@InvokeArg
class HapticArgs {
    var kind: String = "tick"
}

/**
 * Hold-to-switch haptics through Android's own haptic feedback (not raw vibration), so the phone's
 * "Touch feedback" / vibration settings apply: off there means off here. Rust: commands/haptics.rs.
 */
@TauriPlugin
class HapticsPlugin(private val activity: Activity) : Plugin(activity) {
    @Command
    fun perform(invoke: Invoke) {
        val kind = invoke.parseArgs(HapticArgs::class.java).kind
        val constant = when (kind) {
            // A firmer "landed" click on release.
            "land" -> if (Build.VERSION.SDK_INT >= 30) HapticFeedbackConstants.CONFIRM else HapticFeedbackConstants.VIRTUAL_KEY
            // The list opening.
            "open" -> HapticFeedbackConstants.LONG_PRESS
            // A light tick per item passed.
            else -> if (Build.VERSION.SDK_INT >= 27) HapticFeedbackConstants.TEXT_HANDLE_MOVE else HapticFeedbackConstants.CLOCK_TICK
        }
        activity.runOnUiThread { activity.window?.decorView?.performHapticFeedback(constant) }
        invoke.resolve()
    }
}
