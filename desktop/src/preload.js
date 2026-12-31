"use strict";
// Preload of the web app's view (context-isolated). It gives the page window.dialogDesktop and tells
// the shell what the page looks like. The page's side is beta/src/lib/native.ts, and the lines around
// `dialogDesktop` in public/app.js.
const { ipcRenderer, webFrame, contextBridge, webUtils } = require("electron");

// ---------- the page is usable → drop the boot screen ----------
window.addEventListener("DOMContentLoaded", () => {
  const ready = () => !!document.querySelector("#root > *, #app, .app, main.chat") && (ipcRenderer.send("app-ready"), true);
  if (!ready()) {
    const obs = new MutationObserver(() => { if (ready()) obs.disconnect(); });
    obs.observe(document.documentElement, { childList: true, subtree: true });
    setTimeout(() => ipcRenderer.send("app-ready"), 5000);
  }
  watchLook();
});

// ---------- theme colours for the title bar ----------
let last = "";
function rgb(css) {
  const c = document.createElement("canvas"); c.width = c.height = 1;
  const x = c.getContext("2d", { willReadFrequently: true });
  x.fillStyle = "#000"; x.fillRect(0, 0, 1, 1); x.fillStyle = css; x.fillRect(0, 0, 1, 1);
  const d = x.getImageData(0, 0, 1, 1).data; return `rgb(${d[0]}, ${d[1]}, ${d[2]})`;
}
function sendLook() {
  const b = document.body; if (!b) return;
  const p = document.createElement("i"); p.style.display = "none"; b.appendChild(p);
  const val = (...names) => { for (const n of names) if (getComputedStyle(b).getPropertyValue(n).trim()) { p.style.color = `var(${n})`; return rgb(getComputedStyle(p).color); } return rgb(getComputedStyle(b).color); };
  const theme = b.dataset.theme || "", l = { bg: val("--bg-0"), fg: val("--text-strong", "--accent-100", "--text"), accent: val("--accent-300", "--accent-400"), xp: theme === "aero" && !!document.getElementById("root"), lang: document.documentElement.lang || navigator.language };
  p.remove();
  const s = JSON.stringify(l); if (s !== last) { last = s; ipcRenderer.send("look", l); }
}
function watchLook() {
  let t = 0; const soon = () => { clearTimeout(t); t = setTimeout(sendLook, 60); };
  const o = new MutationObserver(soon), f = { attributes: true, attributeFilter: ["data-theme", "style", "class", "lang"] };
  o.observe(document.body, f); o.observe(document.documentElement, f);
  // A theme made in the studio is a <style> that changes.
  new MutationObserver(soon).observe(document.head, { childList: true, subtree: true, characterData: true });
  sendLook(); window.addEventListener("load", soon); setTimeout(sendLook, 2500);
}

// ---------- status, both ways (the tray has the same three) ----------
window.addEventListener("dialog-presence", (e) => ipcRenderer.send("presence", (e.detail && e.detail.status) || "online"));
const statusCbs = [];
ipcRenderer.on("set-presence", (_e, v) => {
  if (statusCbs.length) return statusCbs.forEach((f) => f(v));
  webFrame.executeJavaScript(`window.__dialogSetStatus && window.__dialogSetStatus(${JSON.stringify(v)});`);
});

const plain = (p) => { const o = {}; for (const k of ["kind", "title", "body", "room", "link", "icon", "sender", "group"]) if (p && p[k] != null) o[k] = String(p[k]).slice(0, k === "icon" ? 2000 : 600); return o; };
const file = (what) => (...a) => ipcRenderer.invoke("file", what, ...a), torrent = (what) => (...a) => ipcRenderer.invoke("torrent", what, ...a);
contextBridge.exposeInMainWorld("dialogDesktop", {
  // src/files.js: a token stands for one file on this computer.
  files: {
    ...Object.fromEntries(["create", "exists", "open", "write", "read", "close", "done", "remove", "free", "url", "openFile", "show"].map((k) => [k, file(k)])),
    adopt: (f) => { let p = ""; try { p = webUtils.getPathForFile(f); } catch {} return p ? ipcRenderer.invoke("file-adopt", p) : Promise.resolve(""); },
    folder: (choose) => ipcRenderer.invoke("file-folder", choose === true)
  },
  // src/torrents.js
  torrents: {
    ...Object.fromEntries(["peek", "add", "list", "pause", "resume", "remove", "open", "show", "file", "torrent", "watch", "unwatch", "stat"].map((k) => [k, torrent(k)])),
    folder: () => ipcRenderer.invoke("torrent-folder"),
    on: (f) => { ipcRenderer.on("torrent", (_e, x) => f(x)); }
  },
  // src/activity.js: what this person plays or listens to, once they said yes.
  activity: {
    do: (what, x) => ipcRenderer.invoke("activity", String(what), x),
    on: (f) => { ipcRenderer.on("activity", (_e, l) => f(l)); }
  },
  // src/keys.js: the chosen keys while another program is in front.
  keys: {
    set: (l) => { ipcRenderer.invoke("keys", "set", l); }, names: (l) => { ipcRenderer.invoke("keys", "names", l); },
    state: () => ipcRenderer.invoke("keys", "state"), allow: () => ipcRenderer.invoke("keys", "allow"),
    on: (f) => { ipcRenderer.on("key", (_e, id, down) => f(id, down)); }
  },
  // src/plugins.js: programs on this computer that plugins may talk to, and the layer over a game.
  plugins: {
    request: (o) => ipcRenderer.invoke("plugins", "request", o).catch((e) => { throw new Error(String(e.message).replace(/^.*?Error: /, "")); }), listen: (port, key) => ipcRenderer.invoke("plugins", "listen", port, key), unlisten: (port, key) => ipcRenderer.invoke("plugins", "unlisten", port, key),
    on: (f) => { ipcRenderer.on("plugin-local", (_e, port, x) => f(port, x)); }, overlay: true
  },
  // src/updater.js, drawn by the page.
  update: { on: (f) => { ipcRenderer.on("update", (_e, s, ask) => f(s, ask)); ipcRenderer.send("update", "hello"); }, act: (id) => ipcRenderer.send("update", String(id)) },
  isDesktop: true,
  version: ipcRenderer.sendSync("version"),
  ready: () => ipcRenderer.send("app-ready"),
  notify: (p) => ipcRenderer.send("notify", plain(p)),
  test: () => ipcRenderer.send("notify-test"),
  clear: (room) => ipcRenderer.send("clear", room),
  clearRing: (room) => ipcRenderer.send("clear-ring", room),
  badge: (n) => ipcRenderer.send("unread", Number(n) || 0),
  // The Downloads button in the title bar: how many are running, and what it is called in the page's language.
  downloads: (n, label) => ipcRenderer.send("downloads", Number(n) || 0, String(label || "").slice(0, 60)),
  presence: (s) => ipcRenderer.send("presence", s),
  // A notification was clicked: f("/go/…", room)
  onLink: (f) => { ipcRenderer.on("open-link", (_e, link, room) => f(link, room)); },
  onStatus: (f) => { statusCbs.push(f); },
  prefs: () => ipcRenderer.invoke("prefs"),
  setPrefs: (p) => ipcRenderer.invoke("prefs", { ...p }),
  checkUpdate: () => ipcRenderer.send("check-update"),
  // The call in a window of its own (beta/src/call/window.ts): "focus" | "pin" | "min" | "max", and
  // "touch": pass a click in there on to this page, which screen sharing asks for.
  callWin: (what, on) => ipcRenderer.invoke("call-win", String(what), !!on),
  // Something to be seen once is open: the window stays black on screenshots and recordings (Windows, Mac).
  secure: (on) => ipcRenderer.send("secure", on === true),
  // Kept for the classic app's "Loading" setting; the splash has no speed any more.
  setBootSpeed: () => {}
});

// ---------- screen sharing with the computer's sound on Linux (src/sound.js) ----------
// The page asks for a screen with sound as usual. The picture comes from the system, the sound from
// the virtual microphone that has every program but us in it.
if (process.platform === "linux") contextBridge.executeInMainWorld({
  func: (begin, end) => {
    const md = navigator.mediaDevices, real = md && md.getDisplayMedia; if (!real) return;
    md.getDisplayMedia = async function (c) {
      const st = await real.call(md, { ...c, audio: false }); if (!c || !c.audio) return st;
      const label = await begin(); if (!label) return st;
      try {
        let dev = null; for (let i = 0; i < 30 && !dev; i++) { dev = (await md.enumerateDevices()).find((d) => d.kind === "audioinput" && d.label.includes(label)); if (!dev) await new Promise((r) => setTimeout(r, 100)); }
        const snd = await md.getUserMedia({ audio: { deviceId: { exact: dev.deviceId }, echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2 } }), tr = snd.getAudioTracks()[0];
        const stop = tr.stop.bind(tr); tr.stop = () => { stop(); end(); };                       // stop() sends no event
        tr.addEventListener("ended", () => end()); st.getVideoTracks()[0].addEventListener("ended", () => tr.stop());
        st.addTrack(tr);
      } catch { end(); }
      return st;
    };
  },
  args: [() => ipcRenderer.invoke("share-sound", true), () => { ipcRenderer.invoke("share-sound", false); }]
});
