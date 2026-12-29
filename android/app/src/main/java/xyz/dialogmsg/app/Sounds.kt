package xyz.dialogmsg.app

import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import java.io.File

/**
 * The person's own ringtone and message sound (Settings, Sound & calls), so they are heard with the app closed too.
 * The system plays notification sounds itself and has to be able to read them, so they go into the phone's Ringtones
 * and Notifications folders. That needs no permission from Android 10 on; older phones keep the usual sounds.
 * A channel's sound can't be changed afterwards, so each new sound gets a channel of its own.
 */
object Sounds {
    val SLOTS = listOf("ringtone", "message")
    private fun prefs(ctx: Context) = ctx.getSharedPreferences("sounds", Context.MODE_PRIVATE)
    private fun part(ctx: Context, slot: String) = File(ctx.cacheDir, "sound-$slot")

    /** When the page's sound for this slot was made, or 0: how the page sees what is missing here. */
    fun stamp(ctx: Context, slot: String): Long = prefs(ctx).getLong("$slot-at", 0L)
    fun uri(ctx: Context, slot: String): Uri? = prefs(ctx).getString("$slot-uri", null)?.let { Uri.parse(it) }?.takeIf { u ->
        runCatching { ctx.contentResolver.openAssetFileDescriptor(u, "r")?.use { true } }.getOrNull() == true   // deleted by hand: the usual one
    }

    /** A piece of the WAV file; the first one starts it anew. */
    @Synchronized fun chunk(ctx: Context, slot: String, first: Boolean, b64: String): Boolean = slot in SLOTS && Build.VERSION.SDK_INT >= 29 && runCatching {
        val f = part(ctx, slot); if (first) f.delete(); if (f.length() < 20_000_000) f.appendBytes(Base64.decode(b64, Base64.DEFAULT)) else error("too big")
    }.isSuccess

    @Synchronized fun save(ctx: Context, slot: String, name: String, at: Long): Boolean {
        val f = part(ctx, slot); if (slot !in SLOTS || Build.VERSION.SDK_INT < 29 || f.length() == 0L) return false
        var made: Uri? = null
        return try {
            val ring = slot == "ringtone"; val v = ContentValues().apply {
                put(MediaStore.MediaColumns.DISPLAY_NAME, "Dialog " + name.replace(Regex("[\\\\/:*?\"<>|\\p{Cntrl}]"), "_").take(60) + " $at.wav")
                put(MediaStore.MediaColumns.TITLE, name.take(60).ifBlank { "Dialog" }); put(MediaStore.MediaColumns.MIME_TYPE, "audio/x-wav")
                put(MediaStore.MediaColumns.RELATIVE_PATH, (if (ring) Environment.DIRECTORY_RINGTONES else Environment.DIRECTORY_NOTIFICATIONS) + "/Dialog")
                put(MediaStore.Audio.AudioColumns.IS_RINGTONE, ring); put(MediaStore.Audio.AudioColumns.IS_NOTIFICATION, !ring); put(MediaStore.MediaColumns.IS_PENDING, 1)
            }
            val u = ctx.contentResolver.insert(MediaStore.Audio.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), v)!!; made = u
            ctx.contentResolver.openOutputStream(u)!!.use { o -> f.inputStream().use { it.copyTo(o) } }
            ctx.contentResolver.update(u, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
            forget(ctx, slot); prefs(ctx).edit().putString("$slot-uri", u.toString()).putLong("$slot-at", at).commit(); f.delete()
            NotificationHelper(ctx); true
        } catch (_: Exception) { made?.let { runCatching { ctx.contentResolver.delete(it, null, null) } }; f.delete(); false }
    }

    @Synchronized fun clear(ctx: Context, slot: String) { if (slot in SLOTS && stamp(ctx, slot) != 0L) { forget(ctx, slot); prefs(ctx).edit().remove("$slot-uri").remove("$slot-at").commit(); NotificationHelper(ctx) } }
    private fun forget(ctx: Context, slot: String) { prefs(ctx).getString("$slot-uri", null)?.let { runCatching { ctx.contentResolver.delete(Uri.parse(it), null, null) } } }
}
