package xyz.dialogmsg.app

import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

/**
 * Receives Firebase Cloud Messaging pushes. The server sends DATA-ONLY messages (see
 * sendFcm in server.js) so this service always renders them itself — which works when the
 * app is backgrounded AND when it's been killed, unlike the WebView's socket.
 *
 * Tokens are handed to the web app (window.dialogFcmToken) which registers them with
 * POST /api/push/fcm.
 */
class FcmService : FirebaseMessagingService() {

    // New or rotated device token → hand it to the web layer to register server-side.
    override fun onNewToken(token: String) {
        pushTokenToWeb(token)
    }

    override fun onMessageReceived(msg: RemoteMessage) {
        val d = msg.data
        val kind = d["kind"] ?: "msg"
        val title = d["title"] ?: "Dialog"
        val body = d["body"] ?: ""
        val room = d["room"] ?: ""
        val icon = d["icon"] ?: ""
        val link = d["link"] ?: ""
        val n = NotificationHelper(this)
        when (kind) {
            // Read on another device.
            "read" -> { n.clear(room); n.cancelTag("missed:$room"); return }
            // Answered or declined on another device, or the caller hung up.
            "call-cancel" -> { n.cancelIncoming(room); return }
        }
        // While the app is on screen the page shows everything itself, the ringing window too.
        if (MainActivity.onScreen) return
        // This runs on a background thread, so the short avatar fetch is fine. A call can't wait for it.
        val avatar = if (icon.isNotBlank()) fetchCircleBitmap(icon, if (kind == "call") 1200 else 4000) else null
        when (kind) {
            "call" -> n.showIncomingCall(room, title.removePrefix("📞").trim(), room.startsWith("@grp:"), avatar, link)
            "msg" -> n.show(title, body, room, avatar, link, d["sender"] ?: "", d["group"] ?: "")
            "missed" -> { n.cancelIncoming(room); n.note(title, getString(R.string.missed_call), "missed:$room", avatar, link) }
            // The avatar's address names the person, which the Accept / Decline buttons need.
            "friend" -> {
                val login = icon.substringAfterLast("/api/avatar/", "")
                if (body.startsWith("wants to be") && login.isNotBlank()) n.friendRequest(login, title, avatar, link)
                else n.note(title, body, "friend:$login", avatar, link)
            }
            else -> n.note(title, body, "$kind:$link", avatar, link)
        }
    }

    // Fetch the sender/caller avatar and clip it to a circle for the notification's large icon.
    // Best-effort: any failure just yields null and the notification shows without a picture.
    private fun fetchCircleBitmap(url: String, wait: Int): android.graphics.Bitmap? {
        return try {
            val conn = (java.net.URL(url).openConnection() as java.net.HttpURLConnection).apply {
                connectTimeout = wait; readTimeout = wait; instanceFollowRedirects = true
            }
            val bmp = conn.inputStream.use { android.graphics.BitmapFactory.decodeStream(it) } ?: return null
            val size = minOf(bmp.width, bmp.height)
            val sq = android.graphics.Bitmap.createBitmap(
                bmp, (bmp.width - size) / 2, (bmp.height - size) / 2, size, size
            )
            val out = android.graphics.Bitmap.createBitmap(size, size, android.graphics.Bitmap.Config.ARGB_8888)
            val canvas = android.graphics.Canvas(out)
            val paint = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply {
                shader = android.graphics.BitmapShader(sq, android.graphics.Shader.TileMode.CLAMP, android.graphics.Shader.TileMode.CLAMP)
            }
            canvas.drawCircle(size / 2f, size / 2f, size / 2f, paint)
            out
        } catch (e: Exception) { null }
    }

    companion object {
        /** Firebase gave this phone a token: the server's pushes arrive, the page needn't notify. */
        @Volatile var hasPush = false

        /** Deliver a token to the page; safe no-op if the WebView isn't up yet. */
        fun pushTokenToWeb(token: String) {
            hasPush = true
            val safe = token.replace("\\", "").replace("'", "")
            MainActivity.evalJs("window.dialogFcmToken && window.dialogFcmToken('$safe')")
        }
    }
}
