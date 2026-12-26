package xyz.dialogmsg.app

import android.content.Context
import android.graphics.ImageDecoder
import android.graphics.drawable.AnimatedImageDrawable
import android.os.Build
import android.os.Handler
import android.os.Looper
import xyz.dialogmsg.app.databinding.LoaderBinding

/** The start screen: the turning logo and one honest line, "Starting Dialog" or "No internet connection". */
class BootLoader(private val b: LoaderBinding, private val ctx: Context) {

    enum class Status { CONNECTING, AUTHENTICATING, ONLINE, OFFLINE }

    private val handler = Handler(Looper.getMainLooper())
    private var offline = false
    private var dots = 0

    // Invisible dots keep their place, so the line doesn't move while they appear.
    private val tick = object : Runnable {
        override fun run() {
            dots = (dots + 1) % 4
            b.dots.text = if (offline) "" else ".".repeat(dots)
            handler.postDelayed(this, 420)
        }
    }

    fun start() { loadLogo(); render(); handler.post(tick) }
    fun stop() { handler.removeCallbacks(tick); stopLogo() }

    fun setStatus(s: Status) { offline = s == Status.OFFLINE; render() }

    private fun render() {
        b.statusText.setText(if (offline) R.string.no_internet else R.string.starting)
        b.statusText.setTextColor(if (offline) 0xFFFF7A6B.toInt() else 0xFFE6F4EC.toInt())
    }

    /** ImageDecoder plays the GIF on Android 9 and later; before that it is a still picture. */
    private fun loadLogo() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                val d = ImageDecoder.decodeDrawable(ImageDecoder.createSource(ctx.resources, R.drawable.boot_logo))
                b.logo.setImageDrawable(d)
                (d as? AnimatedImageDrawable)?.start()
            } else {
                b.logo.setImageResource(R.drawable.boot_logo)
            }
        } catch (_: Throwable) {
            b.logo.setImageResource(R.drawable.dialog_logo)
        }
    }

    private fun stopLogo() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) (b.logo.drawable as? AnimatedImageDrawable)?.stop()
    }
}
