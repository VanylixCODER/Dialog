package xyz.dialogmsg.app

import android.content.Context
import android.graphics.ImageDecoder
import android.graphics.drawable.AnimatedImageDrawable
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.View
import xyz.dialogmsg.app.databinding.LoaderBinding

/**
 * The start screen: the turning logo, one honest line, and without a connection a button to go in anyway.
 * OFFLINE and NO_ANSWER stay until something changes; NOTHING_KEPT is what the button leads to when offline
 * mode was never turned on.
 */
class BootLoader(private val b: LoaderBinding, private val ctx: Context, private val openAnyway: () -> Unit) {

    enum class Status { STARTING, OFFLINE, OPENING, NOTHING_KEPT, NO_ANSWER }

    private val handler = Handler(Looper.getMainLooper())
    private var status = Status.STARTING
    private var dots = 0

    // Invisible dots keep their place, so the line doesn't move while they appear.
    private val tick = object : Runnable {
        override fun run() {
            dots = (dots + 1) % 4
            b.dots.text = if (waiting()) "" else ".".repeat(dots)
            handler.postDelayed(this, 420)
        }
    }

    fun start() { b.anyway.setOnClickListener { openAnyway() }; loadLogo(); render(); handler.post(tick) }
    fun stop() { handler.removeCallbacks(tick); stopLogo() }

    fun setStatus(s: Status) { if (s != status) { status = s; render() } }

    private fun waiting() = status != Status.STARTING && status != Status.OPENING

    private fun render() {
        b.statusText.setText(when (status) {
            Status.STARTING -> R.string.starting
            Status.OPENING -> R.string.opening_offline
            Status.NO_ANSWER -> R.string.no_answer
            else -> R.string.no_internet
        })
        b.statusText.setTextColor(if (waiting()) 0xFFFF7A6B.toInt() else 0xFFE6F4EC.toInt())
        if (waiting()) b.dots.text = ""
        // Invisible, not gone: the logo doesn't jump when they appear.
        b.hint.visibility = if (waiting()) View.VISIBLE else View.INVISIBLE
        b.hint.setText(if (status == Status.NOTHING_KEPT) R.string.nothing_kept else R.string.offline_hint)
        b.anyway.visibility = if (waiting()) View.VISIBLE else View.INVISIBLE
        b.anyway.setText(if (status == Status.OFFLINE) R.string.open_anyway else R.string.try_again)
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
