package xyz.dialogmsg.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.media.AudioAttributes
import android.os.Build
import android.provider.Settings
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.app.RemoteInput
import androidx.core.graphics.drawable.IconCompat

/**
 * Every notification of the app. One per chat (tag = the chat's room key), with its messages inside;
 * it goes away when the chat is read on any device. A ringing call is a notification too: the
 * system plays the ringtone for as long as it is up, so it rings with the app closed and obeys the
 * phone's silent and do-not-disturb modes by itself.
 */
class NotificationHelper(private val context: Context) {

    private val manager = NotificationManagerCompat.from(context)
    private val system = context.getSystemService(NotificationManager::class.java)

    companion object {
        const val CHANNEL_MESSAGES = "messages"
        const val CHANNEL_CALLS = "calls"
        const val CHANNEL_RING = "ringing"
        const val CHANNEL_SOCIAL = "social"
        const val CHANNEL_BG = "background"
        const val CHANNEL_FILES = "files"
        private const val FILE_DONE_ID = 4005
        const val KEY_REPLY = "key_reply"
        const val INCOMING_ID = 4001
        const val RING_MS = 50_000L
        private const val CHAT_ID = 1
        private const val SUMMARY_ID = 2
        private const val GROUP = "chats"
        private val BUZZ = longArrayOf(0, 700, 900)
    }

    // The person's own sound (Sounds.kt) has a channel of its own, named after the moment it was made; "" = the usual one.
    // Looked up each time: it can change while this object lives.
    private val ringChannel get() = CHANNEL_RING + own("ringtone")
    private val messageChannel get() = CHANNEL_MESSAGES + own("message")
    private fun own(slot: String) = Sounds.stamp(context, slot).let { if (it == 0L || Sounds.uri(context, slot) == null) "" else "-$it" }

    private fun s(id: Int, vararg a: Any) = context.getString(id, *a)

    init {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val ring = ringChannel; val message = messageChannel
            fun channel(id: String, name: Int, importance: Int, more: NotificationChannel.() -> Unit = {}) =
                system.createNotificationChannel(NotificationChannel(id, s(name), importance).apply(more))
            // Sounds that are no longer in use, and the usual channel while there is one of your own.
            system.notificationChannels.map { it.id }.filter { (it.startsWith(CHANNEL_RING) && it != ring) || (it.startsWith(CHANNEL_MESSAGES) && it != message) }.forEach { system.deleteNotificationChannel(it) }
            channel(message, R.string.messages, NotificationManager.IMPORTANCE_HIGH) {
                if (message != CHANNEL_MESSAGES) setSound(Sounds.uri(context, "message"), AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
            }
            channel(CHANNEL_CALLS, R.string.calls, NotificationManager.IMPORTANCE_HIGH) { setSound(null, null) }
            channel(ring, R.string.ringing, NotificationManager.IMPORTANCE_HIGH) {
                setSound(if (ring != CHANNEL_RING) Sounds.uri(context, "ringtone") else Settings.System.DEFAULT_RINGTONE_URI, AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
                enableVibration(true); vibrationPattern = BUZZ
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            }
            channel(CHANNEL_SOCIAL, R.string.requests, NotificationManager.IMPORTANCE_HIGH)
            channel(CHANNEL_FILES, R.string.downloads, NotificationManager.IMPORTANCE_LOW) { setShowBadge(false); setSound(null, null) }
            // Silent, low-key channel for the "running in background" ongoing notice.
            channel(CHANNEL_BG, R.string.background, NotificationManager.IMPORTANCE_MIN) {
                setShowBadge(false); setSound(null, null); lockscreenVisibility = Notification.VISIBILITY_SECRET
            }
        }
    }

    // ---- where a tap goes ----
    private fun open(room: String, link: String, answer: Boolean = false): PendingIntent {
        val i = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(if (answer) "callRoom" else "chatId", room)
            putExtra("link", link)
        }
        return PendingIntent.getActivity(context, ("$answer$room|$link").hashCode(), i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    private fun action(action: String, arg: String, mutable: Boolean = false): PendingIntent {
        val i = Intent(context, CallActionReceiver::class.java).apply { this.action = action; putExtra("arg", arg) }
        val kind = if (mutable && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else PendingIntent.FLAG_IMMUTABLE
        return PendingIntent.getBroadcast(context, (action + arg).hashCode(), i, PendingIntent.FLAG_UPDATE_CURRENT or kind)
    }

    private fun showing(tag: String, id: Int): Notification? =
        try { system.activeNotifications.firstOrNull { it.tag == tag && it.id == id }?.notification } catch (_: Exception) { null }

    private fun person(name: String, icon: Bitmap?) = Person.Builder().setName(name.ifBlank { "Dialog" }).setKey(name)
        .apply { if (icon != null) setIcon(IconCompat.createWithBitmap(icon)) }.build()

    // ---- messages ----
    /** A message. `sender` and `group` come from the server; `title` is the fallback for old ones. */
    fun show(title: String, body: String, room: String, icon: Bitmap? = null, link: String = "", sender: String = "", group: String = "") {
        val who = person(sender.ifBlank { title }, icon)
        val old = showing(room, CHAT_ID)
        val style = (old?.let { NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(it) }
            ?: NotificationCompat.MessagingStyle(Person.Builder().setName(s(R.string.you)).build()))
        if (group.isNotBlank()) { style.setConversationTitle(group); style.setGroupConversation(true) }
        style.addMessage(body, System.currentTimeMillis(), who)
        post(room, link, style, icon, quiet = false)
    }

    private fun post(room: String, link: String, style: NotificationCompat.MessagingStyle, icon: Bitmap?, quiet: Boolean) {
        val b = NotificationCompat.Builder(context, messageChannel)
            .setSmallIcon(R.drawable.ic_notification)
            .setStyle(style)
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setDefaults(if (quiet) 0 else NotificationCompat.DEFAULT_ALL)
            .setSilent(quiet)
            .setGroup(GROUP)
            .setContentIntent(open(room, link))
        if (icon != null) b.setLargeIcon(icon)
        if (room.isNotBlank()) {
            b.addAction(
                NotificationCompat.Action.Builder(R.drawable.ic_notification, s(R.string.reply), action(CallActionReceiver.ACTION_REPLY, room, mutable = true))
                    .addRemoteInput(RemoteInput.Builder(KEY_REPLY).setLabel(s(R.string.reply)).build())
                    .setAllowGeneratedReplies(true).setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY).build()
            )
            b.addAction(
                NotificationCompat.Action.Builder(R.drawable.ic_notification, s(R.string.mark_read), action(CallActionReceiver.ACTION_READ, room))
                    .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_MARK_AS_READ).setShowsUserInterface(false).build()
            )
            b.addAction(R.drawable.ic_notification, s(R.string.mute_chat), action(CallActionReceiver.ACTION_SILENT, room))
        }
        notify(room, CHAT_ID, b.build())
        // Several chats fold under one header.
        notify("", SUMMARY_ID, NotificationCompat.Builder(context, messageChannel)
            .setSmallIcon(R.drawable.ic_notification).setGroup(GROUP).setGroupSummary(true)
            .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN).setAutoCancel(true)
            .setContentIntent(open("", "")).build())
    }

    /** A reply that could not be sent stays visible, so it isn't lost. */
    fun replyFailed(room: String, text: String) {
        val style = showing(room, CHAT_ID)?.let { NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(it) }
            ?: NotificationCompat.MessagingStyle(Person.Builder().setName(s(R.string.you)).build())
        style.addMessage(s(R.string.not_sent, text), System.currentTimeMillis(), null as Person?)
        post(room, "", style, null, quiet = true)
    }

    /** The chat was read (here or on another device). */
    fun clear(room: String) {
        manager.cancel(room, CHAT_ID)
        // The header doesn't leave by itself when its last chat does.
        try { if (system.activeNotifications.none { it.id == CHAT_ID && it.tag != room }) manager.cancel("", SUMMARY_ID) } catch (_: Exception) {}
    }

    // ---- requests, answers to feedback, missed calls ----
    fun note(title: String, body: String, tag: String, icon: Bitmap?, link: String, friend: String = "") {
        val b = NotificationCompat.Builder(context, CHANNEL_SOCIAL)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(title.ifBlank { "Dialog" }).setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setAutoCancel(true).setPriority(NotificationCompat.PRIORITY_HIGH)
            .setContentIntent(open("", link))
        if (icon != null) b.setLargeIcon(icon)
        if (friend.isNotBlank()) {
            b.addAction(R.drawable.ic_notification, s(R.string.accept), action(CallActionReceiver.ACTION_FRIEND_ACCEPT, friend))
            b.addAction(R.drawable.ic_notification, s(R.string.decline), action(CallActionReceiver.ACTION_FRIEND_DECLINE, friend))
        }
        notify(tag, CHAT_ID, b.build())
    }
    fun friendRequest(login: String, name: String, icon: Bitmap? = null, link: String = "/go/people/requests") =
        note(name, s(R.string.friend_request, name), "fr:$login", icon, link, login)
    fun cancelTag(tag: String) = manager.cancel(tag, CHAT_ID)

    // ---- calls ----
    /** Rings until answered, declined, cancelled, or RING_MS pass. The same call never restarts it. */
    fun showIncomingCall(room: String, name: String, isGroup: Boolean, icon: Bitmap? = null, link: String = "") {
        if (MainActivity.isCallActive() || showing(room, INCOMING_ID) != null) return
        val full = Intent(context, IncomingCallActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            putExtra(IncomingCallActivity.EXTRA_ROOM, room)
            putExtra(IncomingCallActivity.EXTRA_NAME, name)
            putExtra(IncomingCallActivity.EXTRA_GROUP, isGroup)
            putExtra(IncomingCallActivity.EXTRA_LINK, link)
        }
        val fullPi = PendingIntent.getActivity(context, INCOMING_ID, full, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        // Opening the app from "Answer" has to be an activity intent: since Android 12 a button that
        // goes through a receiver is not allowed to open anything.
        val answer = open(room, link, answer = true)
        val decline = action(CallActionReceiver.ACTION_CALL_DECLINE, room)
        fun build(callStyle: Boolean): Notification {
            val b = NotificationCompat.Builder(context, ringChannel)
                .setSmallIcon(R.drawable.ic_notification)
                .setContentTitle(name).setContentText(s(if (isGroup) R.string.incoming_group else R.string.incoming_call))
                .setPriority(NotificationCompat.PRIORITY_MAX).setCategory(NotificationCompat.CATEGORY_CALL)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setOngoing(true).setAutoCancel(false).setTimeoutAfter(RING_MS)
                .setFullScreenIntent(fullPi, true).setContentIntent(fullPi)
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
                @Suppress("DEPRECATION")
                b.setSound(Settings.System.DEFAULT_RINGTONE_URI, android.media.AudioManager.STREAM_RING).setVibrate(BUZZ)
            }
            if (icon != null) b.setLargeIcon(icon)
            if (callStyle) b.setStyle(NotificationCompat.CallStyle.forIncomingCall(person(name, icon), decline, answer))
            else {
                b.addAction(R.drawable.ic_notification, s(R.string.answer), answer)
                b.addAction(R.drawable.ic_notification, s(R.string.decline), decline)
            }
            return b.build().apply { flags = flags or Notification.FLAG_INSISTENT }   // ring on, not once
        }
        try { manager.notify(room, INCOMING_ID, build(true)) }
        catch (_: SecurityException) { }
        catch (_: Exception) { notify(room, INCOMING_ID, build(false)) }
    }

    /** Stop ringing: one call, or whatever rings. */
    fun cancelIncoming(room: String = "") {
        if (room.isNotBlank()) manager.cancel(room, INCOMING_ID)
        else try { system.activeNotifications.filter { it.id == INCOMING_ID }.forEach { manager.cancel(it.tag, it.id) } } catch (_: Exception) {}
        IncomingCallActivity.dismiss(room)
    }

    // Ongoing "On a call" notification used by CallService (Mute / End actions).
    // Title = who is in the call, a live timer (chronometer), a Mute/Unmute toggle and End.
    fun buildOngoingCall(title: String, sub: String, micOn: Boolean = true, startMs: Long = 0L, room: String = ""): Notification {
        val b = NotificationCompat.Builder(context, CHANNEL_CALLS)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(title.ifBlank { s(R.string.on_call) })
            .setContentText(sub.ifBlank { s(R.string.back_to_call) })
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setOngoing(true).setOnlyAlertOnce(true)
            .setContentIntent(open("", ""))
            .addAction(R.drawable.ic_notification, s(if (micOn) R.string.mute else R.string.unmute), action(CallActionReceiver.ACTION_CALL_MUTE, room))
            .addAction(R.drawable.ic_notification, s(R.string.end_call), action(CallActionReceiver.ACTION_CALL_END, room))
        if (startMs > 0L) b.setWhen(startMs).setShowWhen(true).setUsesChronometer(true)
        return b.build()
    }
    fun updateOngoing(n: Notification) = notify(null, CallService.ONGOING_ID, n)

    // Ongoing, minimal "running in background" notification for ConnectionService.
    fun buildOngoingConnection(): Notification =
        NotificationCompat.Builder(context, CHANNEL_BG)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle("Dialog").setContentText(s(R.string.staying))
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .setOngoing(true).setShowWhen(false)
            .setContentIntent(open("", ""))
            .build()

    // ---- files on their way (TransferService) ----
    fun buildTransfer(title: String, text: String, pct: Int): Notification =
        NotificationCompat.Builder(context, CHANNEL_FILES)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle(title.ifBlank { s(R.string.downloads) }).setContentText(text)
            .setProgress(100, pct.coerceIn(0, 100), pct < 0)
            .setPriority(NotificationCompat.PRIORITY_LOW).setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .setOngoing(true).setOnlyAlertOnce(true).setShowWhen(false)
            .setContentIntent(open("", "/go/downloads"))
            .build()
    fun updateTransfer(title: String, text: String, pct: Int) = notify(null, TransferService.ID, buildTransfer(title, text, pct))
    fun fileDone(title: String, name: String) = notify("file:$name", FILE_DONE_ID,
        NotificationCompat.Builder(context, CHANNEL_FILES)
            .setSmallIcon(android.R.drawable.stat_sys_download_done).setContentTitle(title).setContentText(name)
            .setAutoCancel(true).setContentIntent(open("", "/go/downloads")).build())

    private fun notify(tag: String?, id: Int, n: Notification) {
        try { manager.notify(tag, id, n) } catch (_: SecurityException) { /* notifications are off */ }
    }
}
