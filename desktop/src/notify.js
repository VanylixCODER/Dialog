"use strict";
// Every notification of the desktop app. The server decides what is worth one (mutes, quiet hours,
// do not disturb, previews) and the page passes it on; this file only shows it, once per chat, and
// takes it down when the chat is read anywhere.
const { Notification, nativeImage, net } = require("electron");
const path = require("path");
const config = require("./config");

// Small on purpose: Linux gets the pixels over D-Bus, and a 1024 px icon froze the app while it went.
const small = (img) => img.resize({ width: 96, height: 96, quality: "best" });
let own = null;
const appIcon = () => own || (own = small(nativeImage.createFromPath(path.join(__dirname, "..", "assets", "icon.png"))));
const live = new Map();                    // key → { n, lines }; also keeps them from being collected
let ctx = null;                            // { looking(), enabled(), open(link, room), attention(on) }
const setup = (c) => { ctx = c; };

const icons = new Map();
async function iconOf(url) {
  if (!url) return appIcon();
  if (icons.has(url)) return icons.get(url);
  let img = null;
  try {
    const u = new URL(url, config.APP_ORIGIN); if (u.origin !== config.APP_ORIGIN) return appIcon();
    const r = await net.fetch(u.href, { signal: AbortSignal.timeout(1500) });
    if (r.ok) { const b = Buffer.from(await r.arrayBuffer()); if (b.length < 4e6) img = nativeImage.createFromBuffer(b); }
  } catch {}
  const v = img && !img.isEmpty() ? small(img) : appIcon();
  if (icons.size > 200) icons.clear();
  icons.set(url, v); return v;
}

function drop(key) { const x = live.get(key); if (!x) return; live.delete(key); clearTimeout(x.timer); try { x.n && x.n.close(); } catch {} }
const clear = (room) => drop("room:" + room);
function clearRing(room) { drop("call:" + room); if (![...live.keys()].some((k) => k.startsWith("call:"))) ctx.attention(false); }
function clearAll() { for (const k of [...live.keys()]) drop(k); }

const clip = (s, n) => String(s || "").replace(/\s+/g, " ").trim().slice(0, n);
let seq = 0;
async function show(p, always) {
  if (!p || typeof p !== "object" || !Notification.isSupported()) return false;
  // The window in front of them already shows it: a toast in the page, the ringing window.
  if (!always && (!ctx.enabled() || ctx.looking())) return false;
  const call = p.kind === "call", room = String(p.room || ""), key = (call ? "call:" : "room:") + (room || "n" + ++seq);
  const old = live.get(key), lines = call ? [] : (old ? old.lines : []).concat(clip(p.body, 220)).slice(-4);
  const entry = { n: null, lines: lines, timer: null };
  if (old) { clearTimeout(old.timer); try { old.n && old.n.close(); } catch {} }
  live.set(key, entry);
  const icon = await iconOf(p.icon);
  if (live.get(key) !== entry) return false;          // read, or replaced by a newer one, meanwhile
  const n = entry.n = new Notification({ title: clip(p.title, 100) || "Dialog", body: call ? (String(p.title).includes(p.body) ? "" : clip(p.body, 200)) : lines.join("\n"), icon, silent: true, urgency: call ? "critical" : "normal", timeoutType: call ? "never" : "default" });
  n.on("click", () => { if (live.get(key) === entry) live.delete(key); clearTimeout(entry.timer); ctx.open(String(p.link || ""), room); });
  n.on("failed", (_e, err) => console.error("notification", err));
  n.show();
  if (call) { ctx.attention(true); entry.timer = setTimeout(() => clearRing(room), 60000); }
  if (live.size > 60) live.delete(live.keys().next().value);
  return true;
}
module.exports = { setup, show, clear, clearRing, clearAll, live };
