package xyz.dialogmsg.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.RemoteInput
import org.json.JSONObject
import java.util.UUID

/**
 * The buttons on notifications. They talk to the server themselves (Api), because the page may not
 * be running; only the controls of a call in progress go to the page, which holds the call.
 */
class CallActionReceiver : BroadcastReceiver() {

    companion object {
        const val ACTION_FRIEND_ACCEPT = "xyz.dialogmsg.app.FRIEND_ACCEPT"
        const val ACTION_FRIEND_DECLINE = "xyz.dialogmsg.app.FRIEND_DECLINE"
        const val ACTION_READ = "xyz.dialogmsg.app.MARK_READ"
        const val ACTION_SILENT = "xyz.dialogmsg.app.SILENT"
        const val ACTION_REPLY = "xyz.dialogmsg.app.REPLY"
        const val ACTION_CALL_DECLINE = "xyz.dialogmsg.app.CALL_DECLINE"
        const val ACTION_CALL_MUTE = "xyz.dialogmsg.app.CALL_MUTE"
        const val ACTION_CALL_END = "xyz.dialogmsg.app.CALL_END"
    }

    override fun onReceive(context: Context, intent: Intent) {
        val app = context.applicationContext
        val arg = intent.getStringExtra("arg") ?: ""
        val n = NotificationHelper(app)
        when (intent.action) {
            ACTION_CALL_MUTE -> MainActivity.evalJs("window.__dialogCall && window.__dialogCall.mute()")
            ACTION_CALL_END -> MainActivity.evalJs("window.__dialogCall && window.__dialogCall.end()")
            ACTION_CALL_DECLINE -> { n.cancelIncoming(arg); send("/api/call/decline", JSONObject().put("room", arg)) }
            ACTION_FRIEND_ACCEPT -> { n.cancelTag("fr:$arg"); send("/api/friend", JSONObject().put("target", arg).put("action", "accept")) }
            ACTION_FRIEND_DECLINE -> { n.cancelTag("fr:$arg"); send("/api/friend", JSONObject().put("target", arg).put("action", "decline")) }
            ACTION_READ -> { n.clear(arg); send("/api/v2/quick/read", JSONObject().put("room", arg)) }
            // Muted for good; the chat's own menu turns it back on.
            ACTION_SILENT -> { n.clear(arg); send("/api/v2/chat", JSONObject().put("room", arg).put("muted", 0)) }
            ACTION_REPLY -> {
                val text = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(NotificationHelper.KEY_REPLY)?.toString()?.trim() ?: ""
                if (text.isEmpty()) return
                val body = JSONObject().put("room", arg).put("text", text).put("localId", UUID.randomUUID().toString())
                // The same localId twice is one message for the server, so a retry can't double it.
                send("/api/v2/quick/reply", body, tries = 2) { ok -> if (ok) n.clear(arg) else n.replyFailed(arg, text) }
            }
        }
    }

    private fun send(path: String, body: JSONObject, tries: Int = 1, then: (Boolean) -> Unit = {}) {
        val pending = goAsync()
        val cookie = Api.cookie()
        Thread {
            try {
                var ok = false
                var left = tries
                while (!ok && left-- > 0) ok = Api.post(path, body, cookie)
                then(ok)
            } finally { pending.finish() }
        }.start()
    }
}
