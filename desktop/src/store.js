"use strict";
// Small settings file of the shell: what the person chose, where the window was, the page's last
// colours (so the next start doesn't flash black under a light theme).
const { app, screen } = require("electron");
const fs = require("fs");
const os = require("os");
const path = require("path");

const DEFAULTS = { notify: true, tray: true, window: null, look: null, lang: "", tried: "", told: "", call: null, folder: "", activity: null, news: null, portalKeys: false };
const file = () => path.join(app.getPath("userData"), "shell.json");
let data = null, timer = null;
function all() { if (!data) { try { data = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(file(), "utf8")) }; } catch { data = { ...DEFAULTS }; } } return data; }
function flush() { clearTimeout(timer); timer = null; if (data) try { fs.writeFileSync(file(), JSON.stringify(data)); } catch {} }
function set(patch) { Object.assign(all(), patch); if (!timer) timer = setTimeout(flush, 400); }

// ---------- start with the computer ----------
// Electron does this on Windows and macOS; on Linux it is a file in ~/.config/autostart.
const autostart = () => path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "autostart", "dialog-messenger.desktop");
const canStartup = () => app.isPackaged && !process.env.FLATPAK_ID && !process.env.PORTABLE_EXECUTABLE_DIR;
function getStartup() {
  if (process.platform === "linux") return fs.existsSync(autostart());
  return app.getLoginItemSettings({ args: ["--hidden"] }).openAtLogin;
}
function setStartup(on) {
  if (!canStartup()) return;
  if (process.platform !== "linux") return app.setLoginItemSettings({ openAtLogin: on, args: ["--hidden"] });
  try {
    if (!on) return fs.rmSync(autostart(), { force: true });
    fs.mkdirSync(path.dirname(autostart()), { recursive: true });
    const exe = (process.env.APPIMAGE || process.execPath.replace(/\.bin$/, "")).replace(/(["\\`$])/g, "\\$1").replace(/%/g, "%%");
    fs.writeFileSync(autostart(), `[Desktop Entry]\nType=Application\nName=Dialog\nExec="${exe}" --hidden\nIcon=dialog-desktop\nTerminal=false\nX-GNOME-Autostart-enabled=true\n`);
  } catch (e) { console.error("startup", e.message); }
}

const prefs = () => ({ notify: all().notify, tray: all().tray, startup: getStartup() });

// The saved position, unless that monitor is gone.
function windowBounds(def) {
  const w = all().window; if (!w || !(w.width > 0)) return { ...def };
  const seen = screen.getAllDisplays().some(({ workArea: a }) => w.x < a.x + a.width - 80 && w.x + w.width > a.x + 80 && w.y >= a.y - 10 && w.y < a.y + a.height - 40);
  return seen ? { x: w.x, y: w.y, width: w.width, height: w.height } : { width: def.width, height: def.height };
}
module.exports = { all, set, flush, prefs, setStartup, windowBounds };
