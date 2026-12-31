"use strict";

// Dialog for Windows, Linux and macOS: a window around the hosted web app. The window has two parts:
// our title bar (src/titlebar, themed by the page) and, under it, a view with the site itself.
// Notifications: src/notify.js. Which links stay inside: src/links.js.

const { app, BrowserWindow, WebContentsView, Menu, clipboard, session, desktopCapturer, ipcMain, net, nativeImage, screen, systemPreferences } = require("electron");
const path = require("path");
const config = require("./config");
const store = require("./store");
const notify = require("./notify");
const links = require("./links");
const text = require("./text");
const { createTray, updateTrayState } = require("./tray");
const updater = require("./updater");
const sound = require("./sound");
const files = require("./files");
const torrents = require("./torrents");
const activity = require("./activity");
const keys = require("./keys");
const plugins = require("./plugins");

const isDev = !app.isPackaged && process.argv.includes("--dev");
const startHidden = process.argv.includes("--hidden");

let loaderWin = null;
let mainWin = null;                       // the window; its own page is the title bar
let site = null;                          // the view with the web app
let appReady = false;                     // page finished loading + reported ready
let shown = !startHidden;                 // may the window appear by itself when the page is ready
let connectivityTimer = null;
let lastStatus = null;

// An AppImage starts with its own library and data folders in the environment. Programs opened from
// here (the person's browser) must not inherit them, or they fail to start or lose their settings.
if (process.env.APPIMAGE && process.env.APPDIR) {
  for (const k of ["LD_LIBRARY_PATH", "PATH", "XDG_DATA_DIRS", "GSETTINGS_SCHEMA_DIR"]) {
    if (!process.env[k]) continue;
    const rest = process.env[k].split(":").filter((p) => p && !p.startsWith(process.env.APPDIR)).join(":");
    if (rest) process.env[k] = rest; else delete process.env[k];
  }
}

// PipeWire screen capture on Wayland, so getDisplayMedia works on modern desktops.
app.commandLine.appendSwitch("enable-features", "WebRTCPipeWireCapturer,WebRTCPipeWireCamera");
// Ringtones play without a click first.
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
if (isDev) app.commandLine.appendSwitch("ignore-certificate-errors");      // the local test server

// Deep links: dialog://join/<code> from the invite page, dialog://go/<…> for anything else.
// Only an installed copy registers itself: a development run would leave its own path behind.
if (app.isPackaged) try { app.setAsDefaultProtocolClient("dialog"); } catch (_) {}
function openDeepLink(argv) {
  const url = links.fromDeepLink((argv || []).find((a) => typeof a === "string" && a.startsWith("dialog://")) || "");
  if (url) openInApp(url);
}
function openInApp(url) {
  showMainWindow();
  if (site && !site.webContents.isDestroyed()) site.webContents.loadURL(url);
}

// Single-instance lock — focus the existing window on a second launch.
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", (_e, argv) => {
    showMainWindow();
    openDeepLink(argv); // Windows/Linux deliver the deep link as an argv here
  });
}
// macOS delivers deep links via open-url.
app.on("open-url", (e, url) => { e.preventDefault(); openDeepLink([url]); });

if (process.platform === "win32") {
  app.setAppUserModelId(config.APP_USER_MODEL_ID);
}

// ---------------------------------------------------------------------------
// Connection status, for the splash and the tray.
// states: "offline" | "connecting" | "authenticating" | "online"
// ---------------------------------------------------------------------------
function setStatus(state) {
  lastStatus = state;
  if (!updater.busy()) sendLoader({ text: text.t(state === "offline" ? state : "starting"), warn: state === "offline" });
  updateTrayState({ connectivity: state });
}

// ---------------------------------------------------------------------------
// The splash
// ---------------------------------------------------------------------------
// It turns the logo, says what is going on, and is where updates happen (src/updater.js).
function createLoader() {
  if (loaderWin && !loaderWin.isDestroyed()) return loaderWin;
  const l = look();
  loaderWin = new BrowserWindow({
    ...config.LOADER, frame: false, resizable: false, maximizable: false, fullscreenable: false, center: true, show: false, backgroundColor: l.bg, title: "Dialog",
    icon: path.join(__dirname, "..", "assets", "icon.png"),
    webPreferences: { preload: path.join(__dirname, "loader", "loader-preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, devTools: isDev }
  });
  loaderWin.setMenu(null);
  loaderWin.loadFile(path.join(__dirname, "loader", "loader.html"));
  loaderWin.webContents.on("did-finish-load", () => sendLoader());
  loaderWin.once("ready-to-show", () => loaderWin && loaderWin.show());
  // Closed by the person: open the app, or give up on it if it never opened.
  loaderWin.on("closed", () => { loaderWin = null; updater.closed(); if (!appReady && !app.isQuitting) { if (store.all().tray) shown = false; else app.quit(); } });
  return loaderWin;
}
let loaderState = {};
function sendLoader(s) {
  if (s) loaderState = s;
  if (loaderWin && !loaderWin.isDestroyed()) loaderWin.webContents.send("state", { look: look(), dir: "ltr", version: app.getVersion(), ...loaderState });
}

// ---------------------------------------------------------------------------
// Main app window — created hidden, revealed once the page is ready.
// ---------------------------------------------------------------------------
const look = () => store.all().look || { bg: "rgb(0, 0, 0)", fg: "rgb(207, 233, 220)", accent: "rgb(0, 255, 136)", xp: false };
let downloads = null;                                 // { n, label } once the page has a Downloads page
let updateReady = false, updatesInPage = false;       // does the page draw updates itself? It says so.
const toPage = (ch, ...x) => { if (site && !site.webContents.isDestroyed()) site.webContents.send(ch, ...x); };

function layout() {
  if (!mainWin || mainWin.isDestroyed() || !site) return;
  const [w, h] = mainWin.getContentSize(), full = mainWin.isFullScreen(), bar = full ? 0 : config.BAR;
  // The 2003 theme has the blue frame around the window too; our title bar's page shows through there.
  const edge = config.BAR && look().xp && !full && !mainWin.isMaximized() ? config.XP_EDGE : 0;
  site.setBounds({ x: edge, y: bar, width: Math.max(0, w - edge * 2), height: Math.max(0, h - bar - edge) });
}
function sendBar() {
  if (!config.BAR || !mainWin || mainWin.isDestroyed()) return;
  mainWin.webContents.send("bar-state", {
    look: look(), max: mainWin.isMaximized(), focus: mainWin.isFocused(), update: updateReady, downloads,
    title: site && !site.webContents.isDestroyed() ? site.webContents.getTitle() : "",
    text: Object.fromEntries(["minimize", "maximize", "restore", "close", "restart"].map((k) => [k, text.t(k)]))
  });
}
const lookingAtIt = () => !!(mainWin && !mainWin.isDestroyed() && mainWin.isVisible() && !mainWin.isMinimized() && mainWin.isFocused());

function createMainWindow() {
  mainWin = new BrowserWindow({
    ...store.windowBounds(config.WINDOW),
    minWidth: config.WINDOW.minWidth,
    minHeight: config.WINDOW.minHeight,
    show: false,
    frame: !config.BAR,
    backgroundColor: look().bg,
    title: "Dialog",
    icon: path.join(__dirname, "..", "assets", "icon.png"),
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, "titlebar", "bar-preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, devTools: isDev }
  });
  // No File/Edit/View menu: everything lives in the page and the tray.
  mainWin.setMenuBarVisibility(false);
  mainWin.setMenu(null);
  if (config.BAR) mainWin.loadFile(path.join(__dirname, "titlebar", "bar.html"));

  site = new WebContentsView({
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, devTools: isDev, spellcheck: true }
  });
  site.setBackgroundColor(look().bg);
  mainWin.contentView.addChildView(site);
  layout();

  for (const ev of ["resize", "maximize", "unmaximize", "enter-full-screen", "leave-full-screen", "show", "restore"]) mainWin.on(ev, () => { layout(); sendBar(); });
  // Some systems report the new size only after these events, so follow the window's content too.
  mainWin.contentView.on("bounds-changed", layout);
  // Tell the page when nobody can see it: a chat open in a hidden window must not count as being read.
  // Never focus() anything of a window that was just minimised: that brings it straight back.
  const seen = (on, focus) => { if (site) { site.setVisible(on); if (focus) mainWin.webContents.focus(); } };
  mainWin.on("hide", () => seen(false, true)); mainWin.on("minimize", () => seen(false));
  for (const ev of ["show", "restore"]) mainWin.on(ev, () => seen(true));
  for (const ev of ["resized", "moved", "maximize", "unmaximize", "resize", "move"]) mainWin.on(ev, () => {
    if (mainWin.isFullScreen() || mainWin.isMinimized()) return;
    store.set({ window: { ...mainWin.getNormalBounds(), max: mainWin.isMaximized() } });
  });
  mainWin.on("focus", () => { if (process.platform !== "darwin") mainWin.flashFrame(false); if (!mainWin.isMinimized()) site.webContents.focus(); sendBar(); });
  mainWin.on("blur", sendBar);

  const wc = site.webContents;
  wc.on("page-title-updated", sendBar);
  wc.on("enter-html-full-screen", () => { mainWin.setFullScreen(true); layout(); });
  wc.on("leave-html-full-screen", () => { mainWin.setFullScreen(false); layout(); });
  wc.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown") return;
    const k = (input.key || "").toLowerCase(), mod = input.control || input.meta;
    if (!isDev && (k === "f12" || (mod && input.shift && (k === "i" || k === "j" || k === "c")))) return event.preventDefault();
    if (k === "f11") { event.preventDefault(); mainWin.setFullScreen(!mainWin.isFullScreen()); }
    else if (k === "f5" || (mod && k === "r")) { event.preventDefault(); reloadApp(); }
  });
  if (!isDev) wc.on("devtools-opened", () => wc.closeDevTools());

  // Right-click: where the page has no menu of its own.
  wc.on("context-menu", (_e, p) => {
    const m = [];
    if (p.isEditable) {
      for (const s of (p.dictionarySuggestions || []).slice(0, 4)) m.push({ label: s, click: () => wc.replaceMisspelling(s) });
      if (m.length) m.push({ type: "separator" });
      m.push({ label: text.t("cut"), role: "cut", enabled: p.editFlags.canCut }, { label: text.t("copy"), role: "copy", enabled: p.editFlags.canCopy }, { label: text.t("paste"), role: "paste", enabled: p.editFlags.canPaste });
    } else if (p.selectionText) m.push({ label: text.t("copy"), role: "copy" });
    if (/^https?:/.test(p.linkURL)) m.push({ label: text.t("copyLink"), click: () => clipboard.writeText(p.linkURL) });
    if (m.length) Menu.buildFromTemplate(m).popup({ window: mainWin });
  });

  // Mark the User-Agent so the server recognises the desktop app and keeps it out of the landing page.
  try { wc.setUserAgent(wc.getUserAgent() + " DialogApp/1.0.0"); } catch (_) {}

  wc.on("did-start-navigation", (_e, url, inPage, isMainFrame) => {
    if (inPage || !isMainFrame) return;
    appReady = false; void sound.stop();
    updatesInPage = false; downloads = null; activity.unwatch(); keys.unwatch(); plugins.closeAll();
    if (lastStatus !== "offline") setStatus("connecting");
  });
  wc.on("did-finish-load", () => {
    // Loaded; the page's own "ready" reveals it. If that never comes, show it after a short grace.
    if (!appReady) { setStatus("authenticating"); setTimeout(() => { if (!appReady) revealApp(); }, 6000); }
  });
  wc.on("did-fail-load", (_e, errorCode, errorDesc, _url, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return;             // -3: aborted, e.g. by a redirect
    setStatus("offline"); console.error("load:", errorDesc);
    scheduleReload();
  });
  wc.on("render-process-gone", (_e, d) => { if (d.reason !== "clean-exit") setTimeout(reloadApp, 800); });

  mainWin.on("close", (e) => {
    if (app.isQuitting) return;
    e.preventDefault();
    if (store.all().tray) mainWin.hide(); else { app.isQuitting = true; app.quit(); }
  });
  mainWin.on("closed", () => { mainWin = null; site = null; });

  loadAppWhenOnline();
}

// The call in a window of its own. The page draws everything in it, its buttons too. Where it was is
// remembered here: a window without a system frame reports its position wrongly to the page.
let callWin = null;
const callWinOptions = () => ({ frame: false, ...(process.platform === "darwin" ? { frame: true, titleBarStyle: "hiddenInset" } : {}), minWidth: 340, minHeight: 280, title: "Dialog", icon: path.join(__dirname, "..", "assets", "icon.png"), fullscreenable: true });
function watchCallWin(w) {
  callWin = w; w.setMenu(null);
  if (store.all().call) w.setBounds(store.all().call);
  const save = () => { if (!w.isMaximized() && !w.isMinimized() && !w.isFullScreen()) store.set({ call: w.getBounds() }); };
  for (const ev of ["move", "resize"]) w.on(ev, save);
  const b = w.getBounds(), a = screen.getDisplayMatching(b).workArea;
  if (b.x > a.x + a.width - 80 || b.x + b.width < a.x + 80 || b.y < a.y - 10 || b.y > a.y + a.height - 60) w.center();
  w.webContents.on("before-input-event", (e, i) => { const k = (i.key || "").toLowerCase(), mod = i.control || i.meta; if (k === "f5" || (mod && (k === "r" || k === "w")) || (!isDev && (k === "f12" || (mod && i.shift && "ijc".includes(k))))) e.preventDefault(); });
  w.on("closed", () => { if (callWin === w) callWin = null; });
}
async function callWinDo(what, on) {
  if (what === "touch") { await site.webContents.executeJavaScript("0", true); return true; }
  const w = callWin; if (!w || w.isDestroyed()) return false;
  if (what === "pin") { w.setAlwaysOnTop(on, "floating"); w.setVisibleOnAllWorkspaces?.(on); return on; }
  if (what === "min") w.minimize(); else if (what === "max") w.isMaximized() ? w.unmaximize() : w.maximize();
  else if (what === "focus") { if (w.isMinimized()) w.restore(); w.show(); w.focus(); }
  return true;
}

// Every page in the app, popups and embedded players included, follows the same rule for links.
app.on("web-contents-created", (_e, wc) => {
  wc.setWindowOpenHandler(({ url, frameName }) => {
    const to = links.decide(url);
    if (to.popup && frameName === "dialog-overlay" && site && wc === site.webContents) return { action: "allow", overrideBrowserWindowOptions: { ...plugins.overlayOptions(), webPreferences: { contextIsolation: true, nodeIntegration: false, preload: undefined, devTools: isDev, backgroundThrottling: false } } };
    // Blank popups are the page's own; the call's window is the one that matters.
    if (to.popup) return { action: "allow", overrideBrowserWindowOptions: { ...(frameName === "dialog-call" ? callWinOptions() : {}), autoHideMenuBar: true, backgroundColor: look().bg, webPreferences: { contextIsolation: true, nodeIntegration: false, preload: undefined, devTools: isDev, backgroundThrottling: false } } };
    if (to.out) links.openOut(to.out);
    else if (to.app && site) site.webContents.loadURL(to.app);
    return { action: "deny" };
  });
  wc.on("did-create-window", (w, d) => { if (d.frameName === "dialog-call") watchCallWin(w); else if (d.frameName === "dialog-overlay") plugins.watchOverlay(w); });
  const guard = (e, url, inPage, isMainFrame) => {
    if (isMainFrame === false || url.startsWith("file:")) return;      // our own pages; frames obey the site's policy
    const to = links.decide(url);
    if (to.app === url || to.popup) return;
    e.preventDefault();
    if (to.app && site) site.webContents.loadURL(to.app); else if (to.out) links.openOut(to.out);
  };
  wc.on("will-navigate", guard);
  wc.on("will-redirect", guard);
});

function reloadApp() {
  if (site && !site.webContents.isDestroyed()) site.webContents.loadURL(config.APP_URL);   // fresh: recovers from an error page too
}

// Started from a dialog:// link (Windows and Linux pass it as an argument) → open that first.
let coldLink = links.fromDeepLink(process.argv.find((a) => a.startsWith("dialog://")) || "");
const firstUrl = () => { const u = coldLink || config.APP_URL; coldLink = null; return u; };

let reloadTimer = null;
function scheduleReload() {
  if (reloadTimer) return;
  reloadTimer = setTimeout(() => {
    reloadTimer = null;
    loadAppWhenOnline();
  }, 3000);
}

// Probe connectivity before loading; hold on the loader if offline. The first time it is tried anyway: with
// "Offline mode" on, the site's service worker opens the chats kept on this computer.
let triedOffline = false;
async function loadAppWhenOnline() {
  const online = await probeConnectivity();
  if (!online && !triedOffline) { triedOffline = true; setStatus("offline"); site?.webContents.loadURL(config.APP_URL).catch(() => {}); return; }
  if (!online) {
    setStatus("offline");
    scheduleReload();
    return;
  }
  setStatus("connecting");
  if (site && !site.webContents.isDestroyed()) site.webContents.loadURL(firstUrl());
}

function probeConnectivity() {
  return new Promise((resolve) => {
    if (!net.isOnline()) return resolve(false);
    const request = net.request({ method: "HEAD", url: config.PROBE_URL });
    let settled = false;
    const done = (ok) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    request.on("response", () => done(true));
    request.on("error", () => done(false));
    request.setHeader("cache-control", "no-cache");
    request.end();
    setTimeout(() => done(false), 5000);
  });
}

// Continuous connectivity watch — flips the loader/tray to offline if the
// network drops while we're still on the loader.
function startConnectivityWatch() {
  if (connectivityTimer) clearInterval(connectivityTimer);
  connectivityTimer = setInterval(async () => {
    if (appReady) return; // once revealed, the page handles its own reconnect
    const online = await probeConnectivity();
    if (!online) setStatus("offline");
  }, 4000);
}

// Reveal the main window and fade out the loader.
function revealApp() {
  if (appReady) return;
  appReady = true;
  setStatus("online");
  if (updater.busy()) return;                // the splash is installing an update: it finishes first
  showApp();
}
function showApp() {
  if (loaderWin && !loaderWin.isDestroyed()) { const w = loaderWin; loaderWin = null; w.removeAllListeners("closed"); setTimeout(() => { if (!w.isDestroyed()) w.close(); }, 250); }
  if (shown && mainWin && !mainWin.isDestroyed() && !mainWin.isVisible()) showMainWindow();
  shown = false;                            // later reloads must not pull a hidden window up
}

let placed = false;
function showMainWindow() {
  if (!mainWin || mainWin.isDestroyed()) return createMainWindow();
  if (!placed) { placed = true; const w = store.all().window; if (w && w.max) mainWin.maximize(); }
  if (mainWin.isMinimized()) mainWin.restore();
  mainWin.show();
  mainWin.focus();
  layout();
}

// ---------------------------------------------------------------------------
// Permissions — microphone, camera, screen and the rest are granted to Dialog itself, and only to
// it: an embedded player gets nothing but full screen.
// ---------------------------------------------------------------------------
const ours = (url) => { try { return new URL(url).origin === config.APP_ORIGIN; } catch { return false; } };
function setupPermissions() {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler(async (wc, permission, callback, d) => {
    const ok = ours((d && d.requestingUrl) || wc.getURL()) || permission === "fullscreen";
    // macOS has a permission of its own. Unless we ask for it, the microphone opens and stays silent.
    if (ok && permission === "media" && process.platform === "darwin") {
      try { for (const t of (d && d.mediaTypes) || []) if (!(await systemPreferences.askForMediaAccess(t === "video" ? "camera" : "microphone"))) return callback(false); } catch { /* let the system decide */ }
    }
    callback(ok);
  });
  ses.setPermissionCheckHandler((_wc, permission, origin) => ours(origin) || permission === "fullscreen");

  // getDisplayMedia (screen share): Electron needs a source from us. The system's picker where there
  // is one, otherwise the primary screen.
  ses.setDisplayMediaRequestHandler(
    async (req, callback) => {
      try {
        const sources = await desktopCapturer.getSources({ types: ["screen"] });
        callback(sources.length ? { video: sources[0], ...(req.audioRequested && sound.canLoopback() ? { audio: "loopback" } : {}) } : {});
      } catch (_) {
        callback({});
      }
    },
    { useSystemPicker: true }
  );
}

// ---------------------------------------------------------------------------
// What the page tells us (preload.js) and what the title bar's buttons do.
// ---------------------------------------------------------------------------
function setPrefs(p) {
  if (p && typeof p.notify === "boolean") { store.set({ notify: p.notify }); if (!p.notify) notify.clearAll(); }
  if (p && typeof p.tray === "boolean") store.set({ tray: p.tray });
  if (p && typeof p.startup === "boolean") store.setStartup(p.startup);
  updateTrayState({ muted: !store.all().notify });
  return store.prefs();
}
function setupIpc() {
  const on = (ch, f) => ipcMain.on(ch, (e, ...a) => { if (site && e.sender === site.webContents) f(...a); });
  on("app-ready", revealApp);
  on("notify", (p) => void notify.show(p));
  on("notify-test", () => void notify.show({ kind: "test", title: "Dialog", body: text.t("test") }, true));
  on("clear", (room) => notify.clear(String(room)));
  on("clear-ring", (room) => notify.clearRing(String(room)));
  on("unread", setUnread);
  on("downloads", (n, label) => { downloads = label ? { n: Math.max(0, Number(n) || 0), label: String(label) } : null; sendBar(); });
  on("presence", (status) => updateTrayState({ presence: status }));
  on("check-update", () => updater.checkNow());
  on("look", (l) => {
    if (!l || ![l.bg, l.fg, l.accent].every((c) => /^rgb\(\d{1,3}, \d{1,3}, \d{1,3}\)$/.test(c))) return;
    store.set({ look: { bg: l.bg, fg: l.fg, accent: l.accent, xp: l.xp === true }, lang: String(l.lang || "").slice(0, 8) });
    mainWin.setBackgroundColor(l.bg); site.setBackgroundColor(l.bg);
    if (text.setLang(l.lang)) updateTrayState({});
    layout(); sendBar();
  });
  const mine = (e) => !!site && e.sender === site.webContents && ours(e.senderFrame?.url || ""), win = () => mainWin;
  files.setup({ mine, win });
  torrents.setup({ mine, win, toPage });
  activity.setup({ mine, win, tell: (l) => toPage("activity", l) }, ipcMain);
  keys.setup({ mine, toPage, show: showMainWindow }, ipcMain);
  plugins.setup({ mine, toPage }, ipcMain);
  on("update", (id) => { if (id === "hello") { updatesInPage = true; toPage("update", updater.state()); } else updater.act(id); });
  on("secure", (v) => { if (mainWin && !mainWin.isDestroyed()) mainWin.setContentProtection(v === true); });
  ipcMain.on("version", (e) => { e.returnValue = app.getVersion(); });
  ipcMain.handle("prefs", (e, p) => (site && e.sender === site.webContents ? (p ? setPrefs(p) : store.prefs()) : null));

  ipcMain.on("loader", (e, id) => { if (loaderWin && e.sender === loaderWin.webContents) updater.act(id); });
  ipcMain.handle("call-win", (e, what, on) => (site && e.sender === site.webContents ? callWinDo(what, on) : false));
  ipcMain.handle("share-sound", (e, on) => (site && e.sender === site.webContents ? (on ? sound.start() : sound.stop()) : ""));

  ipcMain.on("bar", (e, what) => {
    if (!mainWin || e.sender !== mainWin.webContents) return;
    if (what === "min") return mainWin.minimize();
    if (what === "down") toPage("open-link", "/go/downloads", "");
    else if (what === "max") { if (mainWin.isMaximized()) mainWin.unmaximize(); else mainWin.maximize(); }
    else if (what === "close") return mainWin.close();
    else if (what === "update") { if (updatesInPage) toPage("update", updater.state(), true); else return updater.install(); }
    sendBar();
    site.webContents.focus();
  });

  notify.setup({
    looking: lookingAtIt,
    enabled: () => store.all().notify,
    attention: (on) => { if (mainWin && !mainWin.isDestroyed() && process.platform !== "darwin") mainWin.flashFrame(on && !lookingAtIt()); },
    open: (link, room) => {
      const ready = appReady;
      showMainWindow();
      if (ready) site.webContents.send("open-link", link, room); else if (link.startsWith("/go/")) openInApp(config.APP_ORIGIN + link);
    }
  });
}

function setUnread(count) {
  const n = Math.max(0, Number(count) || 0);
  updateTrayState({ unread: n });
  if (process.platform === "win32") { if (mainWin && !mainWin.isDestroyed()) mainWin.setOverlayIcon(n ? badgeOverlay(n) : null, n ? `${n} ${text.t("unread")}` : ""); }
  else app.setBadgeCount(n);
}

// A red dot with the number, for the Windows taskbar. Drawn pixel by pixel: nativeImage has no SVG.
const FONT = { 0: "111101101101111", 1: "010110010010111", 2: "111001111100111", 3: "111001111001111", 4: "101101111001001", 5: "111100111001111", 6: "111100111101111", 7: "111001010010010", 8: "111101111101111", 9: "111101111001111", "+": "000010111010000" };
function badgeOverlay(count) {
  const S = 32, buf = Buffer.alloc(S * S * 4), label = count > 9 ? "9+" : String(count), k = label.length > 1 ? 3 : 4;
  const w = label.length * 3 * k + (label.length - 1) * 2, x0 = Math.round((S - w) / 2), y0 = Math.round((S - 5 * k) / 2);
  const put = (x, y, b, g, r, a) => { const i = (y * S + x) * 4, m = a / 255; buf[i] = b * m; buf[i + 1] = g * m; buf[i + 2] = r * m; buf[i + 3] = a; };
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const d = 16 - Math.hypot(x - 15.5, y - 15.5); if (d > 0) put(x, y, 0x3c, 0x37, 0xda, Math.round(Math.min(1, d) * 255)); }
  [...label].forEach((c, n) => { for (let i = 0; i < 15; i++) if (FONT[c][i] === "1") for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) put(x0 + n * (3 * k + 2) + (i % 3) * k + a, y0 + Math.floor(i / 3) * k + b, 255, 255, 255, 255); });
  return nativeImage.createFromBitmap(buf, { width: S, height: S });
}

// ---------------------------------------------------------------------------
// App lifecycle
// ---------------------------------------------------------------------------
if (gotLock) app.whenReady().then(() => {
  text.setLang(store.all().lang || app.getLocale());
  setupPermissions();
  setupIpc();
  if (!startHidden) createLoader();
  createMainWindow();
  startConnectivityWatch();

  createTray({
    onOpen: showMainWindow,
    onReload: () => { showMainWindow(); reloadApp(); },
    onQuit: () => { app.isQuitting = true; app.quit(); },
    onMute: (muted) => setPrefs({ notify: !muted }),
    onStartup: (on) => setPrefs({ startup: on }),
    onPresence: (v) => { if (site) site.webContents.send("set-presence", v); },
    onUpdate: () => { if (updatesInPage) { showMainWindow(); toPage("update", updater.state(), true); } updater.checkNow(); },
    onInstall: () => updater.install(),
    startup: () => store.prefs().startup,
    getMainWindow: () => mainWin
  });
  updateTrayState({ muted: !store.all().notify });

  updater.setup({
    splash: createLoader, show: sendLoader, atStart: !startHidden, auto: !isDev,
    inPage: () => updatesInPage && (appReady || !!mainWin?.isVisible()), page: (s) => toPage("update", s),
    done: () => { if (appReady) showApp(); else setStatus(lastStatus || "connecting"); },
    onReady: () => { updateReady = true; updateTrayState({ update: true }); sendBar(); }
  });

  app.on("activate", showMainWindow);
});

app.on("before-quit", () => { app.isQuitting = true; store.flush(); files.flush(); torrents.flush(); torrents.clean(); activity.stop(); keys.unwatch(); void sound.stop(); });
app.on("window-all-closed", () => { if (app.isQuitting) app.quit(); });     // otherwise stay in the tray
