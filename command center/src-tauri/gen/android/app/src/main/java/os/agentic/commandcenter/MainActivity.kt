package os.agentic.commandcenter

import android.app.PictureInPictureParams
import android.os.Build
import android.content.Intent
import android.os.Bundle
import android.util.Rational
import androidx.activity.enableEdgeToEdge

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    // Lock-screen quick launch: over the lock screen only when QuickLaunchActivity just asked.
    QuickLaunchActivity.overLockScreen(this, QuickState.current() != null)
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
  }

  // Floating map (PipPlugin.kt): Android 12+ enters picture-in-picture by itself (auto-enter);
  // Android 8-11 needs this nudge when the user leaves the app.
  override fun onUserLeaveHint() {
    super.onUserLeaveHint()
    if (PipState.wanted && Build.VERSION.SDK_INT < 31) {
      try {
        enterPictureInPictureMode(PictureInPictureParams.Builder().setAspectRatio(Rational(3, 4)).build())
      } catch (_: Exception) { /* not supported here */ }
    }
  }

  override fun onNewIntent(intent: Intent) {
    QuickLaunchActivity.overLockScreen(this, QuickState.current() != null)
    super.onNewIntent(intent)
  }
}
