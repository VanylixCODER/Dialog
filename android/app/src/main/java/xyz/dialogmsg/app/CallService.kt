package xyz.dialogmsg.app

import android.Manifest
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.content.ContextCompat

/**
 * Foreground service that runs for the duration of a call so the app process (and its
 * WebRTC/socket connection) stays alive when the user leaves the app. Shows an ongoing
 * "On a call" notification with Mute / End actions.
 */
class CallService : Service() {

    companion object {
        const val ONGOING_ID = 4002

        @Volatile private var running = false
        private fun has(ctx: Context, p: String) = ContextCompat.checkSelfPermission(ctx, p) == PackageManager.PERMISSION_GRANTED
        // Android refuses a service type whose permission is missing, and then the call would drop
        // as soon as the app leaves the screen.
        private fun types(ctx: Context): Int {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return 0
            return (if (has(ctx, Manifest.permission.RECORD_AUDIO)) ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE else 0) or
                (if (has(ctx, Manifest.permission.CAMERA)) ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA else 0)
        }

        fun start(ctx: Context, title: String, sub: String) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && types(ctx) == 0) return
            val i = Intent(ctx, CallService::class.java).putExtra("title", title).putExtra("sub", sub)
            runCatching { ContextCompat.startForegroundService(ctx, i) }
        }

        // Refresh the notification (participants, mic state, timer). Not a new start: Android forbids
        // starting services from the background, which is where a call often is.
        fun update(ctx: Context, title: String, sub: String, micOn: Boolean, startMs: Long, room: String) {
            if (!running) return
            val h = NotificationHelper(ctx)
            h.updateOngoing(h.buildOngoingCall(title, sub, micOn, startMs, room))
        }

        fun stop(ctx: Context) { running = false; ctx.stopService(Intent(ctx, CallService::class.java)) }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val notif = NotificationHelper(this).buildOngoingCall(intent?.getStringExtra("title") ?: "", intent?.getStringExtra("sub") ?: "")
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) startForeground(ONGOING_ID, notif, types(this)) else startForeground(ONGOING_ID, notif)
            running = true
        } catch (_: Exception) { stopSelf() }
        return START_NOT_STICKY   // a call doesn't survive its process, so neither may its notification
    }

    override fun onDestroy() { running = false; super.onDestroy() }
}
