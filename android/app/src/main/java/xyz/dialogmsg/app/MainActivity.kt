package xyz.dialogmsg.app

import android.Manifest
import android.animation.ObjectAnimator
import android.annotation.SuppressLint
import android.app.PendingIntent
import android.app.PictureInPictureParams
import android.app.RemoteAction
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.drawable.Icon
import android.net.ConnectivityManager
import android.net.Uri
import android.util.Rational
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.View
import android.webkit.WebView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import xyz.dialogmsg.app.databinding.ActivityMainBinding

class MainActivity : AppCompatActivity() {

    private lateinit var binding: ActivityMainBinding
    private lateinit var webView: WebView
    private lateinit var loader: BootLoader
    private lateinit var notifications: NotificationHelper

    companion object {
        // Weak ref to the live WebView so the call screen / notification actions can drive
        // the web app (answer/decline a call, accept/decline a friend request).
        private var webRef: java.lang.ref.WeakReference<WebView>? = null
        private val ui = Handler(Looper.getMainLooper())
        // Set by the web app via the bridge — gates Picture-in-Picture on leaving the app.
        @Volatile private var callActive = false
        private var self: java.lang.ref.WeakReference<MainActivity>? = null
        private var micOn = true
        private var shape = Rational(9, 16)
        // Set just before a file picker or the like covers the app: that is no leaving, so no little window.
        @Volatile var staying = 0L
        fun setCallActive(active: Boolean) {
            callActive = active
            if (active) micOn = true
            ui.post { self?.get()?.callChanged() }
        }
        fun setMic(on: Boolean) { if (micOn != on) { micOn = on; ui.post { self?.get()?.callChanged() } } }
        // The page knows whether a tall phone camera or a wide screen is shown. Android allows up to 2.39 to 1.
        fun setShape(w: Int, h: Int) {
            if (w <= 0 || h <= 0) return
            val r = (w.toDouble() / h).coerceIn(0.45, 2.3)
            shape = Rational((r * 1000).toInt(), 1000)
            ui.post { self?.get()?.callChanged() }
        }
        fun setSecure(on: Boolean) {
            val f = android.view.WindowManager.LayoutParams.FLAG_SECURE
            ui.post { self?.get()?.window?.let { if (on) it.addFlags(f) else it.clearFlags(f) } }
        }
        fun isCallActive() = callActive
        // The app is in front of the person: the page shows messages and calls itself.
        @Volatile var onScreen = false
        fun evalJs(js: String) {
            val wv = webRef?.get() ?: return
            ui.post { try { wv.evaluateJavascript(js, null) } catch (_: Exception) {} }
        }
    }

    override fun onStart() { super.onStart(); onScreen = true; Updater.back(this) }
    override fun onStop() { onScreen = false; android.webkit.CookieManager.getInstance().flush(); Updater.left(this); super.onStop() }

    // Leaving the app (Home / recents) during a call → shrink into Picture-in-Picture. From Android 12 the system does it by
    // itself, with its smooth animation (setAutoEnterEnabled); before that, here.
    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) return
        if (isCallActive() && SystemClock.elapsedRealtime() - staying > 1500) runCatching { enterPictureInPictureMode(pip()) }
    }

    @androidx.annotation.RequiresApi(Build.VERSION_CODES.O)
    private fun pip(): PictureInPictureParams {
        fun button(icon: Int, text: Int, what: String, code: Int): RemoteAction {
            val tap = PendingIntent.getBroadcast(this, code, Intent(this, CallActionReceiver::class.java).setAction(what), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
            return RemoteAction(Icon.createWithResource(this, icon), getString(text), getString(text), tap)
        }
        val b = PictureInPictureParams.Builder().setAspectRatio(shape).setActions(if (!callActive) emptyList() else listOf(
            button(if (micOn) R.drawable.ic_mic else R.drawable.ic_mic_off, if (micOn) R.string.mute else R.string.unmute, CallActionReceiver.ACTION_CALL_MUTE, 9001),
            button(R.drawable.ic_call_end, R.string.end_call, CallActionReceiver.ACTION_CALL_END, 9002)))
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) b.setAutoEnterEnabled(callActive).setSeamlessResizeEnabled(false)
        return b.build()
    }

    // The call began or ended, the microphone went on or off, or another shape fits better.
    private fun callChanged() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        runCatching { setPictureInPictureParams(pip()) }
        // Nothing left to show: the little window goes away, the app stays among the recent ones.
        if (!callActive && isInPictureInPictureMode) main.postDelayed({ if (!callActive && isInPictureInPictureMode) runCatching { moveTaskToBack(true) } }, 1200)
    }

    // In the little window the page swaps its whole UI for a clean view (video or faces, name, time):
    // beta/src/views/MiniCall.tsx, and __dialogPip in the classic app.js. The buttons are Android's, see pip().
    override fun onPictureInPictureModeChanged(isInPictureInPictureMode: Boolean, newConfig: android.content.res.Configuration) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        evalJs("window.__dialogPip && window.__dialogPip(" + isInPictureInPictureMode + ")")
    }

    private val main = Handler(Looper.getMainLooper())
    private var pageReady = false
    // What to load: also after waiting for the network, so a tapped notification isn't forgotten.
    private var target = BuildConfig.APP_URL
    private var pendingCall = ""
    private var connected = true
    // The start: did this attempt fail, and was it the person who asked for it without a connection?
    private var failed = false
    private var anyway = false
    private val slow = Runnable { if (!pageReady && !failed) loader.setStatus(problem()) }
    private val again = Runnable { retry() }
    private var loadedOnce = false
    private var since = 0L

    // A load that fails inside the site's service worker (public/sw.js) reaches neither onReceivedError nor
    // onPageFinished. So while the start screen is up, look for the browser's error page, or for no page at all.
    private val watch = object : Runnable {
        override fun run() {
            if (pageReady || failed) return
            webView.evaluateJavascript("window.__old ? '' : location.protocol") { p ->
                if (pageReady || failed) return@evaluateJavascript
                val none = p == null || p == "null" || p == "\"\"" || p.contains("about:")
                if (p?.contains("chrome-error") == true || (none && SystemClock.elapsedRealtime() - since > 30000)) loadFailed()
                else { main.removeCallbacks(this); main.postDelayed(this, 1000) }
            }
        }
    }

    private val connectivityManager by lazy {
        getSystemService(ConnectivityManager::class.java)
    }

    // Up-front runtime permissions so calls work without the in-page web prompt.
    private val permissionLauncher =
        registerForActivityResult(
            ActivityResultContracts.RequestMultiplePermissions()
        ) { /* result ignored — WebChromeClient grants the web layer regardless */ }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        self = java.lang.ref.WeakReference(this)
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)

        notifications = NotificationHelper(this)
        loader = BootLoader(binding.loader, this) { load(byHand = true) }

        webView = binding.webview
        configureWebView()

        requestStartupPermissions()
        loader.start()

        target = startUrl(intent)
        // Without a connection the start screen says so and waits; its button opens the chats kept on this phone.
        connected = isOnline()
        if (connected) load() else loader.setStatus(BootLoader.Status.OFFLINE)
        registerConnectivityCallback()
    }

    // With "Offline mode" on, the site's service worker answers even without a connection (public/sw.js).
    private fun load(byHand: Boolean = false) {
        failed = false; anyway = byHand && !connected
        loader.setStatus(if (anyway) BootLoader.Status.OPENING else BootLoader.Status.STARTING)
        main.removeCallbacks(again); main.removeCallbacks(slow); main.postDelayed(slow, 15000)
        openTarget()
    }

    private fun openTarget() {
        failed = false; since = SystemClock.elapsedRealtime()
        main.removeCallbacks(watch)
        // The page of the last try stays until the new one comes: it is marked, so watch doesn't take it for the new one.
        if (loadedOnce) webView.evaluateJavascript("window.__old = 1") { if (!pageReady) { webView.loadUrl(target); main.postDelayed(watch, 1000) } }
        else { loadedOnce = true; webView.loadUrl(target); main.postDelayed(watch, 1000) }
    }

    private fun problem() = when { anyway -> BootLoader.Status.NOTHING_KEPT; connected -> BootLoader.Status.NO_ANSWER; else -> BootLoader.Status.OFFLINE }

    private fun loadFailed() {
        failed = true; main.removeCallbacks(slow); main.removeCallbacks(watch)
        loader.setStatus(problem())
        main.removeCallbacks(again); main.postDelayed(again, 4000)
    }

    // App opened while already running (singleTask): a notification, an answered call, a link.
    override fun onNewIntent(newIntent: Intent) {
        super.onNewIntent(newIntent)
        setIntent(newIntent)
        val url = webView.url ?: ""
        // The new design opens its window over whatever is there; the old one has none, so the new one is loaded.
        if (pageReady && url.startsWith(Links.ORIGIN) && ShareIn.put(this, newIntent)) {
            evalJs("window.__dialogShare ? window.__dialogShare() : location.assign('/app?share=1')")
            return
        }
        if (!pageReady || !url.startsWith(Links.ORIGIN)) {
            target = startUrl(newIntent)
            if (target != BuildConfig.APP_URL || pendingCall.isNotEmpty()) { if (pageReady) webView.loadUrl(target) else if (connected) load() }
            return
        }
        val callRoom = newIntent.getStringExtra("callRoom") ?: ""
        val room = newIntent.getStringExtra("chatId") ?: ""
        val link = newIntent.getStringExtra("link") ?: ""
        newIntent.removeExtra("callRoom"); newIntent.removeExtra("chatId"); newIntent.removeExtra("link")
        when {
            callRoom.isNotBlank() -> { notifications.cancelIncoming(callRoom); evalJs("window.__dialogCall && window.__dialogCall.answerRoom(${js(callRoom)})") }
            link.startsWith("/go/") || room.isNotBlank() -> evalJs("window.__dialogOpen ? window.__dialogOpen(${js(link)}, ${js(room)}) : window.openRoomByKey && openRoomByKey(${js(room)})")
            else -> { val u = startUrl(newIntent); if (u != BuildConfig.APP_URL) webView.loadUrl(u) }
        }
    }
    private fun js(s: String) = org.json.JSONObject.quote(s)

    // What a launch should load: the chat behind a notification, an answered call, or a link.
    //   https://dialogmsg.xyz/invite/<code>  |  dialog://join/<code>  → /login?invite=<code>
    private fun startUrl(src: Intent?): String {
        if (ShareIn.put(this, src)) return Links.ORIGIN + "/app?share=1"
        val callRoom = src?.getStringExtra("callRoom") ?: ""
        val room = src?.getStringExtra("chatId") ?: ""
        val link = src?.getStringExtra("link") ?: ""
        src?.removeExtra("callRoom"); src?.removeExtra("chatId"); src?.removeExtra("link")
        if (callRoom.isNotBlank()) {
            notifications.cancelIncoming(callRoom)
            // The server's link joins the call. Without one, the page is told once it has loaded.
            if (!link.startsWith("/go/")) pendingCall = callRoom
        }
        if (link.startsWith("/go/")) return Links.ORIGIN + link
        if (room.isNotBlank()) return Links.ORIGIN + "/app?room=" + Uri.encode(room)
        val data: Uri = src?.data ?: return BuildConfig.APP_URL
        if (data.scheme == "dialog") {
            if (data.host == "go") return Links.ORIGIN + "/go" + (data.path ?: "")
            val code = data.lastPathSegment ?: data.host
            if (!code.isNullOrBlank()) return Links.ORIGIN + "/login?invite=" + Uri.encode(code)
        }
        return Links.inApp(data) ?: BuildConfig.APP_URL
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView() {
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = true
            allowContentAccess = true
            cacheMode = android.webkit.WebSettings.LOAD_DEFAULT
            userAgentString = userAgentString + " DialogApp/1.0.0"
            javaScriptCanOpenWindowsAutomatically = true
            setSupportMultipleWindows(false)
        }

        if (BuildConfig.DEBUG) {
            WebView.setWebContentsDebuggingEnabled(true)
        }

        // A saved file: the browser downloads it.
        webView.setDownloadListener { url, _, _, _, _ -> Links.openOut(this, Uri.parse(url)) }

        // JS bridge: page can call Android.notify(...) / Android.ready() etc.
        webView.addJavascriptInterface(
            WebAppInterface(
                context = this,
                onReady = { runOnUiThread { onPageReady() } },
                notifications = notifications
            ),
            "Android"
        )
        webRef = java.lang.ref.WeakReference(webView)

        webView.webChromeClient = DialogWebChromeClient(this)
        webView.webViewClient = DialogWebViewClient(
            onPageStarted = { },
            // Also called after a failed load, for the browser's own error page: that one stays covered.
            onPageFinished = {
                if (!failed) {
                    injectNotificationShim()
                    // Fallback reveal if the page never calls Android.ready().
                    main.postDelayed({ if (!pageReady && !failed) onPageReady() }, 4000)
                }
            },
            onError = {
                if (pageReady) false else { loadFailed(); true }
            }
        )
    }

    // Maps the web Notification API to the native bridge so messages surface as
    // real Android notifications while the app is running.
    private fun injectNotificationShim() {
        val js = """
            (function(){
              if (window.__dialogShim || location.protocol === 'chrome-error:') return; window.__dialogShim = true;
              try {
                var N = window.Notification;
                function Wrapped(title, opts){
                  opts = opts || {};
                  // The server's push already shows it.
                  if (Android.hasPush()) return { close: function(){} };
                  var chatId = (opts.data && opts.data.chatId) || '';
                  try { Android.notify(String(title||'Dialog'), String(opts.body||''), String(chatId)); } catch(e){}
                  return N ? new N(title, opts) : { close: function(){} };
                }
                Wrapped.requestPermission = function(cb){ var p = Promise.resolve('granted'); if (cb) cb('granted'); return p; };
                Object.defineProperty(Wrapped, 'permission', { get: function(){ return 'granted'; } });
                window.Notification = Wrapped;
              } catch(e){}
              try { Android.ready(); } catch(e){}
            })();
        """.trimIndent()
        webView.evaluateJavascript(js, null)
    }

    private fun onPageReady() {
        if (pageReady) return
        pageReady = true
        main.removeCallbacks(slow); main.removeCallbacks(again); main.removeCallbacks(watch)
        if (pendingCall.isNotEmpty()) {
            val room = pendingCall; pendingCall = ""
            main.postDelayed({ evalJs("window.__dialogCall && window.__dialogCall.answerRoom(${js(room)})") }, 1500)
        }
        main.postDelayed({ fadeOutLoader() }, 150)
        main.postDelayed({ Updater.check(this) }, 6000)
    }

    private fun fadeOutLoader() {
        val v: View = binding.loader.root
        ObjectAnimator.ofFloat(v, "alpha", 1f, 0f).apply {
            duration = 320
            start()
        }
        main.postDelayed({ v.visibility = View.GONE; loader.stop() }, 340)
    }

    // ---- Permissions ----
    private fun requestStartupPermissions() {
        val needed = mutableListOf(Manifest.permission.RECORD_AUDIO, Manifest.permission.CAMERA)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            needed.add(Manifest.permission.POST_NOTIFICATIONS)
        }
        val toAsk = needed.filter {
            ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED
        }
        if (toAsk.isNotEmpty()) permissionLauncher.launch(toAsk.toTypedArray())
    }

    // ---- Connectivity ----
    private fun isOnline(): Boolean {
        val n = connectivityManager?.activeNetwork ?: return false
        val caps = connectivityManager?.getNetworkCapabilities(n) ?: return false
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }

    private fun registerConnectivityCallback() {
        val req = NetworkRequest.Builder()
            .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .build()
        connectivityManager?.registerNetworkCallback(req, object :
            ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                main.post { val was = connected; connected = true; if (!was && !pageReady) load() }
            }

            override fun onLost(network: Network) {
                main.post { connected = isOnline(); if (!connected && !pageReady && !anyway) loader.setStatus(BootLoader.Status.OFFLINE) }
            }
        })
    }

    // The server didn't answer: ask again quietly, the screen keeps saying it until a page comes.
    private fun retry() {
        if (pageReady) return
        if (!isOnline()) { main.postDelayed(again, 4000); return }
        connected = true; anyway = false
        openTarget()
    }

    // Action-based back: ask the web app to dismiss the topmost overlay / exit a chat.
    // Only when it has nothing to dismiss do we background the app. We deliberately do NOT
    // use webView.goBack() — the SPA pushes a history entry per opened chat, so history
    // "back" walked back THROUGH chats instead of closing menus.
    @Suppress("DEPRECATION")
    override fun onBackPressed() {
        webView.evaluateJavascript(
            "(function(){try{return (window.dialogOnBack&&window.dialogOnBack())?1:0;}catch(e){return 0;}})()"
        ) { res ->
            if (res == null || !res.contains("1")) moveTaskToBack(true) // nothing handled → send to background
        }
    }

    override fun onDestroy() {
        main.removeCallbacksAndMessages(null)
        webView.destroy()
        super.onDestroy()
    }
}
