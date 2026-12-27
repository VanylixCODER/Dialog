package xyz.dialogmsg.app

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri

/**
 * What opens where. Only the messenger's own pages live in this app; every other address, our own
 * site's other pages included, goes to the person's browser (or mail / phone app).
 */
object Links {
    private val HOME = Uri.parse(BuildConfig.APP_URL)
    val ORIGIN = "${HOME.scheme}://${HOME.encodedAuthority}"
    private val APP = Regex("^/(app|login|signup|register|beta|go|en|ru)(/.*)?$")
    private val INVITE = Regex("^/(invite|join)/([^/]{1,80})/?$")

    fun isOurs(u: Uri) = u.scheme == HOME.scheme && u.encodedAuthority == HOME.encodedAuthority

    /** The address to load in the app, or null when it isn't one of the messenger's pages. */
    fun inApp(u: Uri): String? {
        if (!isOurs(u)) return null
        val path = u.path ?: "/"
        INVITE.find(path)?.let { return "$ORIGIN/login?invite=" + Uri.encode(it.groupValues[2]) }
        if (path == "/" || path == "") return BuildConfig.APP_URL
        return if (APP.matches(path)) u.toString() else null
    }

    fun openOut(ctx: Context, u: Uri) {
        if (u.scheme !in setOf("http", "https", "mailto", "tel", "sms", "geo")) return
        val view = Intent(Intent.ACTION_VIEW, u).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        // Android would hand our own site's pages straight back to this app, so name the browser.
        if (isOurs(u)) {
            val pm = ctx.packageManager
            val browser = pm.resolveActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://example.com")), 0)?.activityInfo?.packageName
            if (browser != null && browser != "android" && browser != ctx.packageName) view.setPackage(browser)
            else {
                val pick = Intent.createChooser(view, null).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                pick.putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, arrayOf(ComponentName(ctx, MainActivity::class.java)))
                runCatching { ctx.startActivity(pick) }
                return
            }
        }
        runCatching { ctx.startActivity(view) }
    }
}
