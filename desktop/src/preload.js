"use strict";
// Preload of the web app's view (context-isolated). It gives the page window.dialogDesktop and tells
// the shell what the page looks like. The page's side is beta/src/lib/native.ts, and the lines around
// `dialogDesktop` in public/app.js.
const { ipcRenderer, webFrame, contextBridge } = require("electron");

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
  const theme = b.dataset.theme || "", l = { bg: val("--bg-0"), fg: val("--text-strong", "--accent-100", "--text"), accent: val("--accent-300", "--accent-400"), xp: theme === "aero" && location.pathname.startsWith("/beta"), lang: document.documentElement.lang || navigator.language };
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
contextBridge.exposeInMainWorld("dialogDesktop", {
  isDesktop: true,
  version: ipcRenderer.sendSync("version"),
  ready: () => ipcRenderer.send("app-ready"),
  notify: (p) => ipcRenderer.send("notify", plain(p)),
  test: () => ipcRenderer.send("notify-test"),
  clear: (room) => ipcRenderer.send("clear", room),
  clearRing: (room) => ipcRenderer.send("clear-ring", room),
  badge: (n) => ipcRenderer.send("unread", Number(n) || 0),
  presence: (s) => ipcRenderer.send("presence", s),
  // A notification was clicked: f("/go/…", room)
  onLink: (f) => { ipcRenderer.on("open-link", (_e, link, room) => f(link, room)); },
  onStatus: (f) => { statusCbs.push(f); },
  prefs: () => ipcRenderer.invoke("prefs"),
  setPrefs: (p) => ipcRenderer.invoke("prefs", { ...p }),
  checkUpdate: () => ipcRenderer.send("check-update"),
  // The "Loading" preference: the splash runs before the web app exists, so the shell remembers it.
  setBootSpeed: (v) => ipcRenderer.send("boot-speed", v)
});
