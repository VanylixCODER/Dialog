"use strict";

// Dialog for Windows, Linux and macOS: a window around the hosted web app. The window has two parts:
// our title bar (src/titlebar, themed by the page) and, under it, a view with the site itself.
// Notifications: src/notify.js. Which links stay inside: src/links.js.

const { app, BrowserWindow, WebContentsView, Menu, clipboard, session, desktopCapturer, ipcMain, net, nativeImage } = require("electron");
const path = require("path");
const fs = require("fs");
const config = require("./config");
const store = require("./store");
const notify = require("./notify");
const links = require("./links");
const text = require("./text");
const { createTray, updateTrayState } = require("./tray");
const updater = require("./updater");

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
// Status reporting helper — pushes a status to the loader window.
// states: "offline" | "connecting" | "authenticating" | "online"
// ---------------------------------------------------------------------------
function setStatus(state, detail) {
  lastStatus = state;
  if (loaderWin && !loaderWin.isDestroyed()) {
    loaderWin.webContents.send("status", { state, detail });
  }
  updateTrayState({ connectivity: state });
}

// ---------------------------------------------------------------------------
// Loader window (frameless, 3:4)
// ---------------------------------------------------------------------------
// Boot-splash pace, remembered between launches (the splash predates the web app, so it
// cannot ask it). Defaults to the designed cinematic speed.
function bootSpeedFile() { return path.join(app.getPath("userData"), "boot-speed"); }
function readBootSpeed() {
  try { const v = parseFloat(fs.readFileSync(bootSpeedFile(), "utf8")); return v > 0 ? Math.min(6, v) : 1; }
  catch { return 1; }
}
function writeBootSpeed(v) {
  const n = Math.max(0.25, Math.min(6, parseFloat(v) || 1));
  try { fs.writeFileSync(bootSpeedFile(), String(n)); } catch {}
}

function createLoader() {
  loaderWin = new BrowserWindow({
    width: config.LOADER.width,
    height: config.LOADER.height,
    frame: false,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    center: true,
    backgroundColor: "#000700",
    show: false,
    skipTaskbar: false,
    title: "Dialog",
    webPreferences: {
      preload: path.join(__dirname, "loader", "loader-preload.js"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  // The web app persists the user's "Loading" preference (Appearance settings) and reports it
  // through the preload bridge; we keep the last value so the NEXT launch's splash — which
  // runs before the web app exists — already paces the way they asked for.
  loaderWin.loadFile(path.join(__dirname, "loader", "loader.html"), { search: "speed=" + readBootSpeed() });
  loaderWin.once("ready-to-show", () => loaderWin.show());
  loaderWin.on("closed", () => {
    loaderWin = null;
  });
}

// ---------------------------------------------------------------------------
// Main app window — created hidden, revealed once the page is ready.
// ---------------------------------------------------------------------------
const look = () => store.all().look || { bg: "rgb(0, 0, 0)", fg: "rgb(207, 233, 220)", accent: "rgb(0, 255, 136)", xp: false };
let updateReady = false;

function layout() {
  if (!mainWin || mainWin.isDestroyed() || !site) return;
  const [w, h] = mainWin.getContentSize(), bar = mainWin.isFullScreen() ? 0 : config.BAR;
  site.setBounds({ x: 0, y: bar, width: w, height: Math.max(0, h - bar) });
}
function sendBar() {
  if (!config.BAR || !mainWin || mainWin.isDestroyed()) return;
  mainWin.webContents.send("bar-state", {
    look: look(), max: mainWin.isMaximized(), focus: mainWin.isFocused(), update: updateReady,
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
  const seen = (on) => { if (site) { site.setVisible(on); if (!on) mainWin.webContents.focus(); } };
  for (const ev of ["hide", "minimize"]) mainWin.on(ev, () => seen(false));
  for (const ev of ["show", "restore"]) mainWin.on(ev, () => seen(true));
  for (const ev of ["resized", "moved", "maximize", "unmaximize", "resize", "move"]) mainWin.on(ev, () => {
    if (mainWin.isFullScreen() || mainWin.isMinimized()) return;
    store.set({ window: { ...mainWin.getNormalBounds(), max: mainWin.isMaximized() } });
  });
  mainWin.on("focus", () => { if (process.platform !== "darwin") mainWin.flashFrame(false); site.webContents.focus(); sendBar(); });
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
    appReady = false;
    if (lastStatus !== "offline") setStatus("connecting");
  });
  wc.on("did-finish-load", () => {
    // Loaded; the page's own "ready" reveals it. If that never comes, show it after a short grace.
    if (!appReady) { setStatus("authenticating"); setTimeout(() => { if (!appReady) revealApp(); }, 6000); }
  });
  wc.on("did-fail-load", (_e, errorCode, errorDesc, _url, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return;             // -3: aborted, e.g. by a redirect
    setStatus("offline", errorDesc);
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

// Every page in the app, popups and embedded players included, follows the same rule for links.
app.on("web-contents-created", (_e, wc) => {
  wc.setWindowOpenHandler(({ url }) => {
    const to = links.decide(url);
    // Blank popups are the page's own (a call in its own window).
    if (to.popup) return { action: "allow", overrideBrowserWindowOptions: { autoHideMenuBar: true, backgroundColor: look().bg, webPreferences: { contextIsolation: true, nodeIntegration: false, preload: undefined, devTools: isDev } } };
    if (to.out) links.openOut(to.out);
    else if (to.app && site) site.webContents.loadURL(to.app);
    return { action: "deny" };
  });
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

// Probe connectivity before loading; hold on the loader if offline.
async function loadAppWhenOnline() {
  const online = await probeConnectivity();
  if (!online) {
    setStatus("offline", "No Internet Access");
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
    if (!online) setStatus("offline", "No Internet Access");
  }, 4000);
}

// Reveal the main window and fade out the loader.
function revealApp() {
  if (appReady) return;
  appReady = true;
  setStatus("online");
  if (loaderWin && !loaderWin.isDestroyed()) {
    // Give the loader a beat to play its "online" flourish, then close it.
    setTimeout(() => { if (loaderWin && !loaderWin.isDestroyed()) loaderWin.close(); }, 900);
  }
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
  ses.setPermissionRequestHandler((wc, permission, callback, d) => callback(ours((d && d.requestingUrl) || wc.getURL()) || permission === "fullscreen"));
  ses.setPermissionCheckHandler((_wc, permission, origin) => ours(origin) || permission === "fullscreen");

  // getDisplayMedia (screen share): Electron needs a source from us. The system's picker where there
  // is one, otherwise the primary screen.
  ses.setDisplayMediaRequestHandler(
    async (_request, callback) => {
      try {
        const sources = await desktopCapturer.getSources({ types: ["screen"] });
        callback(sources.length ? { video: sources[0], audio: "loopback" } : {});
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
  on("boot-speed", writeBootSpeed);
  on("notify", (p) => void notify.show(p));
  on("notify-test", () => void notify.show({ kind: "test", title: "Dialog", body: text.t("test") }, true));
  on("clear", (room) => notify.clear(String(room)));
  on("clear-ring", (room) => notify.clearRing(String(room)));
  on("unread", setUnread);
  on("presence", (status) => updateTrayState({ presence: status }));
  on("check-update", () => updater.checkNow());
  on("look", (l) => {
    if (!l || ![l.bg, l.fg, l.accent].every((c) => /^rgb\(\d{1,3}, \d{1,3}, \d{1,3}\)$/.test(c))) return;
    store.set({ look: { bg: l.bg, fg: l.fg, accent: l.accent, xp: l.xp === true }, lang: String(l.lang || "").slice(0, 8) });
    mainWin.setBackgroundColor(l.bg); site.setBackgroundColor(l.bg);
    if (text.setLang(l.lang)) updateTrayState({});
    sendBar();
  });
  ipcMain.on("version", (e) => { e.returnValue = app.getVersion(); });
  ipcMain.handle("prefs", (e, p) => (site && e.sender === site.webContents ? (p ? setPrefs(p) : store.prefs()) : null));

  ipcMain.on("bar", (e, what) => {
    if (!mainWin || e.sender !== mainWin.webContents) return;
    if (what === "min") mainWin.minimize();
    else if (what === "max") { if (mainWin.isMaximized()) mainWin.unmaximize(); else mainWin.maximize(); }
    else if (what === "close") return mainWin.close();
    else if (what === "update") return updater.install();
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
    onUpdate: () => updater.checkNow(),
    onInstall: () => updater.install(),
    startup: () => store.prefs().startup,
    getMainWindow: () => mainWin
  });
  updateTrayState({ muted: !store.all().notify });

  updater.setup({ getMainWindow: () => mainWin, auto: !isDev, onReady: () => { updateReady = true; updateTrayState({ update: true }); sendBar(); } });

  app.on("activate", showMainWindow);
});

app.on("before-quit", () => { app.isQuitting = true; store.flush(); });
app.on("window-all-closed", () => { if (app.isQuitting) app.quit(); });     // otherwise stay in the tray
