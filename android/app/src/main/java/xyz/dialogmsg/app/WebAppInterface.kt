package xyz.dialogmsg.app

import android.content.Context
import android.content.Intent
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build
import android.webkit.JavascriptInterface

/**
 * Bridge exposed to the web app as `window.Android`.
 *  - Android.ready()                                   → dismiss the boot loader
 *  - Android.notify(title, body, id)                   → render a native notification
 *  - Android.incomingCall(room,name,login,title,group) → show the full-screen call screen
 *  - Android.cancelIncomingCall()                      → dismiss it (answered elsewhere / cancelled)
 *  - Android.friendRequest(login, name)                → notification with Accept / Decline actions
 */
class WebAppInterface(
    private val context: Context,
    private val onReady: () -> Unit,
    private val notifications: NotificationHelper
) {
    companion object {
        // Whether the web app asked to stay connected in the background (signed in +
        // background mode on). Used to resume ConnectionService after a call ends.
        @Volatile var keepAliveWanted = false
    }

    @JavascriptInterface
    fun ready() {
        onReady()
    }

    // The start screen has no speed any more; the classic app still calls this.
    @JavascriptInterface
    fun setBootSpeed(v: Float) {}

    // Background mode: keep the process (and its socket) alive while signed in so
    // messages/calls arrive when the app is off-screen. Called on login/logout and when
    // the user toggles "Run in background". During a call, CallService covers this, so we
    // don't double up — we resume afterwards in callEnded().
    @JavascriptInterface
    fun keepAlive(on: Boolean) {
        keepAliveWanted = on
        if (on) { if (!MainActivity.isCallActive()) ConnectionService.start(context) }
        else ConnectionService.stop(context)
    }

    // The page asks for the FCM device token on login; we resolve it async and hand it
    // back via window.dialogFcmToken(), which registers it with the server.
    @JavascriptInterface
    fun getFcmToken() {
        try {
            com.google.firebase.messaging.FirebaseMessaging.getInstance().token
                .addOnSuccessListener { tk -> if (!tk.isNullOrBlank()) FcmService.pushTokenToWeb(tk) }
        } catch (_: Exception) { /* Firebase not configured — push simply stays off */ }
    }

    // ---- In-app updates ----
    // The installed version, so the page can compare it with the latest release.
    @JavascriptInterface
    fun appVersion(): String = BuildConfig.VERSION_NAME

    // True: updates install themselves while Dialog is off screen (Updater), so the page needn't ask.
    @JavascriptInterface
    fun autoUpdates(): Boolean = Updater.automatic(context)

    // Download the new APK (only from our own GitHub releases) and open the system installer.
    // Progress and the outcome go back to the page via window.__dialogUpdate(state, pct).
    @JavascriptInterface
    fun installUpdate(url: String) {
        if (!Updater.trusted(url)) { MainActivity.evalJs("window.__dialogUpdate && window.__dialogUpdate('error', 0)"); return }
        // Android asks for "install unknown apps" once per app — send the user to that switch first.
        if (!Updater.allowed(context)) {
            runCatching {
                context.startActivity(
                    Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, android.net.Uri.parse("package:" + context.packageName))
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                )
            }
            MainActivity.evalJs("window.__dialogUpdate && window.__dialogUpdate('needperm', 0)"); return
        }
        Thread {
            try {
                val file = Updater.file(context)
                Updater.download(url, file) { pct -> MainActivity.evalJs("window.__dialogUpdate && window.__dialogUpdate('downloading', $pct)") }
                Updater.install(context, file, false)
                MainActivity.evalJs("window.__dialogUpdate && window.__dialogUpdate('installing', 100)")
            } catch (e: Exception) {
                MainActivity.evalJs("window.__dialogUpdate && window.__dialogUpdate('error', 0)")
            }
        }.start()
    }

    @JavascriptInterface
    fun notify(title: String, body: String, chatId: String) {
        notifications.show(title, body, chatId)
    }

    // The page rings: it is in the background (beta), or leaves the ringing to us (classic). The same
    // call may also arrive as a push; whichever comes second changes nothing.
    @JavascriptInterface
    fun incomingCall(room: String, name: String, login: String, title: String, isGroup: Boolean) {
        notifications.showIncomingCall(room, name.ifBlank { title }, isGroup)
        // Notifications are off, so nothing rings: let the page do it.
        if (!androidx.core.app.NotificationManagerCompat.from(context).areNotificationsEnabled()) MainActivity.evalJs("typeof startRingtone === 'function' && startRingtone()")
    }

    @JavascriptInterface
    fun cancelIncomingCall() = notifications.cancelIncoming()

    // ---- big files, device to device (beta/src/files) ----
    // What is on its way, about once a second; pct -1 = unknown. transferEnd: nothing moves any more.
    @JavascriptInterface
    fun transfer(title: String, text: String, pct: Int) = TransferService.show(context, title, text, pct)
    @JavascriptInterface
    fun transferEnd() = TransferService.stop(context)
    @JavascriptInterface
    fun fileDone(title: String, name: String) { if (!MainActivity.onScreen) notifications.fileDone(title, name) }
    // Copies a finished one into the phone's Downloads; "" or false = it didn't work.
    @JavascriptInterface
    fun saveStart(name: String, mime: String): String = Saver.start(context, name, mime)
    @JavascriptInterface
    fun saveChunk(id: String, b64: String): Boolean = Saver.chunk(context, id, b64)
    @JavascriptInterface
    fun saveEnd(id: String, open: Boolean): Boolean = Saver.end(context, id, open)

    // ---- notifications, as the page sees them ----
    @JavascriptInterface
    fun hasPush(): Boolean = FcmService.hasPush

    // This chat was read.
    @JavascriptInterface
    fun clear(room: String) { notifications.clear(room); notifications.cancelTag("missed:$room") }

    // {"on": notifications allowed, "full": the call screen may cover the lock screen}
    @JavascriptInterface
    fun notifState(): String {
        val on = androidx.core.app.NotificationManagerCompat.from(context).areNotificationsEnabled()
        val full = Build.VERSION.SDK_INT < 34 || context.getSystemService(android.app.NotificationManager::class.java).canUseFullScreenIntent()
        return "{\"on\":$on,\"full\":$full}"
    }

    @JavascriptInterface
    fun openNotifSettings(what: String) {
        val pkg = context.packageName
        val i = if (what == "full" && Build.VERSION.SDK_INT >= 34)
            Intent(android.provider.Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, android.net.Uri.parse("package:$pkg"))
        else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
            Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, pkg)
        else Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, android.net.Uri.parse("package:$pkg"))
        runCatching { context.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    }

    // Call started/ended → run a foreground service so the call survives leaving the app.
    @JavascriptInterface
    fun callStarted(title: String, sub: String) {
        MainActivity.setCallActive(true)
        notifications.cancelIncoming()
        ConnectionService.stop(context) // CallService keeps the process alive during the call
        CallService.start(context, title, sub)
    }

    // The page keeps the "on a call" notification current: who's in the call, mic on/off, when it began.
    @JavascriptInterface
    fun callUpdate(title: String, sub: String, micOn: Boolean, startMs: Long, room: String) {
        if (!MainActivity.isCallActive()) return
        MainActivity.setMic(micOn)
        CallService.update(context, title, sub, micOn, startMs, room)
    }

    // Something to be seen once is open: no screenshots, no recording, and an empty card among the recent apps.
    @JavascriptInterface
    fun secure(on: Boolean) = MainActivity.setSecure(on)

    // Which shape the little call window should have: that of the picture in it.
    @JavascriptInterface
    fun callShape(w: Int, h: Int) = MainActivity.setShape(w, h)

    @JavascriptInterface
    fun callEnded() {
        MainActivity.setCallActive(false)
        CallService.stop(context)
        if (keepAliveWanted) ConnectionService.start(context) // resume background mode
    }

    // Route call audio to the loudspeaker or the earpiece. Mobile browsers don't
    // implement setSinkId, so this native hop is the only way to switch output.
    @JavascriptInterface
    fun setSpeaker(on: Boolean) {
        val am = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return
        try {
            am.mode = AudioManager.MODE_IN_COMMUNICATION
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                // isSpeakerphoneOn is deprecated on 31+; pick the device explicitly.
                val target = if (on) AudioDeviceInfo.TYPE_BUILTIN_SPEAKER else AudioDeviceInfo.TYPE_BUILTIN_EARPIECE
                val device = am.availableCommunicationDevices.firstOrNull { it.type == target }
                if (device != null) am.setCommunicationDevice(device) else am.clearCommunicationDevice()
            } else {
                @Suppress("DEPRECATION")
                am.isSpeakerphoneOn = on
            }
        } catch (_: Exception) { /* never let audio routing crash the call */ }
    }

    @JavascriptInterface
    fun friendRequest(login: String, name: String) {
        if (FcmService.hasPush) return   // the server's push says it, with the real name
        notifications.friendRequest(login, if (name.isNotBlank()) name else login)
    }

    // ---- your own sounds, heard with the app closed too (Sounds.kt) ----
    // {"ringtone": when the one here was made, "message": …}; 0 = the usual sound
    @JavascriptInterface
    fun soundState(): String = if (Build.VERSION.SDK_INT < 29) "" else Sounds.SLOTS.joinToString(",", "{", "}") { "\"$it\":${Sounds.stamp(context, it)}" }
    @JavascriptInterface
    fun soundChunk(slot: String, first: Boolean, b64: String): Boolean = Sounds.chunk(context, slot, first, b64)
    @JavascriptInterface
    fun soundSave(slot: String, name: String, at: String): Boolean = Sounds.save(context, slot, name, at.toLongOrNull() ?: 0L)
    @JavascriptInterface
    fun soundClear(slot: String) = Sounds.clear(context, slot)

    // What another app shared into this one (ShareIn.kt).
    @JavascriptInterface
    fun sharedTake(): String = ShareIn.take(context)

    @JavascriptInterface
    fun sharedRead(i: Int): String = ShareIn.read(context, i)
}
