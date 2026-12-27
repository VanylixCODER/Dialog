package xyz.dialogmsg.app

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * Updates from our GitHub releases (this app is not in a store).
 *
 * Android 12 and later let an app update itself without asking, once the person has allowed it to
 * install apps. Then a new version is loaded while Dialog is open and installed a few minutes after
 * it left the screen: installing closes the app, so never while somebody looks at it, is on a call or downloads a file.
 * Everywhere else the page offers the update and the system asks (WebAppInterface.installUpdate).
 */
object Updater {
    private const val RELEASES = "https://github.com/VanylixCODER/Dialog/releases/download/"
    private const val WAIT_MS = 3 * 60_000L
    @Volatile private var busy = false

    private fun prefs(ctx: Context) = ctx.getSharedPreferences("dialog", Context.MODE_PRIVATE)
    fun trusted(url: String) = url.startsWith(RELEASES)
    private fun fromStore(ctx: Context) = Build.VERSION.SDK_INT >= 30 &&
        runCatching { ctx.packageManager.getInstallSourceInfo(ctx.packageName).installingPackageName == "com.android.vending" }.getOrDefault(false)
    fun allowed(ctx: Context) = Build.VERSION.SDK_INT < 26 || ctx.packageManager.canRequestPackageInstalls()
    /** Whether updates happen by themselves here (the page then doesn't ask). */
    fun automatic(ctx: Context) = Build.VERSION.SDK_INT >= 31 && allowed(ctx) && !fromStore(ctx) && !prefs(ctx).getBoolean("update_asks", false)

    fun newer(a: String, b: String): Boolean {
        val x = a.split("."); val y = b.split(".")
        for (i in 0..2) { val p = x.getOrNull(i)?.toIntOrNull() ?: 0; val q = y.getOrNull(i)?.toIntOrNull() ?: 0; if (p != q) return p > q }
        return false
    }

    /** At the start of the app: load a newer version, quietly. */
    fun check(context: Context) {
        val ctx = context.applicationContext
        if (busy || !automatic(ctx)) return
        busy = true
        Thread {
            try {
                val c = URL(Links.ORIGIN + "/api/app-version").openConnection() as HttpURLConnection
                c.connectTimeout = 10_000; c.readTimeout = 10_000
                val j = JSONObject(c.inputStream.use { it.bufferedReader().readText() })
                val v = j.optString("version"); val url = j.optString("apk")
                val file = file(ctx)
                if (!newer(v, BuildConfig.VERSION_NAME)) { file.delete(); prefs(ctx).edit().remove("update_ready").apply() }
                else if (trusted(url) && !(prefs(ctx).getString("update_ready", "") == v && file.exists())) {
                    prefs(ctx).edit().remove("update_ready").apply()
                    download(url, file) {}
                    prefs(ctx).edit().putString("update_ready", v).apply()
                }
            } catch (_: Exception) { /* next start */ } finally { busy = false }
        }.start()
    }

    fun file(ctx: Context) = File(File(ctx.cacheDir, "updates").apply { mkdirs() }, "dialog-update.apk")

    /** Blocking. A download that broke off never counts as a file. */
    fun download(url: String, to: File, progress: (Int) -> Unit) {
        val c = URL(url).openConnection() as HttpURLConnection
        c.connectTimeout = 15_000; c.readTimeout = 30_000; c.instanceFollowRedirects = true
        if (c.responseCode != 200) throw java.io.IOException("HTTP " + c.responseCode)
        val total = c.contentLengthLong; val part = File(to.path + ".part")
        var done = 0L; var last = -1
        c.inputStream.use { input -> part.outputStream().use { out ->
            val buf = ByteArray(64 * 1024)
            while (true) {
                val n = input.read(buf); if (n < 0) break
                out.write(buf, 0, n); done += n
                if (total > 0) { val pct = (done * 100 / total).toInt(); if (pct != last) { last = pct; progress(pct) } }
            }
        } }
        if (total > 0 && done != total) throw java.io.IOException("incomplete")
        to.delete(); if (!part.renameTo(to)) throw java.io.IOException("rename")
    }

    // ---- when nobody is looking ----
    private fun alarm(ctx: Context): PendingIntent = PendingIntent.getBroadcast(ctx, 71, Intent(ctx, UpdateReceiver::class.java).setAction(UpdateReceiver.NOW), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    /** The app left the screen. An alarm, because a hidden app's own timers stop. */
    fun left(ctx: Context) {
        if (prefs(ctx).getString("update_ready", "").isNullOrEmpty() || !automatic(ctx)) return
        runCatching { ctx.getSystemService(AlarmManager::class.java).setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, android.os.SystemClock.elapsedRealtime() + WAIT_MS, alarm(ctx)) }
    }
    fun back(ctx: Context) { runCatching { ctx.getSystemService(AlarmManager::class.java).cancel(alarm(ctx)) } }
    fun installQuietly(ctx: Context) {
        val v = prefs(ctx).getString("update_ready", "") ?: ""
        if (MainActivity.onScreen || MainActivity.isCallActive() || TransferService.running || !automatic(ctx) || !newer(v, BuildConfig.VERSION_NAME) || !file(ctx).exists()) return
        prefs(ctx).edit().remove("update_ready").apply()      // one try per download
        install(ctx, file(ctx), true)
    }

    /** Hands the file to the system. Android checks that it is signed with the same key as this app. */
    fun install(ctx: Context, apk: File, quiet: Boolean) {
        val installer = ctx.packageManager.packageInstaller
        val p = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
        p.setAppPackageName(ctx.packageName)
        if (Build.VERSION.SDK_INT >= 31) p.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
        val id = installer.createSession(p)
        installer.openSession(id).use { s ->
            s.openWrite("dialog", 0, apk.length()).use { out -> apk.inputStream().use { it.copyTo(out) }; s.fsync(out) }
            val done = Intent(ctx, UpdateReceiver::class.java).setAction(UpdateReceiver.DONE).putExtra("quiet", quiet)
            // The system adds the result to this one, so it has to be changeable.
            val flags = PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
            s.commit(PendingIntent.getBroadcast(ctx, 72, done, flags).intentSender)
        }
    }
    /** This phone wants to ask every time: stop trying quietly, let the page offer updates. */
    fun mustAsk(ctx: Context) { prefs(ctx).edit().putBoolean("update_asks", true).apply() }
}

class UpdateReceiver : BroadcastReceiver() {
    companion object { const val NOW = "xyz.dialogmsg.app.UPDATE_NOW"; const val DONE = "xyz.dialogmsg.app.UPDATE_DONE" }

    override fun onReceive(ctx: Context, intent: Intent) {
        if (intent.action == NOW) {
            val r = goAsync()
            Thread { try { Updater.installQuietly(ctx.applicationContext) } catch (_: Exception) {} finally { r.finish() } }.start()
            return
        }
        val quiet = intent.getBooleanExtra("quiet", false)
        when (intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                if (quiet) { Updater.mustAsk(ctx); return }
                @Suppress("DEPRECATION") val ask = intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT) ?: return
                runCatching { ctx.startActivity(ask.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                MainActivity.evalJs("window.__dialogUpdate && window.__dialogUpdate('installing', 100)")
            }
            PackageInstaller.STATUS_SUCCESS -> {}
            PackageInstaller.STATUS_FAILURE_ABORTED -> MainActivity.evalJs("window.__dialogUpdate && window.__dialogUpdate('', 0)")
            else -> if (!quiet) MainActivity.evalJs("window.__dialogUpdate && window.__dialogUpdate('error', 0)")
        }
    }
}
