package os.agentic.commandcenter

import android.app.Activity
import android.content.Context
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.security.keystore.UserNotAuthenticatedException
import android.view.WindowManager
import android.webkit.WebView
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Section 29 step 5: "Keep on this phone" (opt-in, off by default).
 *
 * - Each kept ID side is a file in this app's private storage (`filesDir/vault`): never the gallery
 *   or shared storage, and excluded from Android backup / device transfer (res/xml/vault_backup_rules.xml).
 * - Encrypted with an AES-256-GCM key in the Android Keystore that only works for 2 minutes after the
 *   fingerprint or phone PIN (`setUserAuthenticationParameters`); a new fingerprint enrolment
 *   invalidates it (then the copy is wiped).
 * - `wipe` deletes the files AND the Keystore key (remote wipe from the PC, or by hand).
 * - D6: the copy deletes itself after 30 days without reaching the PC (checked on load and `state`).
 * - `secure` sets FLAG_SECURE (no screenshots / recents preview) while an ID is on screen (D5).
 */
@InvokeArg
class KeepArgs {
    var name: String? = null
    var data: String? = null
    var on: Boolean = false
}

@TauriPlugin
class VaultStorePlugin(private val activity: Activity) : Plugin(activity) {
    private val dir by lazy { File(activity.filesDir, "vault").apply { mkdirs() } }
    private val prefs by lazy { activity.getSharedPreferences("vault-keep", Context.MODE_PRIVATE) }

    override fun load(webView: WebView) {
        super.load(webView)
        selfWipeIfDue()
    }

    private fun lastContact(): Long = prefs.getLong("lastContact", 0L)

    private fun files(): List<File> = dir.listFiles()?.filter { it.isFile && it.name.endsWith(EXT) } ?: emptyList()

    /** D6: wiped when there's something kept and the PC hasn't been reached for 30 days. */
    private fun selfWipeIfDue(): Boolean {
        val last = lastContact()
        if (last > 0 && System.currentTimeMillis() - last > SELF_WIPE_MS && files().isNotEmpty()) {
            wipeAll()
            return true
        }
        return false
    }

    private fun wipeAll() {
        files().forEach { f ->
            // Overwrite before deleting (best effort on flash storage; the key going is what counts).
            try { f.writeBytes(ByteArray(f.length().toInt().coerceAtMost(1 shl 20))) } catch (_: Exception) {}
            f.delete()
        }
        try {
            KeyStore.getInstance(KEYSTORE).apply { load(null) }.deleteEntry(ALIAS)
        } catch (_: Exception) {}
        prefs.edit().remove("lastContact").putLong("wipedAt", System.currentTimeMillis()).apply()
    }

    private fun secretKey(create: Boolean): SecretKey? {
        val ks = KeyStore.getInstance(KEYSTORE).apply { load(null) }
        (ks.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        if (!create) return null
        val b = KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setUserAuthenticationRequired(true)
            .setInvalidatedByBiometricEnrollment(true)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            b.setUserAuthenticationParameters(AUTH_WINDOW_S, KeyProperties.AUTH_BIOMETRIC_STRONG or KeyProperties.AUTH_DEVICE_CREDENTIAL)
        } else {
            @Suppress("DEPRECATION")
            b.setUserAuthenticationValidityDurationSeconds(AUTH_WINDOW_S)
        }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE)
        gen.init(b.build())
        return gen.generateKey()
    }

    private fun fileFor(name: String?): File? {
        if (name == null || !NAME_RE.matches(name)) return null
        return File(dir, name + EXT)
    }

    /** Runs `f`, turning Keystore errors into codes the Rust side understands. */
    private fun guarded(invoke: Invoke, f: () -> Unit) {
        try {
            f()
        } catch (e: UserNotAuthenticatedException) {
            invoke.reject("AUTH_NEEDED")
        } catch (e: KeyPermanentlyInvalidatedException) {
            wipeAll()
            invoke.reject("KEY_GONE: the phone's lock changed, so the kept copy was deleted")
        } catch (e: Exception) {
            invoke.reject("vault store: ${e.javaClass.simpleName}")
        }
    }

    @Command
    fun put(invoke: Invoke) {
        val args = invoke.parseArgs(KeepArgs::class.java)
        val f = fileFor(args.name) ?: return invoke.reject("bad name")
        val data = args.data ?: return invoke.reject("nothing to keep")
        if (data.length > MAX_CHARS) return invoke.reject("too large")
        guarded(invoke) {
            val cipher = Cipher.getInstance(TRANSFORM)
            cipher.init(Cipher.ENCRYPT_MODE, secretKey(true))
            val ct = cipher.doFinal(data.toByteArray(Charsets.UTF_8))
            val tmp = File(dir, args.name + ".tmp")
            tmp.writeBytes(byteArrayOf(cipher.iv.size.toByte()) + cipher.iv + ct)
            if (!tmp.renameTo(f)) {
                f.delete()
                tmp.renameTo(f)
            }
            invoke.resolve()
        }
    }

    @Command
    fun get(invoke: Invoke) {
        val args = invoke.parseArgs(KeepArgs::class.java)
        val f = fileFor(args.name) ?: return invoke.reject("bad name")
        if (selfWipeIfDue() || !f.exists()) return invoke.reject("NOT_KEPT")
        guarded(invoke) {
            val key = secretKey(false) ?: run { wipeAll(); throw IllegalStateException("no key") }
            val raw = f.readBytes()
            val n = raw[0].toInt()
            val iv = raw.copyOfRange(1, 1 + n)
            val cipher = Cipher.getInstance(TRANSFORM)
            cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, iv))
            val ret = JSObject()
            ret.put("data", String(cipher.doFinal(raw, 1 + n, raw.size - 1 - n), Charsets.UTF_8))
            invoke.resolve(ret)
        }
    }

    @Command
    fun remove(invoke: Invoke) {
        val args = invoke.parseArgs(KeepArgs::class.java)
        val f = fileFor(args.name) ?: return invoke.reject("bad name")
        f.delete()
        if (files().isEmpty()) wipeAll()
        invoke.resolve()
    }

    @Command
    fun list(invoke: Invoke) {
        selfWipeIfDue()
        val arr = JSArray()
        files().forEach { arr.put(it.name.removeSuffix(EXT)) }
        val ret = JSObject()
        ret.put("names", arr)
        invoke.resolve(ret)
    }

    @Command
    fun wipe(invoke: Invoke) {
        val had = files().size
        wipeAll()
        val ret = JSObject()
        ret.put("wiped", had)
        invoke.resolve(ret)
    }

    /** The PC answered: the 30-day clock starts again. */
    @Command
    fun touch(invoke: Invoke) {
        prefs.edit().putLong("lastContact", System.currentTimeMillis()).apply()
        invoke.resolve()
    }

    @Command
    fun state(invoke: Invoke) {
        val selfWiped = selfWipeIfDue()
        val ret = JSObject()
        ret.put("count", files().size)
        ret.put("lastContact", lastContact() / 1000.0)
        ret.put("wipedAt", prefs.getLong("wipedAt", 0L) / 1000.0)
        ret.put("selfWiped", selfWiped)
        ret.put("selfWipeDays", SELF_WIPE_MS / 86_400_000L)
        invoke.resolve(ret)
    }

    /** D5: no screenshots, screen recording or recents preview while an ID is shown. */
    @Command
    fun secure(invoke: Invoke) {
        val args = invoke.parseArgs(KeepArgs::class.java)
        activity.runOnUiThread {
            if (args.on) activity.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
            else activity.window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
        }
        invoke.resolve()
    }

    companion object {
        private const val KEYSTORE = "AndroidKeyStore"
        private const val ALIAS = "gabagoul-id-vault-keep"
        private const val TRANSFORM = "AES/GCM/NoPadding"
        private const val EXT = ".gbk"
        private const val AUTH_WINDOW_S = 120
        private const val SELF_WIPE_MS = 30L * 86_400_000L
        private const val MAX_CHARS = 24 * 1024 * 1024
        private val NAME_RE = Regex("^[A-Za-z0-9_-]{1,96}$")
    }
}
