// Runs plugins. Each one lives in a worker inside a frame without an origin (plugin-host.html): it can't see the page, the
// account or the server. It asks for things by message, and this file decides: every request is checked against the rights the
// person agreed to, every value is checked, and secret chats don't exist for plugins at all.
import { api, ApiError } from "../lib/api";
import { copy } from "../views/Message";
import { send as sendMsg, setStatus, SYS, toast, useStore } from "../lib/store";
import { desktop, android } from "../lib/native";
import { getLang, t } from "../lib/i18n";
import { isSecret } from "../lib/e2e";
import { okBind, useExtra } from "../lib/binds";
import { useMine } from "../lib/activity";
import { endCall, level, setMic } from "../call/engine";
import { useCall } from "../call/state";
import { pushState } from "../lib/push";
import { confirm } from "../ui/ui";
import { go } from "../lib/router";
import type { Msg } from "../lib/types";
import { DESK_ONLY, HOST_V, styleProblem, type Perm, type PFiles } from "../../../plugin-rules.js";
import { plain, plainRoom, pressFn, usePlug, type Fn, type Mark, type Node } from "./hooks";
import { drop, forgetData, keep, loadAll, patch, readData, useInstalled, writeData, type Installed, type Setting } from "./store";
import { paintPages, setHides, usePanel } from "./places";

const NEED: Record<string, Perm> = { put: "ui", window: "ui", menu: "ui", command: "ui", style: "style", page: "page", hide: "page", list: "read", chat: "read", send: "send", callNow: "calls", mute: "calls", leave: "calls", gameNow: "games", me: "me", status: "me", key: "keys", overlay: "overlay", panel: "panel", panelPost: "panel", local: "local", listen: "local", notify: "notify", sound: "sound" };
const HEAR: Record<string, Perm> = { message: "read", chat: "read", show: "show", beforeSend: "send", call: "calls", game: "games", panel: "panel" };
export const PLACES = ["side.top", "side.bottom", "chat.head", "chat.top", "chat.bottom", "composer", "call", "float"];
const login = () => useStore.getState().me?.login || "";
const say = (id: string, k: string, x: string) => useInstalled.setState((s) => ({ log: [...s.log, { id, k, x, at: Date.now() }].slice(-300) }));
const text = (v: unknown, n: number) => (v === undefined || v === null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v)).slice(0, n);

class Run {
  x: Installed; port: MessagePort | null = null; frame: HTMLIFrameElement | null = null; panel: MessagePort | null = null;
  waits = new Map<number, (v: unknown) => void>(); hears = new Set<string>(); n = 0; missed = 0; calls = 0; since = 0; times: Record<string, number[]> = {}; css: HTMLStyleElement | null = null; keys = new Map<number, string>(); hides = new Map<number, string>(); marks = new Map<number, { src: string; r: Mark | null }>(); dead = false; ports = new Set<number>(); overlays = new Set<number>();
  constructor(x: Installed) { this.x = x; }
  has(p: Perm) { return this.x.perms.includes(p); }
  tell(m: object) { this.port?.postMessage(m); }
  ask(m: object, ms: number) { return new Promise<unknown>((ok) => { if (!this.port) return ok(undefined); const id = ++this.n, late = setTimeout(() => { this.waits.delete(id); ok(undefined); }, ms); this.waits.set(id, (v) => { clearTimeout(late); ok(v); }); this.tell({ ...m, id }); }); }
  // At most n times in ms.
  often(k: string, n: number, ms: number) { const now = Date.now(), l = (this.times[k] = (this.times[k] || []).filter((x) => now - x < ms)); if (l.length >= n) return true; l.push(now); return false; }
}
const runs = new Map<string, Run>();
const all = () => [...runs.values()].sort((a, b) => a.x.at - b.x.at);
const setState = (id: string, s: { run: "on" | "err" | "stuck"; err?: string } | null) => useInstalled.setState((o) => { const state = { ...o.state }; if (s) state[id] = s; else delete state[id]; return { state }; });

// ---------- starting and stopping ----------
export async function begin(l: string) { if (!useInstalled.getState().ready) await loadAll(l); startAll(); void check(); }
export function startAll() { if (!useInstalled.getState().master) return; for (const x of useInstalled.getState().list) if (x.on && !runs.has(x.key)) start(x); }
addEventListener("online", () => { if (login() && useInstalled.getState().ready) startAll(); });   // one that couldn't start without a connection
export function stopAll() { for (const r of [...runs.values()]) stop(r.x.key); }
export function leave() { stopAll(); useInstalled.setState({ list: [], ready: false, state: {}, log: [], newer: {} }); }
const live = () => { const on = runs.size > 0; if (usePlug.getState().on !== on) usePlug.setState({ on }); };

export function start(x: Installed) {
  stop(x.key); const r = new Run(x); runs.set(x.key, r); live(); setState(x.key, { run: "on" });
  if (x.files.style && !styleProblem(x.files.style)) style(r, x.files.style);
  if (!x.files.main.trim()) return;
  const f = (r.frame = document.createElement("iframe")); f.setAttribute("sandbox", "allow-scripts"); f.setAttribute("aria-hidden", "true"); f.tabIndex = -1; f.title = "plugin"; f.className = "plg-host"; f.src = hostUrl(x);
  const hello = async (e: MessageEvent) => {
    if (e.source !== f.contentWindow || !e.data?.plgHost) return; removeEventListener("message", hello); if (r.dead) return;
    const ch = new MessageChannel(); r.port = ch.port1; ch.port1.onmessage = (m) => void heard(r, m.data);
    f.contentWindow!.postMessage({ t: "run", code: x.files.main, info: { ...info(x), saved: values(x) } }, "*", [ch.port2]);
  };
  addEventListener("message", hello); document.body.append(f);
  setTimeout(() => { if (!r.port && !r.dead) { removeEventListener("message", hello); if (navigator.onLine) broke(r, t("pl_no_start")); else stop(x.key); } }, 20000);
}
export const hostUrl = (x: Installed) => `/plugin-host?v=${HOST_V}` + (x.hosts.length && x.perms.includes("net") ? "&net=" + x.hosts.join(",") : "");
export function stop(key: string) {
  const r = runs.get(key); if (!r) return; r.dead = true; runs.delete(key); r.port?.close(); r.frame?.remove(); r.css?.remove(); r.waits.forEach((f) => f(undefined)); r.waits.clear();
  usePlug.setState((s) => ({ parts: s.parts.filter((p) => p.plug !== key), menus: s.menus.filter((p) => p.plug !== key), cmds: s.cmds.filter((p) => p.plug !== key) })); if (usePanel.getState().p?.key === key) usePanel.setState({ p: null });
  dropKeys(r); if (r.hides.size) { r.hides.clear(); hides(); } for (const p of r.ports) void native()?.unlisten(p, key); if (r.marks.size) merge(); before(); setState(key, null); live();
}
function broke(r: Run, err: string, stuck = false) { const x = r.x; stop(x.key); setState(x.key, { run: stuck ? "stuck" : "err", err }); say(x.key, "error", err); toast({ kind: "error", title: t(stuck ? "pl_stuck" : "pl_broke", { name: x.name }), body: err.split("\n")[0].slice(0, 160), ...(x.test ? {} : { action: { label: t("plugins"), run: () => go("/app/plugins/installed") } }) }); }
// A plugin caught in an endless loop doesn't answer any more.
setInterval(() => { for (const r of runs.values()) if (r.port) { if (r.missed >= 3) broke(r, t("pl_stuck_d"), true); else { r.missed++; r.tell({ t: "ping" }); } } }, 5000);

// ---------- what every plugin may know ----------
export function look() {
  const cs = getComputedStyle(document.body), v = (n: string) => cs.getPropertyValue(n).trim();
  return { bg: v("--bg-0"), panel: v("--bg-1"), surface: v("--surface-2"), border: v("--border-1"), text: v("--text-strong"), dim: v("--text-dim"), accent: v("--accent-400"), onAccent: v("--on-accent"), good: v("--ok"), bad: v("--danger") };
}
const platform = () => (android ? "android" : !desktop ? "web" : /Mac/.test(navigator.platform) ? "mac" : /Win/.test(navigator.platform) ? "windows" : "linux");
const info = (x: Installed) => ({ id: x.id, version: x.v, platform: platform(), lang: getLang(), theme: { name: document.body.dataset.theme || "", ...look() } });
new MutationObserver(() => { for (const r of runs.values()) { r.tell({ t: "info", info: info(r.x) }); r.panel?.postMessage({ look: look() }); } }).observe(document.body, { attributes: true, attributeFilter: ["data-theme"] });
new MutationObserver(() => { for (const r of runs.values()) r.tell({ t: "info", info: info(r.x) }); }).observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });

// ---------- messages from a plugin ----------
type In = { t: string; id: number; m: string; a: unknown[]; v: unknown; k: string; x: string; soft?: boolean };
async function heard(r: Run, m: In) {
  if (r.dead || !m || typeof m !== "object") return; r.missed = 0; const now = Date.now(); if (now - r.since > 1000) { r.since = now; r.calls = 0; }
  if (++r.calls > 600) return broke(r, t("pl_busy"), true);
  if (m.t === "log") return say(r.x.key, String(m.k), String(m.x));
  if (m.t === "ready") return say(r.x.key, "ready", "");
  if (m.t === "err") return m.soft ? say(r.x.key, "error", String(m.x)) : broke(r, String(m.x));
  if (m.t === "ans") { const f = r.waits.get(m.id); r.waits.delete(m.id); return f?.(m.v); }
  if (m.t !== "call") return;
  try { const f = Object.hasOwn(API, m.m) ? API[m.m] : null, p = NEED[m.m]; if (!f) throw new Error("there is no such function"); if (p) need(r, p); r.tell({ t: "ret", id: m.id, v: await f(r, ...(Array.isArray(m.a) ? m.a : [])) }); }
  catch (e) { r.tell({ t: "ret", id: m.id, e: e instanceof ApiError ? e.code : e instanceof Error ? e.message : String(e) }); }
}
function need(r: Run, p: Perm) { if (!r.has(p)) throw new Error(`this plugin doesn't have the right "${p}"`); if (DESK_ONLY.includes(p) && !desktop && !r.x.test) throw new Error("only in the computer app"); }
const native = () => (desktop as any)?.plugins as undefined | { request: (o: object) => Promise<{ status: number; body: string; type: string }>; listen: (port: number, key: string) => Promise<boolean>; unlisten: (port: number, key: string) => Promise<void>; on: (f: (port: number, x: object) => void) => void; overlay?: boolean };
const old = () => new Error("this needs a newer Dialog app");
const isFn = (v: unknown): v is Fn => !!v && typeof v === "object" && typeof (v as Fn).$f === "number";
pressFn.run = (plug, f, ...a) => { runs.get(plug)?.tell({ t: "fn", f: f.$f, a }); };
const openRoom = () => { const s = useStore.getState(), m = s.rooms[s.room]; return m && !isSecret(m.room) ? m : undefined; };
const part = (r: Run, id: unknown, place: string, node: unknown, opts: unknown) => {
  const key = r.x.key + "#" + Number(id), p = { key, plug: r.x.key, name: r.x.name, place, node: node as Node, opts: (opts && typeof opts === "object" ? opts : {}) as Record<string, unknown> };
  usePlug.setState((s) => { if (s.parts.some((y) => y.key === key)) return { parts: s.parts.map((y) => (y.key === key ? p : y)) }; if (s.parts.filter((y) => y.plug === r.x.key).length >= 40) throw new Error("too many things on the screen (40)"); return { parts: [...s.parts, p] }; });
};
const bits = (id: unknown, r: Run) => r.x.key + "#" + Number(id);

const API: Record<string, (r: Run, ...a: any[]) => unknown> = {
  put(r, id, place, opts, node) { if (!PLACES.includes(place)) throw new Error("places: " + PLACES.join(", ")); part(r, id, place, node, opts); },
  window(r, id, opts, node) { part(r, id, "window", node, opts); },
  overlay(r, id, opts, node) { if (!native()?.overlay && !r.x.test) throw old(); part(r, id, "overlay", node, opts); },
  page(r, id, sel, opts, node) { document.querySelector(sel); part(r, id, "page", node, { ...(opts || {}), sel: text(sel, 500) }); paintPages(); },
  hide(r, id, sel) { const s = text(sel, 500); document.querySelector(s); if (/[{}<]|\/\*/.test(s)) throw new Error("a selector, nothing else"); if (r.hides.size >= 100) throw new Error("too many"); r.hides.set(Number(id), s); hides(); },
  gone(r, id) {
    const key = bits(id, r); usePlug.setState((s) => ({ parts: s.parts.filter((p) => p.key !== key), menus: s.menus.filter((p) => p.key !== key), cmds: s.cmds.filter((p) => p.key !== key) }));
    if (r.hides.delete(Number(id))) hides(); const k = r.keys.get(Number(id)); if (k) { r.keys.delete(Number(id)); useExtra.setState((s) => { const keys = { ...s.keys }; delete keys[k]; return { keys }; }); }
  },
  menu(r, id, where, o) {
    if (!["message", "chat", "composer"].includes(where)) throw new Error("menus: message, chat, composer"); if (!isFn(o?.run) || !o.text) throw new Error("text and a function are missing"); const key = bits(id, r);
    usePlug.setState((s) => ({ menus: [...s.menus.filter((m) => m.key !== key), { key, plug: r.x.key, where, text: text(o.text, 60), icon: o.icon ? text(o.icon, 30) : undefined, run: (x: unknown) => r.ask({ t: "fn", f: o.run.$f, a: [x] }, 20000) }].slice(-60) }));
  },
  command(r, id, name, about, f) {
    const n = String(name).replace(/^\//, "").toLowerCase(), key = bits(id, r); if (!/^[a-z0-9_]{1,32}$/.test(n)) throw new Error("a command is letters, digits and _"); if (!isFn(f)) throw new Error("a function is missing");
    usePlug.setState((s) => ({ cmds: [...s.cmds.filter((c) => c.key !== key), { key, plug: r.x.key, plugName: r.x.name, name: n, about: text(about, 100), run: (args: string) => r.ask({ t: "fn", f: f.$f, a: [args, plainRoom(openRoom())] }, 20000) }].slice(-100) }));
  },
  toast(r, title, body) { if (r.often("toast", 5, 10000)) return; toast({ kind: "info", title: `${r.x.name}: ${text(title, 200)}`, body: text(body, 400) || undefined }); },
  style(r, css) { if (css.length > 200000) throw new Error("too long"); const bad = styleProblem(css); if (bad) throw new Error("a style sheet can't load anything from the internet"); style(r, css); },
  async settings(r, l) {
    const def: Record<string, Setting> = {}; let n = 0;
    for (const [k, v] of Object.entries((l || {}) as Record<string, any>)) { if (!/^\w{1,40}$/.test(k) || !v || typeof v !== "object" || ++n > 60) continue; const type = ["switch", "text", "area", "number", "slider", "select", "color", "key"].includes(v.type) ? v.type : "text"; def[k] = { type, label: words(v.label) || k, about: words(v.about) || undefined, value: v.value ?? (type === "switch" ? false : ""), min: Number(v.min) || 0, max: Number.isFinite(Number(v.max)) && v.max !== undefined ? Number(v.max) : 100, step: Number(v.step) || 1, ...(Array.isArray(v.options) && { options: v.options.slice(0, 60).map((o: any) => (typeof o === "object" ? { value: text(o.value, 200), label: words(o.label) || text(o.value, 200) } : { value: text(o, 200), label: text(o, 200) })) }) }; }
    if (JSON.stringify(def) !== JSON.stringify(r.x.settings || {})) { r.x = { ...r.x, settings: def }; await patch(r.x.key, { settings: def }); } return values(r.x);
  },
  async get(r, k) { return (await readData(r.x))[k]; }, set(r, k, v) { return writeData(r.x, text(k, 200), v); },
  hear(r, ev, on) {
    const [k, port] = String(ev).split(":"); if (k === "settings") return; if (k === "local") return void need(r, "local"); const p = HEAR[k]; if (!p) throw new Error("there is no such event"); need(r, p); void port;
    if (on) r.hears.add(k); else r.hears.delete(k); if (k === "show") { r.marks.clear(); show(); merge(); } if (k === "beforeSend") before(); if (k === "call") callOn(); if (on && k === "chat") r.tell({ t: "ev", n: "chat", v: plainRoom(openRoom()) }); if (on && k === "game") r.tell({ t: "ev", n: "game", v: useMine.getState().acts });
  },
  list() { const m = openRoom(); return m ? m.msgs.filter((x) => x.id && !SYS.has(x.type)).slice(-100).map((x) => plain(x, login())) : []; },
  chat() { return plainRoom(openRoom()); },
  send(r, s, o) {
    const room = openRoom(), v = text(s, 4000).trim(); if (!room) throw new Error("no chat is open"); if (!v) throw new Error("the text is empty"); if (!room.can.post) throw new Error("you can't write here"); if (r.often("send", 10, 60000)) throw new Error("at most 10 messages a minute");
    const reply = o?.reply ? room.msgs.find((m) => m.id === Number(o.reply)) : null; sendMsg(room.room, { text: v, reply });
  },
  callNow: () => callState(), mute(_r, v) { setMic(v === undefined ? !useCall.getState().mic : !v); }, leave() { if (useCall.getState().phase !== "idle") endCall(); },
  gameNow: () => useMine.getState().acts,
  me() { const m = useStore.getState().me!; return { login: m.login, name: m.name, status: m.status, text: m.activity }; },
  async status(r, s) {
    if (r.often("status", 6, 60000)) throw new Error("at most 6 times a minute"); if (["online", "dnd", "invisible"].includes(s)) return setStatus(s);
    await api("/api/profile", { activity: text(s, 80) }); useStore.setState((x) => (x.me ? { me: { ...x.me, activity: text(s, 80) } } : {}));
  },
  key(r, id, key, f, up) {
    if (!okBind(key)) throw new Error('a key looks like "F8" or "Ctrl+Shift+KeyP"'); if (!isFn(f)) throw new Error("a function is missing"); if (r.keys.size >= 8) throw new Error("at most 8 keys");
    const k = "px" + String(++keyN).split("").map((c) => "abcdefghij"[+c]).join(""); r.keys.set(Number(id), k); useExtra.setState((s) => ({ keys: { ...s.keys, [k]: { bind: key, name: r.x.name, down: () => r.tell({ t: "fn", f: f.$f, a: [] }), up: isFn(up) ? () => r.tell({ t: "fn", f: up.$f, a: [] }) : undefined } } }));
  },
  panel(r, o) { if (!o) { if (usePanel.getState().p?.key === r.x.key) usePanel.setState({ p: null }); return; } if (!r.x.files.panel.trim()) throw new Error("this plugin has no page of its own (panel.html)"); const p = usePanel.getState().p; if (p && p.key !== r.x.key && !r.often("panel", 1, 5000)) return; usePanel.setState({ p: { key: r.x.key, title: text(o.title, 80) || r.x.name, w: Number(o.width) || 0, h: Number(o.height) || 0 } }); },
  panelPost(r, x) { if (!r.panel) throw new Error("the page isn't open"); r.panel.postMessage({ x }); },
  async local(r, port, path, o) { const n = native(); if (!n) throw old(); mayPort(r, port); return n.request({ port, path: text(path, 2000), method: o?.method === "POST" ? "POST" : "GET", body: text(o?.body, 1e6), headers: o?.headers && typeof o.headers === "object" ? o.headers : {}, https: !!o?.https }); },
  async listen(r, port) { const n = native(); if (!n) throw old(); mayPort(r, port); if (!(await n.listen(port, r.x.key))) throw new Error(`port ${port} is in use`); r.ports.add(port); },
  async notify(r, title, body) {
    if (r.often("notify", 4, 60000)) return; const p = { kind: "plugin", title: r.x.name, body: [text(title, 100), text(body, 300)].filter(Boolean).join("\n"), link: "/app" };
    if (desktop) return desktop.notify!(p); if (document.hasFocus()) return API.toast(r, title, body); if (!android && (await pushState().catch(() => "")) === "on" && Notification.permission === "granted") new Notification(p.title, { body: p.body });
  },
  async sound(r, src, vol) { if (r.often("sound", 10, 2000)) return; if (!/^data:audio\/[\w.+-]+[;,]/.test(src) || src.length > 3e6) throw new Error("a sound is a data:audio/… address, up to 2 MB"); const a = new Audio(src); a.volume = Math.max(0, Math.min(1, Number(vol) || 1)); await a.play(); },
  copy(_r, s) { if (!navigator.userActivation?.isActive) throw new Error("only right after a press"); copy(text(s, 100000)); },
  async open(r, url) { let u: URL; try { u = new URL(url); } catch { throw new Error("not an address"); } if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("only web addresses"); if (r.often("open", 3, 30000)) return; if (await confirm(t("pl_opens", { name: r.x.name, url: u.href.slice(0, 200) }), t("open"), false)) window.open(u.href, "_blank", "noopener"); },
};
let keyN = 0;
const mayPort = (r: Run, port: number) => { if (!r.x.ports.includes(port)) throw new Error(`port ${port} isn't on this plugin's list`); };
// Words of a setting: a text, or one per language.
function words(v: unknown): string { if (v && typeof v === "object") { const o = v as Record<string, unknown>, l = getLang(); return text(o[l] ?? o[l.split("-")[0]] ?? o.en ?? Object.values(o)[0], 300); } return text(v, 300); }
function dropKeys(r: Run) { if (!r.keys.size) return; const gone = new Set(r.keys.values()); r.keys.clear(); useExtra.setState((s) => ({ keys: Object.fromEntries(Object.entries(s.keys).filter(([k]) => !gone.has(k))) })); }

// ---------- settings ----------
const values = (x: Installed) => Object.fromEntries(Object.entries(x.settings || {}).map(([k, d]) => [k, x.saved?.[k] ?? d.value]));
export async function setSetting(key: string, k: string, v: unknown) { const x = useInstalled.getState().list.find((y) => y.key === key); if (!x) return; const next = { ...x, saved: { ...x.saved, [k]: v } }, r = runs.get(key); if (r) { r.x = next; r.tell({ t: "ev", n: "settings", v: values(next) }); } await patch(key, { saved: next.saved }); }

// ---------- looks ----------
function style(r: Run, css: string) { const main = r.x.files.style; if (!r.css) { r.css = document.createElement("style"); r.css.dataset.plugin = r.x.id; document.head.append(r.css); } r.css.textContent = css === main ? css : main + "\n" + css; (r.css.sheet || r.css).disabled = usePlug.getState().safe > 0; }
const hides = () => setHides([...runs.values()].flatMap((r) => [...r.hides.values()]));
usePlug.subscribe((s, o) => { if (!!s.safe !== !!o.safe) for (const r of runs.values()) if (r.css?.sheet) r.css.sheet.disabled = s.safe > 0; });

// ---------- the open chat ----------
function show() {
  const l = all().filter((r) => r.hears.has("show") && r.has("show")), room = openRoom(); if (!l.length || !room) return;
  for (const r of l) for (const m of room.msgs.slice(-150)) {
    if (!m.id || !m.text || SYS.has(m.type) || m.type === "e2e" || r.marks.get(m.id)?.src === m.text) continue; r.marks.set(m.id, { src: m.text, r: r.marks.get(m.id)?.r || null });
    void r.ask({ t: "ev", n: "show", v: plain(m, login()) }, 30000).then((v) => { if (r.dead) return; r.marks.set(m.id, { src: m.text, r: v && typeof v === "object" ? clean(r, v as Record<string, unknown>) : typeof v === "string" ? { text: v.slice(0, 8000), by: r.x.name } : null }); merge(); });
  }
}
const clean = (r: Run, v: Record<string, unknown>): Mark => ({ by: r.x.name, ...(typeof v.text === "string" && { text: v.text.slice(0, 8000) }), ...(!!v.note && { notes: [{ plug: r.x.key, node: v.note as Node }] }), ...(typeof v.color === "string" && { color: v.color }), ...(v.hide === true && { hide: true }) });
let due = 0;
function merge() {
  if (due) return; due = requestAnimationFrame(() => { due = 0;
    const marks: Record<number, Mark> = {}; for (const r of all()) for (const [id, { r: m }] of r.marks) if (m) { const o = marks[id]; marks[id] = o ? { ...o, ...m, notes: [...(o.notes || []), ...(m.notes || [])], by: o.by + ", " + m.by } : m; } usePlug.setState({ marks }); });
}
// Everything typed passes through here before it goes out; a plugin that takes too long is skipped.
function before() {
  const l = all().filter((r) => r.hears.has("beforeSend") && r.has("send"));
  usePlug.setState({ before: !l.length ? null : async (s, room) => { let v = s; for (const r of l) { if (r.dead) continue; const a = await r.ask({ t: "ev", n: "beforeSend", v: { text: v, chat: plainRoom(useStore.getState().rooms[room]) } }, 1500); if (a === false) { toast({ kind: "info", title: t("pl_stopped_msg", { name: r.x.name }) }); return false; } if (typeof a === "string" && a.trim()) v = a.trim().slice(0, 4000); } return v; } });
}
const event = (n: string, v: unknown) => { for (const r of runs.values()) if (r.hears.has(n) && r.has(HEAR[n])) r.tell({ t: "ev", n, v }); };
let was = "", top = 0;
useStore.subscribe((s, o) => {
  if (!runs.size || (s.rooms === o.rooms && s.room === o.room)) return; const room = openRoom(), id = room?.room || "", real = room?.msgs || [], max = real.reduce((a, m) => Math.max(a, m.id || 0), 0);
  if (id !== was) { was = id; top = max; event("chat", plainRoom(room)); show(); return; }
  if (max > top) { const fresh: Msg[] = real.filter((m) => m.id > top && Date.now() - m.ts < 60000 && !SYS.has(m.type)); top = max; for (const m of fresh) event("message", plain(m, login())); }
  if (s.rooms[id] !== o.rooms[id]) show();
});

// ---------- calls and games ----------
function callState() { const s = useCall.getState(); if (s.phase !== "active") return { on: false, people: [] }; const m = useStore.getState().me!; return { on: true, title: s.title, kind: s.kind, since: s.since, mic: s.mic, deaf: s.deaf, people: [{ login: m.login, name: m.name, me: true, mic: s.mic, cam: s.cam, screen: s.sharing, speaking: s.mic && level(m.login) > 0.12 }, ...s.peers.map((p) => ({ login: p.login, name: p.name, me: false, mic: p.mic, cam: p.cam, screen: p.screen, speaking: p.mic && level(p.login) > 0.12 }))] }; }
let told = "", callT = 0;
function callOn() { const want = [...runs.values()].some((r) => r.hears.has("call")); clearInterval(callT); callT = 0; told = ""; if (want) callT = window.setInterval(() => { if (![...runs.values()].some((r) => r.hears.has("call"))) return clearInterval(callT); const v = callState(), k = JSON.stringify(v); if (k !== told) { told = k; event("call", v); } }, 200); }
useMine.subscribe((s) => event("game", s.acts));
native()?.on((port, x) => { for (const r of runs.values()) if (r.ports.has(port)) r.tell({ t: "ev", n: "local:" + port, v: x }); });
export function panelOpen(key: string, port: MessagePort | null) { const r = runs.get(key); if (r) { r.panel = port; if (!port) r.tell({ t: "ev", n: "panel", v: { closed: true } }); } }
export const panelSaid = (key: string, x: unknown) => runs.get(key)?.tell({ t: "ev", n: "panel", v: x });
export const itemOf = (key: string) => runs.get(key)?.x;

// ---------- the workshop's side: getting, updating, removing ----------
export type Pub = Omit<Installed, "key" | "login" | "files" | "on" | "at" | "shot" | "id"> & { id: number; about: string; news?: string; shots: string[]; installs: number; at: number; mine?: boolean };
const from = (p: Pub, files: PFiles, was?: Installed): Installed => ({ key: `${login()}/${p.id}`, login: login(), id: String(p.id), v: p.v, name: p.name, owner: p.owner, ownerName: p.ownerName, tags: p.tags, perms: p.perms, hosts: p.hosts, ports: p.ports, size: p.size, level: p.level, mobile: p.mobile, shot: p.shots[0] || "", files, on: was?.on ?? true, at: was?.at || Date.now(), settings: was?.settings, saved: was?.saved });
export async function install(id: number, update = false) {
  const l = login(); if (!useInstalled.getState().ready) await loadAll(l); const r = await api<{ plugin: Pub; files: PFiles }>(`/api/v2/plugins/${id}/files${update ? "?update=1" : ""}`), was = useInstalled.getState().list.find((x) => x.id === String(id)), x = from(r.plugin, r.files, was); if (!update) x.on = true;
  await keep(x); useInstalled.setState((s) => { const newer = { ...s.newer }; delete newer[x.key]; return { newer }; }); if (x.on && useInstalled.getState().master) start(x); return x;
}
export async function remove(key: string) { const x = useInstalled.getState().list.find((y) => y.key === key); stop(key); if (x) { await drop(x); forgetData(key); } }
export async function turn(key: string, on: boolean) { await patch(key, { on, off: undefined }); const x = useInstalled.getState().list.find((y) => y.key === key); if (on && x && useInstalled.getState().master) start(x); else { stop(key); setState(key, null); } }
export async function check() {
  const list = useInstalled.getState().list.filter((x) => !x.test); if (!list.length) return; let r: { items: { id: number; v: number; removed: boolean; perms?: Perm[]; hosts?: string[]; ports?: number[] }[] }; try { r = await api("/api/v2/plugins/state", { ids: list.map((x) => Number(x.id)) }); } catch { return; }
  for (const x of list) {
    const s = r.items.find((y) => String(y.id) === x.id); if (!s) continue;
    if (s.removed) { if (x.off !== "removed") { stop(x.key); await patch(x.key, { on: false, off: "removed" }); toast({ kind: "error", title: t("pl_taken", { name: x.name }) }); } continue; }
    if (x.off === "removed") await patch(x.key, { off: undefined }); if (s.v <= x.v) continue;
    // A new version that may do nothing new comes by itself; for more rights the person is asked.
    if ((s.perms || []).every((p) => x.perms.includes(p)) && (s.hosts || []).every((h) => x.hosts.includes(h)) && (s.ports || []).every((p) => x.ports.includes(p))) await install(Number(x.id), true).catch(() => {});
    else if (!useInstalled.getState().newer[x.key]) { useInstalled.setState((o) => ({ newer: { ...o.newer, [x.key]: s.v } })); toast({ kind: "info", title: t("pl_newer", { name: x.name }), action: { label: t("open"), run: () => go("/app/plugins/installed") } }); }
  }
}
setInterval(() => void check(), 4 * 36e5);
// Trying one out while writing it (or, for an admin, before letting it through): it runs until the app is closed.
export let triedAt = "/app/plugins";
export function tryOut(p: { name: string; perms: Perm[]; hosts: string[]; ports: number[]; files: PFiles; size: number; level: number }, at = location.pathname) {
  triedAt = at; const key = login() + "/test", was = useInstalled.getState().list.find((x) => x.key === key); useInstalled.setState((s) => ({ log: s.log.filter((l) => l.id !== key) }));
  const x: Installed = { key, login: login(), id: "test", v: 0, owner: login(), ownerName: "", tags: [], mobile: true, shot: "", on: true, at: Date.now(), test: true, saved: was?.saved, ...p }; void keep(x); start(x); return key;
}
export const stopTry = () => { const x = useInstalled.getState().list.find((y) => y.test); if (x) { stop(x.key); void drop(x); } };
