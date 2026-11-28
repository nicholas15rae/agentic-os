package os.agentic.commandcenter

import android.content.Intent
import android.os.Bundle
import androidx.activity.enableEdgeToEdge

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    // Lock-screen quick launch: over the lock screen only when QuickLaunchActivity just asked.
    QuickLaunchActivity.overLockScreen(this, QuickState.current() != null)
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
  }

  override fun onNewIntent(intent: Intent) {
    QuickLaunchActivity.overLockScreen(this, QuickState.current() != null)
    super.onNewIntent(intent)
  }
}
