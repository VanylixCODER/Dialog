package xyz.dialogmsg.app

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager

/**
 * Big files go from device to device inside the page, so they last only as long as this process. While
 * one is on its way this service keeps the process awake, with a notification that shows the name, how much
 * is done and a progress bar. The page says what to show (Android.transfer) and when it is over.
 */
class TransferService : Service() {
    private var wake: PowerManager.WakeLock? = null

    companion object {
        const val ID = 4004
        @Volatile var running = false; private set
        @Volatile private var title = ""
        @Volatile private var text = ""
        @Volatile private var pct = -1

        /** Starts it, or changes what it says. Android lets it start only while the app is on screen. */
        fun show(ctx: Context, title: String, text: String, pct: Int) {
            this.title = title; this.text = text; this.pct = pct
            if (running) NotificationHelper(ctx).updateTransfer(title, text, pct)
            else runCatching {
                val i = Intent(ctx, TransferService::class.java)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) ctx.startForegroundService(i) else ctx.startService(i)
            }
        }
        fun stop(ctx: Context) { ctx.stopService(Intent(ctx, TransferService::class.java)) }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val n = NotificationHelper(this).buildTransfer(title, text, pct)
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) startForeground(ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC) else startForeground(ID, n)
        } catch (_: Exception) { stopSelf(); return START_NOT_STICKY }
        running = true
        if (wake == null) wake = runCatching {
            (getSystemService(Context.POWER_SERVICE) as PowerManager).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "dialog:transfer").apply { setReferenceCounted(false); acquire(12 * 3600_000L) }
        }.getOrNull()
        return START_NOT_STICKY
    }

    // Android 15 allows six hours a day. The page picks the download up again when the app is opened.
    override fun onTimeout(startId: Int, fgsType: Int) { stopSelf() }

    override fun onDestroy() {
        running = false
        runCatching { if (wake?.isHeld == true) wake?.release() }; wake = null
        super.onDestroy()
    }
}
