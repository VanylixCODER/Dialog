package xyz.dialogmsg.app

import android.app.Activity
import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import java.lang.ref.WeakReference

/**
 * Full-screen incoming-call screen that shows over the lock screen (Telegram-style).
 * It has no sound of its own: the notification behind it rings (NotificationHelper).
 */
class IncomingCallActivity : Activity() {

    companion object {
        const val EXTRA_ROOM = "room"
        const val EXTRA_NAME = "name"
        const val EXTRA_GROUP = "group"
        const val EXTRA_LINK = "link"
        private var current: WeakReference<IncomingCallActivity>? = null
        // Called when the call is answered elsewhere / cancelled.
        fun dismiss(room: String = "") {
            current?.get()?.let { a -> if (room.isBlank() || a.room == room) a.runOnUiThread { runCatching { a.finish() } } }
        }
    }

    private val room get() = intent.getStringExtra(EXTRA_ROOM) ?: ""

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        current = WeakReference(this)
        showOverLockScreen()

        // The notification stops ringing by itself after this long; so does this screen.
        window.decorView.postDelayed({ finish() }, NotificationHelper.RING_MS)

        val name = intent.getStringExtra(EXTRA_NAME)?.takeIf { it.isNotBlank() } ?: getString(R.string.incoming_call)
        val isGroup = intent.getBooleanExtra(EXTRA_GROUP, false)

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setBackgroundColor(Color.parseColor("#0e1210"))
            setPadding(dp(28), dp(72), dp(28), dp(48))
        }

        val caller = TextView(this).apply {
            text = name
            setTextColor(Color.WHITE)
            textSize = 32f
            typeface = android.graphics.Typeface.create("sans-serif-medium", android.graphics.Typeface.NORMAL)
            gravity = Gravity.CENTER
            setPadding(0, dp(18), 0, 0)
        }
        val avatar = TextView(this).apply {
            text = name.trim().take(1).uppercase()
            setTextColor(Color.parseColor("#00ff5a"))
            textSize = 44f
            gravity = Gravity.CENTER
            background = GradientDrawable().apply { cornerRadius = dp(28).toFloat(); setColor(Color.parseColor("#111614")); setStroke(dp(1), Color.parseColor("#00ff5a")) }
            layoutParams = LinearLayout.LayoutParams(dp(112), dp(112))
        }
        val sub = TextView(this).apply {
            text = getString(if (isGroup) R.string.incoming_group else R.string.incoming_call)
            setTextColor(Color.parseColor("#98a29c"))
            textSize = 15f
            gravity = Gravity.CENTER
            setPadding(0, dp(8), 0, 0)
        }
        val brand = TextView(this).apply {
            text = "DIALOG"
            setTextColor(Color.parseColor("#5d6a63"))
            textSize = 12f
            typeface = android.graphics.Typeface.MONOSPACE
            letterSpacing = 0.3f
            gravity = Gravity.CENTER
            setPadding(0, dp(10), 0, dp(40))
        }

        val spacer = View(this).apply { layoutParams = LinearLayout.LayoutParams(0, 0, 1f) }

        val buttons = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
        }
        buttons.addView(actionButton(getString(R.string.decline), "#ff5252", outline = true) { onDecline() })
        buttons.addView(actionButton(getString(R.string.answer), "#00ff5a", outline = true) { onAnswer() })

        val dnd = actionButton(getString(R.string.decline_dnd), "#3a443e", outline = true) { onDeclineDnd() }.apply {
            setTextColor(Color.parseColor("#98a29c"))
            val lp = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(52))
            lp.topMargin = dp(16); lp.leftMargin = dp(8); lp.rightMargin = dp(8)
            layoutParams = lp
        }

        root.addView(brand)
        root.addView(spacer)
        root.addView(avatar)
        root.addView(caller)
        root.addView(sub)
        val spacer2 = View(this).apply { layoutParams = LinearLayout.LayoutParams(0, 0, 1f) }
        root.addView(spacer2)
        root.addView(buttons)
        root.addView(dnd)
        setContentView(root)
    }

    private fun actionButton(label: String, colorHex: String, outline: Boolean = false, onClick: () -> Unit): Button {
        val b = Button(this)
        b.text = label
        b.isAllCaps = false
        b.textSize = 15f
        b.setTextColor(if (outline) Color.parseColor(colorHex) else Color.WHITE)
        val bg = GradientDrawable().apply {
            cornerRadius = dp(10).toFloat()
            if (outline) { setColor(Color.parseColor("#111614")); setStroke(dp(1), Color.parseColor(colorHex)) } else setColor(Color.parseColor(colorHex))
        }
        b.background = bg
        val lp = LinearLayout.LayoutParams(0, dp(56), 1f)
        lp.leftMargin = dp(8); lp.rightMargin = dp(8)
        b.layoutParams = lp
        b.setOnClickListener { onClick() }
        return b
    }

    private fun onAnswer() {
        // The app joins that exact call, whether the page is running or has to start first.
        runCatching {
            startActivity(Intent(this, MainActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                putExtra("callRoom", room)
                putExtra("link", intent.getStringExtra(EXTRA_LINK) ?: "")
            })
        }
        NotificationHelper(this).cancelIncoming(room)
        finish()
    }

    private fun onDecline() {
        sendBroadcast(Intent(this, CallActionReceiver::class.java).setAction(CallActionReceiver.ACTION_CALL_DECLINE).putExtra("arg", room))
        finish()
    }

    private fun onDeclineDnd() {
        MainActivity.evalJs("window.__dialogCall && window.__dialogCall.declineDnd()")
        onDecline()
    }

    private fun showOverLockScreen() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
            (getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager)?.requestDismissKeyguard(this, null)
        } else {
            @Suppress("DEPRECATION")
            window.addFlags(
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
                    WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON or
                    WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
            )
        }
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()
}
