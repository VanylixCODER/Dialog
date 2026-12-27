package xyz.dialogmsg.app

import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.webkit.MimeTypeMap
import androidx.core.content.FileProvider
import java.io.File
import java.io.OutputStream
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/** Writes a file the page has into the phone's Downloads/Dialog folder, piece by piece, and opens it. */
object Saver {
    private class Open(val uri: Uri, val out: OutputStream, val mime: String, val file: File?)
    private val open = ConcurrentHashMap<String, Open>()

    private fun type(name: String, mime: String): String {
        val ext = name.substringAfterLast('.', "").lowercase()
        return mime.ifBlank { MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: "application/octet-stream" }
    }

    fun start(ctx: Context, name: String, mime: String): String = try {
        val clean = name.replace(Regex("[\\\\/:*?\"<>|\\p{Cntrl}]"), "_").trimStart('.').take(150).ifBlank { "file" }
        val t = type(clean, mime); val id = UUID.randomUUID().toString()
        if (Build.VERSION.SDK_INT >= 29) {
            val v = ContentValues().apply {
                put(MediaStore.MediaColumns.DISPLAY_NAME, clean); put(MediaStore.MediaColumns.MIME_TYPE, t)
                put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Dialog"); put(MediaStore.MediaColumns.IS_PENDING, 1)
            }
            val uri = ctx.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v)!!
            open[id] = Open(uri, ctx.contentResolver.openOutputStream(uri)!!, t, null)
        } else {
            // Before Android 10 the shared folder needs a permission of its own; the app's folder doesn't.
            val dir = File(ctx.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "").apply { mkdirs() }
            val f = File(dir, clean); open[id] = Open(FileProvider.getUriForFile(ctx, ctx.packageName + ".files", f), f.outputStream(), t, f)
        }
        id
    } catch (_: Exception) { "" }

    fun chunk(ctx: Context, id: String, b64: String): Boolean {
        val o = open[id] ?: return false
        return try { o.out.write(Base64.decode(b64, Base64.DEFAULT)); true } catch (_: Exception) {
            open.remove(id); runCatching { o.out.close() }; runCatching { if (o.file != null) o.file.delete() else ctx.contentResolver.delete(o.uri, null, null) }; false
        }
    }

    fun end(ctx: Context, id: String, show: Boolean): Boolean {
        val o = open.remove(id) ?: return false
        return try {
            o.out.close()
            if (o.file == null) ctx.contentResolver.update(o.uri, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
            if (show) view(ctx, o.uri, o.mime); true
        } catch (_: Exception) { false }
    }

    private fun view(ctx: Context, uri: Uri, mime: String) {
        val i = Intent(Intent.ACTION_VIEW).setDataAndType(uri, mime).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        // No app for this kind of file: it is in Downloads all the same.
        runCatching { ctx.startActivity(Intent.createChooser(i, null).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    }
}
