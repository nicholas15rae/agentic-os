package os.agentic.commandcenter

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.webkit.WebView
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File

/**
 * Section 27.1, Share to Tony: Gabagoul in Android's share sheet (intent filters in
 * AndroidManifest.xml). Shared files are copied into this app's private cache (`cache/shared/`),
 * never the gallery or shared storage; the webview takes them with `pending`, shows a confirm card,
 * and Rust reads a file back only from that folder (src/commands/share_target.rs).
 */
@TauriPlugin
class ShareTargetPlugin(private val activity: Activity) : Plugin(activity) {
    private val pending = mutableListOf<JSObject>()
    private val lock = Any()

    override fun load(webView: WebView) {
        super.load(webView)
        handle(activity.intent)
    }

    override fun onNewIntent(intent: Intent) {
        handle(intent)
    }

    private fun dir(): File = File(activity.cacheDir, "shared").apply { mkdirs() }

    private fun handle(intent: Intent?) {
        if (intent == null) return
        val action = intent.action
        if (action != Intent.ACTION_SEND && action != Intent.ACTION_SEND_MULTIPLE) return
        val type = intent.type ?: ""
        val uris = mutableListOf<Uri>()
        @Suppress("DEPRECATION")
        if (action == Intent.ACTION_SEND) {
            intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)?.let { uris.add(it) }
        } else {
            intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)?.let { uris.addAll(it) }
        }
        val text = intent.getStringExtra(Intent.EXTRA_TEXT)
        // Taken: a rotation or relaunch must not offer it again.
        intent.action = Intent.ACTION_MAIN
        // Copying a video can take a while: off the main thread.
        Thread {
            val items = mutableListOf<JSObject>()
            uris.take(MAX_ITEMS).forEachIndexed { i, uri -> copy(uri, type, i)?.let { items.add(it) } }
            if (uris.isEmpty() && !text.isNullOrBlank()) {
                items.add(JSObject().apply {
                    put("name", "")
                    put("mime", "text/plain")
                    put("size", text.length)
                    put("text", text.take(MAX_TEXT))
                })
            }
            if (items.isEmpty()) return@Thread
            synchronized(lock) { pending.addAll(items) }
            trigger("shared", JSObject().apply { put("count", items.size) })
        }.start()
    }

    private fun copy(uri: Uri, fallbackType: String, index: Int): JSObject? {
        val resolver = activity.contentResolver
        var name = "shared-$index"
        var size = -1L
        try {
            resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
                if (c.moveToFirst()) {
                    c.getString(0)?.let { name = it }
                    if (!c.isNull(1)) size = c.getLong(1)
                }
            }
        } catch (_: Exception) { /* some providers don't answer queries */ }
        val mime = resolver.getType(uri) ?: fallbackType.ifBlank { "application/octet-stream" }
        val out = JSObject()
        out.put("name", name)
        out.put("mime", mime)
        if (size > MAX_BYTES) {
            // Too big to copy: reported without a path so the card can say so.
            out.put("size", size)
            return out
        }
        val safe = name.replace(Regex("[^A-Za-z0-9._ -]"), "_").take(80)
        val file = File(dir(), "${System.currentTimeMillis()}-$index-$safe")
        return try {
            var written = 0L
            resolver.openInputStream(uri)?.use { input ->
                file.outputStream().use { output ->
                    val buf = ByteArray(64 * 1024)
                    while (true) {
                        val n = input.read(buf)
                        if (n < 0) break
                        written += n
                        if (written > MAX_BYTES) throw IllegalStateException("too big")
                        output.write(buf, 0, n)
                    }
                }
            } ?: return null
            out.put("path", file.absolutePath)
            out.put("size", written)
            out
        } catch (_: IllegalStateException) {
            // Bigger than its reported size said: too big after all (no path).
            file.delete()
            out.put("size", MAX_BYTES + 1)
            out
        } catch (_: Exception) {
            file.delete()
            null
        }
    }

    /** The items shared since the last call (then forgotten here; the files stay until discarded). */
    @Command
    fun pending(invoke: Invoke) {
        val items = JSArray()
        synchronized(lock) {
            pending.forEach { items.put(it) }
            pending.clear()
        }
        invoke.resolve(JSObject().apply { put("items", items) })
    }

    companion object {
        const val MAX_ITEMS = 20
        const val MAX_TEXT = 20_000
        /** Matches the largest upload the gateway takes (videos). */
        const val MAX_BYTES = 100L * 1024 * 1024
    }
}
