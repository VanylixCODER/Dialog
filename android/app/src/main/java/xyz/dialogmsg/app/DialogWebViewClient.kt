package xyz.dialogmsg.app

import android.graphics.Bitmap
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient

/**
 * Keeps the messenger in the WebView and everything else out of it (Links), and forwards
 * lifecycle/error events to MainActivity to drive the boot loader status.
 */
class DialogWebViewClient(
    private val onPageStarted: () -> Unit,
    private val onPageFinished: () -> Unit,
    private val onError: () -> Boolean                    // true: the start screen is still up and says it
) : WebViewClient() {

    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
        if (!request.isForMainFrame) return false           // embedded players
        val u = request.url
        if (u.scheme == "file" && u.toString() == ERROR_PAGE) return false
        val inside = Links.inApp(u)
        if (inside == null) { Links.openOut(view.context, u); return true }
        if (inside == u.toString()) return false
        view.loadUrl(inside)
        return true
    }

    override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
        onPageStarted()
    }

    override fun onPageFinished(view: WebView, url: String?) {
        onPageFinished()
    }

    private val ERROR_PAGE = "file:///android_asset/error.html"

    override fun onReceivedError(
        view: WebView,
        request: WebResourceRequest,
        error: WebResourceError
    ) {
        // Only react to main-frame failures. Show our themed offline page instead of the
        // stock Android WebView "webpage not available" screen.
        if (request.isForMainFrame) {
            if (!onError() && view.url != ERROR_PAGE) view.loadUrl(ERROR_PAGE)
        }
    }

    // Server-side errors on the main document (5xx) → same themed page. 4xx is skipped:
    // the SPA fallback returns 200 for unknown paths, so a 4xx here is genuinely broken.
    override fun onReceivedHttpError(
        view: WebView,
        request: WebResourceRequest,
        errorResponse: WebResourceResponse
    ) {
        if (request.isForMainFrame && errorResponse.statusCode >= 500 && view.url != ERROR_PAGE && !onError()) {
            view.loadUrl(ERROR_PAGE)
        }
    }
}
