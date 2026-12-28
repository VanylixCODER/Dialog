package xyz.dialogmsg.app

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import android.webkit.MimeTypeMap
import org.json.JSONArray
import org.json.JSONObject
import java.io.InputStream

// "Share" in another app → Dialog. What came in waits here until the page asks for it (beta/src/lib/share.ts),
// which then shows its window with your chats: take() says what there is, read() hands a file over piece by piece.
object ShareIn {
    private const val PIECE = 786432   // a multiple of 3, so the pieces are whole in base64
    private const val MOST = 20
    private var text = ""
    private var uris: List<Uri> = emptyList()
    private var fresh = false
    private var open: InputStream? = null
    private var openAt = -1

    // True if this start of the app was a share. Reopening from the list of recent apps repeats the old intent: not again.
    @Synchronized fun put(ctx: Context, i: Intent?): Boolean {
        if (i == null || (i.action != Intent.ACTION_SEND && i.action != Intent.ACTION_SEND_MULTIPLE)) return false
        if (i.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return false
        val got = runCatching {
            @Suppress("DEPRECATION")
            if (i.action == Intent.ACTION_SEND_MULTIPLE) i.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM).orEmpty()
            else listOfNotNull(i.getParcelableExtra<Uri>(Intent.EXTRA_STREAM))
        }.getOrDefault(emptyList())
        // Only what another app offers. A path, or an address of our own files, could be a trick to make us send them.
        uris = got.filter { it.scheme == "content" && it.authority?.startsWith(ctx.packageName) != true }.take(MOST)
        val body = i.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()?.trim().orEmpty()
        val title = i.getStringExtra(Intent.EXTRA_SUBJECT)?.trim().orEmpty()
        text = (if (title.isNotEmpty() && uris.isEmpty() && !body.contains(title)) "$title\n$body" else body).trim().take(4000)
        i.action = Intent.ACTION_MAIN
        close()
        fresh = text.isNotEmpty() || uris.isNotEmpty()
        return fresh
    }

    @Synchronized fun take(ctx: Context): String {
        if (!fresh) return ""
        fresh = false
        val files = JSONArray()
        for (u in uris) files.put(about(ctx, u))
        return JSONObject().put("text", text).put("files", files).toString()
    }

    private fun about(ctx: Context, u: Uri): JSONObject {
        var name = ""
        var size = 0L
        runCatching {
            ctx.contentResolver.query(u, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
                if (c.moveToFirst()) {
                    if (!c.isNull(0)) name = c.getString(0)
                    if (!c.isNull(1)) size = c.getLong(1)
                }
            }
        }
        val mime = runCatching { ctx.contentResolver.getType(u) }.getOrNull().orEmpty()
        if (name.isBlank()) name = "file"
        if (!name.contains('.')) MimeTypeMap.getSingleton().getExtensionFromMimeType(mime)?.let { name += ".$it" }
        return JSONObject().put("name", name.replace('/', '_')).put("mime", mime).put("size", size)
    }

    // The next piece of file i; empty = the end, or it can't be read.
    @Synchronized fun read(ctx: Context, i: Int): String {
        try {
            if (openAt != i) {
                close()
                val u = uris.getOrNull(i) ?: return ""
                open = ctx.contentResolver.openInputStream(u)
                openAt = i
            }
            val s = open ?: return ""
            val b = ByteArray(PIECE)
            var n = 0
            while (n < PIECE) { val r = s.read(b, n, PIECE - n); if (r < 0) break; n += r }
            if (n == 0) { close(); return "" }
            return Base64.encodeToString(b, 0, n, Base64.NO_WRAP)
        } catch (_: Exception) { close(); return "" }
    }

    private fun close() { runCatching { open?.close() }; open = null; openAt = -1 }
}
