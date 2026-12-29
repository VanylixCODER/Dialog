"use strict";
// Keys that work while a game or another program is in front (push to talk, mute, answer…). The page sends the keys the
// person chose, and only while they matter: during a call, while it rings, always only for "show Dialog". Then a small
// process of its own (keys-hook.js) listens and reports nothing but "this one went down / up"; with no key wanted it
// isn't running. On Wayland it hears the programs that run through XWayland, most games among them; for the others the
// system can pass the keys on (keys-portal.js), after asking the person in its own window.
const { utilityProcess, systemPreferences } = require("electron");
const path = require("path");
const store = require("./store");
const portal = require("./keys-portal");

const wayland = process.platform === "linux" && (process.env.XDG_SESSION_TYPE === "wayland" || !!process.env.WAYLAND_DISPLAY);
let ctx = null, child = null, list = [], falls = 0, failed = false;
const down = new Map();                                // id → who said so: two listeners can hear one press
function tell(id, on, by) {
  if (!list.some((k) => k.id === id)) return;
  if (on) { if (down.has(id)) return; down.set(id, by); } else { if (!down.has(id)) return; down.delete(id); }
  if (id === "show") { if (on) ctx.show(); } else ctx.toPage("key", id, on);
}
const trusted = () => process.platform !== "darwin" || systemPreferences.isTrustedAccessibilityClient(false);
function start() {
  if (child || failed || !trusted()) return;
  const p = (child = utilityProcess.fork(path.join(__dirname, "keys-hook.js"), [], { serviceName: "Dialog keys", stdio: "ignore" }));
  p.on("message", (m) => { if (p !== child) return; if (m.bad) { failed = true; stop(); } else tell(String(m.id), !!m.down, "hook"); });
  p.on("exit", (code) => { if (p !== child) return; child = null; for (const id of [...down.keys()]) tell(id, false); if (code && ++falls > 3) failed = true; else setTimeout(apply, 1000); });
  p.postMessage(list);
}
function stop() { const p = child; child = null; falls = 0; if (p) p.kill(); for (const id of [...down.keys()]) { down.delete(id); if (id !== "show") ctx.toPage("key", id, false); } }
function apply() { if (!list.length) return stop(); if (child) child.postMessage(list); else start(); }

const state = async () => ({ on: true, failed, ask: !trusted(), ...(wayland && { wayland: true, portal: await portal.there(), bound: portal.bound() }) });
function setup(c, ipcMain) {
  ctx = c;
  ipcMain.handle("keys", async (e, what, x) => {
    if (!c.mine(e)) return null;
    if (what === "set" && Array.isArray(x)) {
      list = x.slice(0, 20).map((k) => ({ id: String(k?.id), bind: String(k?.bind), name: String(k?.name || k?.id).slice(0, 80) })).filter((k) => /^[a-z]{2,12}$/.test(k.id) && /^[\w+]{1,60}$/.test(k.bind));
      for (const id of [...down.keys()]) if (!list.some((k) => k.id === id)) down.delete(id);
      apply(); return null;
    }
    if (what === "names" && Array.isArray(x)) { names = x.slice(0, 20).map((k) => ({ id: String(k?.id), bind: String(k?.bind || ""), name: String(k?.name || "").slice(0, 80) })).filter((k) => /^[a-z]{2,12}$/.test(k.id)); if (wayland && store.all().portalKeys && !portal.bound()) void portal.bind(names, tell).catch(() => {}); return null; }
    if (what === "allow") {
      if (process.platform === "darwin") { systemPreferences.isTrustedAccessibilityClient(true); apply(); }
      else if (wayland) { const ok = await portal.bind(names, tell).catch((err) => { console.error("keys:", err.message); return false; }); store.set({ portalKeys: ok }); }
    }
    return state();
  });
}
let names = [];                                        // everything that can have a key, for the system's own list
module.exports = { setup, unwatch: () => { list = []; stop(); } };
