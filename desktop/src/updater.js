"use strict";
// Updates come from the GitHub releases (electron-updater reads latest*.yml there).
//
// At the start the splash looks for a new version, loads it, installs it and starts Dialog again,
// nobody has to press anything ("Not now" skips it). While Dialog runs it looks every few hours,
// loads in the background and offers the restart in the title bar and the tray.
//
// What a copy can do depends on how it was installed:
//   self  Windows installer, AppImage: replaces itself.
//   ask   .deb, .pacman: the package manager does it, so the system asks for a password.
//   page  macOS (needs a paid Apple certificate) and the portable .exe: we can only point to the site.
//   none  Flatpak updates itself.
const { app, shell } = require("electron");
const fs = require("fs");
const path = require("path");
const store = require("./store");
const text = require("./text");

const HOURS = 3 * 36e5, SITE = "https://dialogmsg.xyz/download";
const packaged = () => { try { return fs.readFileSync(path.join(process.resourcesPath, "package-type"), "utf8").trim(); } catch { return ""; } };
const KIND = process.env.FLATPAK_ID ? "none" : process.platform === "darwin" || process.env.PORTABLE_EXECUTABLE_DIR ? "page" : process.platform === "linux" && !process.env.APPIMAGE && packaged() ? "ask" : "self";

let ctx = null, u = null;
let phase = "idle";                 // idle | checking | loading | ready
let front = "";                     // who is looking: "" nobody, "start" the splash, "hand" asked for by hand
let next = "";                      // the version found
let stall = null;

const busy = () => !!front;
const say = (key, v, o = {}) => ctx.show({ text: text.t(key, v), ...o });
const button = (id, key, main) => ({ id, label: text.t(key), main });
function finish() { clearTimeout(stall); if (!front) return; front = ""; ctx.done(); }

function load() {
  if (u) return u;
  try { ({ autoUpdater: u } = require("electron-updater")); } catch (e) { console.error("updater:", e.message); return null; }
  u.autoDownload = false; u.autoInstallOnAppQuit = KIND === "self"; u.logger = { info() {}, debug() {}, warn: console.warn, error: console.error };
  u.on("update-available", ({ version }) => found(version));
  u.on("update-not-available", () => { phase = "idle"; if (front === "hand") say("latest", { v: app.getVersion() }, { buttons: [button("close", "ok", true)] }); else finish(); });
  u.on("download-progress", (p) => { if (front) { progress(p.percent); watch(); } });
  u.on("update-downloaded", ({ version }) => { phase = "ready"; clearTimeout(stall); ctx.onReady(version); if (front) offer(); });
  u.on("error", (e) => { console.error("updater:", (e && e.message) || e); phase = "idle"; failed(); });
  // The AppImage's name has the version in it: "start with the computer" must follow.
  u.on("appimage-filename-updated", (file) => { process.env.APPIMAGE = file; if (store.prefs().startup) store.setStartup(true); });
  return u;
}
// A connection that hangs must not keep anybody out of their chats.
function watch() { clearTimeout(stall); if (front === "start") stall = setTimeout(finish, 20000); }
function failed() { if (front === "hand") say("failed", {}, { warn: true, buttons: [button("close", "ok", true)] }); else finish(); }
const progress = (n) => say("newVersion", { v: next }, { sub: text.t("downloading", { n: Math.floor(n) }), pct: n, buttons: [button("close", "later")] });

function found(version) {
  next = version;
  // It was installed before and we are still the old one: don't go round in circles.
  const stuck = store.all().tried === version;
  if (KIND === "page" || (stuck && KIND === "self")) {
    phase = "idle"; if (front === "start" && store.all().told === version) return finish();
    store.set({ told: version }); clearTimeout(stall);
    if (front) say("newVersion", { v: version }, { sub: text.t("byHand"), buttons: [button("site", "getIt", true), button("close", "later")] });
    return;
  }
  phase = "loading"; if (front) { progress(0); watch(); }
  u.downloadUpdate().catch(() => {});                          // told through "error"
}
function offer() {
  if (KIND === "ask") return say("newVersion", { v: next }, { sub: text.t("password"), buttons: [button("install", "installNow", true), button("close", "later")] });
  if (front === "hand") return say("newVersion", { v: next }, { buttons: [button("install", "restart", true), button("close", "later")] });
  install();
}
function install() {
  if (phase !== "ready" || !u) return;
  store.set({ tried: next }); store.flush(); front = front || "start"; ctx.splash(); say("newVersion", { v: next }, { sub: text.t("installing"), pct: 100 });
  // A moment for the window to say so: the installer runs unseen.
  setTimeout(() => { app.isQuitting = true; u.quitAndInstall(true, true); setTimeout(() => { app.isQuitting = false; finish(); }, 60000); }, 900);
}
function check() {
  if (phase !== "idle") return;
  if (!load()) return failed();
  phase = "checking"; u.checkForUpdates().then((r) => { if (!r && phase === "checking") { phase = "idle"; failed(); } }).catch(() => { if (phase === "checking") { phase = "idle"; failed(); } });
}

// ctx: splash() opens the small window, show(state) fills it, done() continues to the app,
// atStart: the splash is up, auto: look by itself, onReady(version): a restart would update.
function setup(c) {
  ctx = c; if (store.all().tried === app.getVersion()) store.set({ tried: "" });
  if (!c.auto || !app.isPackaged || KIND === "none") return;
  if (c.atStart) { front = "start"; stall = setTimeout(finish, 6000); }       // an answer in time, or the app opens anyway
  check(); setInterval(() => { if (!front) check(); }, HOURS);
}
// From the tray or from Settings.
function checkNow() {
  if (front === "start") return;
  front = "hand"; ctx.splash().show(); say("checking");
  if (KIND === "none" || !app.isPackaged) return say(KIND === "none" ? "flatpak" : "latest", { v: app.getVersion() }, { buttons: [button("close", "ok", true)] });
  if (phase === "ready") offer(); else if (phase === "loading") progress(0); else check();
}
// A button in the small window.
function act(id) { if (id === "install") install(); else if (id === "site") { void shell.openExternal(SITE); finish(); } else finish(); }
const closed = () => { clearTimeout(stall); front = ""; };
module.exports = { setup, checkNow, install, act, busy, closed };
