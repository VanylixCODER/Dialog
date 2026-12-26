package xyz.dialogmsg.app

import android.webkit.CookieManager
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * Requests made by the notification buttons. They go straight to the server with the page's own
 * session cookie, so they work when the app is closed.
 */
object Api {
    /** Blocking; true when the server accepted it. */
    fun post(path: String, body: JSONObject, cookie: String?): Boolean {
        if (cookie.isNullOrBlank()) return false
        return try {
            val c = URL(Links.ORIGIN + path).openConnection() as HttpURLConnection
            c.requestMethod = "POST"; c.connectTimeout = 7000; c.readTimeout = 8000; c.doOutput = true
            c.instanceFollowRedirects = false
            c.setRequestProperty("Content-Type", "application/json")
            c.setRequestProperty("Cookie", cookie)
            c.setRequestProperty("User-Agent", "DialogApp/" + BuildConfig.VERSION_NAME + " Android")
            c.outputStream.use { it.write(body.toString().toByteArray()) }
            val ok = c.responseCode in 200..299
            c.disconnect(); ok
        } catch (_: Exception) { false }
    }

    fun cookie(): String? = try { CookieManager.getInstance().getCookie(Links.ORIGIN) } catch (_: Exception) { null }
}
