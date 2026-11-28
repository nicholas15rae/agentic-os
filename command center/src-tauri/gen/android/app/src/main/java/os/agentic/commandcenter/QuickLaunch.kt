package os.agentic.commandcenter

import android.app.Activity
import android.app.KeyguardManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.util.TypedValue
import android.view.Gravity
import android.view.WindowManager
import android.webkit.WebView
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

/**
 * Lock-screen quick launch (phone fixes). Two launcher entries, "Tony quick 1" and "Tony quick 2"
 * (activity-aliases of QuickLaunchActivity, AndroidManifest.xml), so One UI's side key and Good
 * Lock's back-tap can each open one. What each does is set in the app (Settings → Appearance →
 * Lock-screen quick launch) and kept here in SharedPreferences "quick-launch":
 *   tony | vision | translate | picker | off
 * The picker is native (instant over the lock screen, nothing private on it). Choosing Tony,
 * Vision or Translate marks [QuickState] and opens MainActivity over the lock screen; the webview
 * then shows only the quick screen (features/quick) with a lock-screen token. The phone stays
 * locked; anything private asks for the fingerprint through [QuickLaunchPlugin.unlock].
 */
object QuickState {
    /** A quick launch counts for this long (then the next start of the app is a normal one). */
    private const val FRESH_MS = 10 * 60 * 1000L

    @Volatile private var action: String? = null
    @Volatile private var since = 0L

    /** Only QuickLaunchActivity (not exported) sets this: no other app can start quick mode. */
    fun set(a: String) {
        action = a
        since = System.currentTimeMillis()
    }

    fun clear() {
        action = null
    }

    fun current(): String? = action?.takeIf { System.currentTimeMillis() - since < FRESH_MS }
}

object QuickPrefs {
    const val NAME = "quick-launch"
    val ACTIONS = listOf("tony", "vision", "translate", "picker", "off")
    val PICKABLE = listOf("tony", "vision", "translate")

    fun slot(ctx: Context, slot: Int): String {
        val p = ctx.getSharedPreferences(NAME, Context.MODE_PRIVATE)
        val v = p.getString(if (slot == 2) "double" else "single", null)
        return if (v in ACTIONS) v!! else if (slot == 2) "picker" else "tony"
    }

    fun picker(ctx: Context): List<String> {
        val raw = ctx.getSharedPreferences(NAME, Context.MODE_PRIVATE).getString("picker", null)
        val list = raw?.split(',')?.map { it.trim() }?.filter { it in PICKABLE }?.distinct().orEmpty()
        return list.ifEmpty { PICKABLE }
    }

    fun accent(ctx: Context): Int {
        val raw = ctx.getSharedPreferences(NAME, Context.MODE_PRIVATE).getString("accent", null)
        return try {
            if (raw != null && Regex("^#[0-9a-fA-F]{6}$").matches(raw)) Color.parseColor(raw) else DEFAULT_ACCENT
        } catch (_: Exception) {
            DEFAULT_ACCENT
        }
    }

    val DEFAULT_ACCENT = Color.parseColor("#2dd4bf")

    fun label(a: String) = when (a) {
        "tony" -> "Talk to Tony"
        "vision" -> "Tony Vision"
        "translate" -> "Live translate"
        else -> a
    }
}

class QuickLaunchActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        overLockScreen(this, true)
        val slot = try {
            packageManager.getActivityInfo(componentName, PackageManager.GET_META_DATA).metaData?.getInt("slot", 1) ?: 1
        } catch (_: Exception) {
            1
        }
        when (val a = QuickPrefs.slot(this, slot)) {
            "off" -> finish()
            "picker" -> showPicker()
            else -> go(a)
        }
    }

    private fun go(action: String) {
        QuickState.set(action)
        startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP))
        finish()
        overridePendingTransition(0, 0)
    }

    private fun dp(v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt()

    /** Three big buttons over the lock screen (which ones and their order come from Settings). */
    private fun showPicker() {
        val accent = QuickPrefs.accent(this)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(dp(28), dp(48), dp(28), dp(48))
            setBackgroundColor(Color.argb(0xE6, 8, 10, 14))
            setOnClickListener { finish() }
        }
        root.addView(TextView(this).apply {
            text = "Quick launch"
            setTextColor(Color.argb(0xB3, 255, 255, 255))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            letterSpacing = 0.12f
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, dp(20))
        })
        for (a in QuickPrefs.picker(this)) {
            root.addView(Button(this).apply {
                text = QuickPrefs.label(a)
                isAllCaps = false
                setTextColor(Color.WHITE)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 22f)
                typeface = Typeface.DEFAULT_BOLD
                stateListAnimator = null
                background = GradientDrawable().apply {
                    cornerRadius = dp(28).toFloat()
                    setColor(Color.argb(0x33, Color.red(accent), Color.green(accent), Color.blue(accent)))
                    setStroke(dp(2), accent)
                }
                contentDescription = QuickPrefs.label(a)
                setOnClickListener {
                    it.performHapticFeedback(android.view.HapticFeedbackConstants.VIRTUAL_KEY)
                    go(a)
                }
            }, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(104)).apply { bottomMargin = dp(18) })
        }
        root.addView(TextView(this).apply {
            text = "Tap outside to close · the phone stays locked"
            setTextColor(Color.argb(0x80, 255, 255, 255))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            gravity = Gravity.CENTER
            setPadding(0, dp(8), 0, 0)
        })
        setContentView(root)
    }

    companion object {
        fun overLockScreen(a: Activity, on: Boolean) {
            if (Build.VERSION.SDK_INT >= 27) {
                a.setShowWhenLocked(on)
                a.setTurnScreenOn(on)
            } else {
                @Suppress("DEPRECATION")
                val f = WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
                if (on) a.window.addFlags(f) else a.window.clearFlags(f)
            }
        }
    }
}

@InvokeArg
class QuickConfigArgs {
    var single: String = "tony"
    var double: String = "picker"
    var picker: Array<String> = arrayOf("tony", "vision", "translate")
    var accent: String? = null
}

/** The webview's side of quick launch (Rust: src/commands/quick_launch.rs). */
@TauriPlugin
class QuickLaunchPlugin(private val activity: Activity) : Plugin(activity) {
    private val km by lazy { activity.getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager }
    private var receiver: BroadcastReceiver? = null

    override fun load(webView: WebView) {
        super.load(webView)
        apply()
        val r = object : BroadcastReceiver() {
            override fun onReceive(ctx: Context, intent: Intent) {
                when (intent.action) {
                    // Unlocked (fingerprint, PIN, face): the quick screen gives way to the app.
                    Intent.ACTION_USER_PRESENT -> {
                        QuickState.clear()
                        apply()
                        trigger("quick", view())
                    }
                    // Screen off: quick mode ends, so waking the phone never lands on it again.
                    Intent.ACTION_SCREEN_OFF -> if (QuickState.current() != null) {
                        QuickState.clear()
                        apply()
                        trigger("quick", view())
                    }
                }
            }
        }
        val filter = IntentFilter().apply {
            addAction(Intent.ACTION_USER_PRESENT)
            addAction(Intent.ACTION_SCREEN_OFF)
        }
        // System broadcasts still arrive with NOT_EXPORTED (Android 13+ wants a flag).
        if (Build.VERSION.SDK_INT >= 33) activity.registerReceiver(r, filter, Context.RECEIVER_NOT_EXPORTED) else activity.registerReceiver(r, filter)
        receiver = r
    }

    override fun onNewIntent(intent: Intent) {
        apply()
        trigger("quick", view())
    }

    override fun onResume() {
        apply()
    }

    /** Over the lock screen only while a quick launch is live. */
    private fun apply() {
        activity.runOnUiThread { QuickLaunchActivity.overLockScreen(activity, QuickState.current() != null) }
    }

    private fun view() = JSObject().apply {
        val a = QuickState.current()
        put("active", a != null)
        put("action", a ?: "")
        put("keyguardLocked", km.isKeyguardLocked)
    }

    @Command
    fun state(invoke: Invoke) = invoke.resolve(view())

    @Command
    fun setConfig(invoke: Invoke) {
        val a = invoke.parseArgs(QuickConfigArgs::class.java)
        activity.getSharedPreferences(QuickPrefs.NAME, Context.MODE_PRIVATE).edit()
            .putString("single", a.single.takeIf { it in QuickPrefs.ACTIONS } ?: "tony")
            .putString("double", a.double.takeIf { it in QuickPrefs.ACTIONS } ?: "picker")
            .putString("picker", a.picker.filter { it in QuickPrefs.PICKABLE }.distinct().joinToString(","))
            .putString("accent", a.accent)
            .apply()
        invoke.resolve()
    }

    /** The phone's own unlock (fingerprint first; face / PIN as the phone allows). */
    @Command
    fun unlock(invoke: Invoke) {
        if (!km.isKeyguardLocked) {
            invoke.resolve(JSObject().apply { put("ok", true) })
            return
        }
        activity.runOnUiThread {
            km.requestDismissKeyguard(activity, object : KeyguardManager.KeyguardDismissCallback() {
                override fun onDismissSucceeded() = invoke.resolve(JSObject().apply { put("ok", true) })
                override fun onDismissCancelled() = invoke.resolve(JSObject().apply { put("ok", false) })
                override fun onDismissError() = invoke.resolve(JSObject().apply { put("ok", false) })
            })
        }
    }

    /** Done: quick mode ends and, if the phone is still locked, back to the lock screen. */
    @Command
    fun exit(invoke: Invoke) {
        QuickState.clear()
        activity.runOnUiThread {
            QuickLaunchActivity.overLockScreen(activity, false)
            if (km.isKeyguardLocked) activity.moveTaskToBack(true)
        }
        invoke.resolve()
    }
}
