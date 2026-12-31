// What the screens draw. The server is the source of truth: this is a copy of its answers plus
// the messages of mine it hasn't confirmed yet (the outbox).
import { create } from "zustand";
import { io, type Socket } from "socket.io-client";
import { allOut, dropOut, getKv, keepOut, roomAt, wanted, wipe } from "./copy";
import { HEAVY, smaller } from "./picture";
import { api, ApiError, getBearer, setBearer, upload, uploadPreview, whenSignedOut, type Uploaded } from "./api";
import { errText, t, type Key } from "./i18n";
import { getRoute, getUnder, go } from "./router";
import { messageSound, ui } from "./sound";
import { encrypt, isSecret, remember as rememberText } from "./e2e";
import type { Local } from "../files/disk";
import { findChannel, serverCount } from "./servers";
import type { Channel, Chat, Me, Msg, Notif, People, Prefs, Push, Room, Server, Status } from "./types";

export type Toast = { id: number; kind: "info" | "error" | "ok" | "message"; title: string; body?: string; link?: string; login?: string; hook?: number; action?: { label: string; run: () => void } };
type State = {
  phase: "loading" | "auth" | "ready" | "down"; me: Me | null; chats: Chat[]; servers: Server[]; people: People; prefs: Prefs; push: Push; pushKey: string; maxFile: number; maxImage: number;
  alerts: number; notifs: Notif[] | null; notifsMore: boolean; warnings: { id: number; text: string }[];
  stale: boolean;   // drawn from the copy on this device, the server hasn't answered yet
  live: boolean; everLive: boolean; todo: number;   // todo: open reports and new feedback, admins only
  room: string; rooms: Record<string, Room>; roomError: { key: string; code: string; data: any } | null;
  typing: Record<string, Record<string, { name: string; kind: string; at: number }>>; toasts: Toast[]; ava: Record<string, number>;
};
const EMPTY: People = { friends: [], incoming: [], sent: [], blocked: [], invites: [], asks: [] };
export const useStore = create<State>(() => ({
  phase: "loading", me: null, chats: [], servers: [], people: EMPTY, prefs: { friendReq: "everyone", groupAdd: true, readReceipts: true, dmOpen: false, groupAuto: true }, push: {}, pushKey: "", maxFile: 75 * 1048576, maxImage: 300 * 1048576,
  alerts: 0, notifs: null, notifsMore: false, warnings: [], stale: false, live: false, everLive: false, todo: 0, room: "", rooms: {}, roomError: null, typing: {}, toasts: [], ava: {},
}));
const get = useStore.getState, set = useStore.setState;

// ---------- toasts ----------
let toastId = 0;
export function toast(x: Omit<Toast, "id">, ms = x.kind === "error" ? 6000 : 4500) {
  const id = ++toastId; if (x.kind === "error") ui("error"); else if (x.kind === "ok") ui("good");
  set((s) => ({ toasts: [{ ...x, id }, ...s.toasts.filter((o) => o.title !== x.title || o.body !== x.body)].slice(0, 4) }));
  setTimeout(() => dismiss(id), ms);
}
export const dismiss = (id: number) => set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) }));
export function fail(e: unknown) {
  const code = e instanceof ApiError ? e.code : "server_error"; if (code === "aborted" || code === "unauth") return;
  toast({ kind: "error", title: errText(code).replace("{n}", String(Math.round(get().maxFile / 1048576))) });
}
// Run an action, show its error if it has one; true = it worked.
export async function act(p: Promise<unknown>, okText?: string) { try { await p; if (okText) toast({ kind: "ok", title: okText }); return true; } catch (e) { fail(e); return false; } }

// ---------- session ----------
// No answer: the chats kept on this device, if there are any (copy.ts).
async function fromCopy() {
  const l = accounts()[0]?.login; if (get().phase !== "loading" || !wanted(l)) return false;
  const b = await getKv<any>(l, "boot"); if (!b || get().phase !== "loading") return false;
  const off = <T extends { status?: Status }>(x: T): T => (x.status ? { ...x, status: "offline" } : x);
  set({ ...b, phase: "ready", stale: true, me: { ...b.me, admin: false }, warnings: [], chats: b.chats.map((c: Chat) => ({ ...off(c), call: 0 })), servers: (b.servers || []).map((s: Server) => ({ ...s, channels: s.channels.map((c) => ({ ...c, people: [] })) })), people: { ...EMPTY, ...b.people, friends: b.people.friends.map(off) } });
  await restoreOut(); return true;
}
let retryT = 0;
export async function boot(first = false) {
  const slow = first ? setTimeout(() => void fromCopy(), 4000) : 0; if (first) clearTimeout(retryT);
  try {
    const b = await api("/api/v2/boot"); clearTimeout(slow); if (!first && get().me && b.me.login !== get().me!.login) return location.replace("/app");   // another window switched the account
    dispatchEvent(new CustomEvent("dialog-boot", { detail: b }));
    set((s) => ({
      phase: "ready", me: b.me, people: { ...EMPTY, ...b.people }, prefs: b.prefs, push: b.push, pushKey: b.pushKey, maxFile: b.maxFile, maxImage: b.maxImage || b.maxFile, alerts: b.alerts, todo: b.todo || 0, warnings: b.warnings, servers: b.servers || [],
      chats: b.chats.map((c: Chat) => ({ ...c, mention: s.chats.find((o) => o.room === c.room)?.mention && c.unread > 0 })),
    }));
    if (first) { connect(); remember(b.me); void restoreOut(); void import("./push").then((p) => p.pushRefresh()); }
  } catch (e) {
    clearTimeout(slow); if (e instanceof ApiError && e.status === 401) return signedOut();
    if (!first) return; if (get().phase === "loading" && !(await fromCopy()) && get().phase === "loading") set({ phase: "down" });
    if (get().phase !== "auth" && !sock) retryT = window.setTimeout(() => void boot(true), 3000);
  }
}
let bootT = 0;
export const refresh = () => { clearTimeout(bootT); bootT = window.setTimeout(() => boot(), 250); };
export function signedOut() {
  if (get().phase === "auth") return;
  clearTimeout(retryT); setBearer(null); sock?.disconnect(); sock = null; outbox.clear(); restored = false;
  dispatchEvent(new Event("dialog-signed-out"));
  set({ phase: "auth", me: null, chats: [], servers: [], rooms: {}, room: "", people: EMPTY, notifs: null, alerts: 0, live: false, everLive: false, stale: false, warnings: [] });
  const r = getRoute(), here = location.pathname + location.search;
  if (r.view !== "auth") go("/app/login" + (r.view === "home" ? "" : "?next=" + encodeURIComponent(here)), { replace: true });
}
whenSignedOut(() => { void wipe(get().me?.login || accounts()[0]?.login); signedOut(); });   // ended from another device, or run out: the copy here goes too
export async function signedIn(token: string, next: string) {
  setBearer(token); set({ phase: "loading" });
  go(next.startsWith("/app") ? next : "/app", { replace: true });
  await boot(true);
  if (next.startsWith("/go/")) { const { openLink } = await import("./router"); void openLink(next); }
}
// The server has already deleted it and ended its sessions; this device forgets it and opens what's left.
export async function accountGone() { dispatchEvent(new Event("dialog-signing-out")); const l = get().me?.login; await wipe(l); keepAccounts(accounts().filter((a) => a.login !== l)); go("/app", { replace: true }); signedOut(); toast({ kind: "ok", title: t("del_acc_done") }); await boot(true); }
export async function signOut() { dispatchEvent(new Event("dialog-signing-out")); const l = get().me?.login; await act(api("/api/logout", {})); await wipe(l); keepAccounts(accounts().filter((a) => a.login !== l)); signedOut(); await boot(true); }

// Accounts used on this device (names only; the sessions are HttpOnly cookies). Shared with the classic app.
export type Acc = { login: string; name: string; token?: string };
export const accounts = (): Acc[] => { try { return JSON.parse(localStorage.getItem("dialog_accounts") || "[]"); } catch { return []; } };
export const MAX_ACCOUNTS = 5;
const keepAccounts = (l: Acc[]) => localStorage.setItem("dialog_accounts", JSON.stringify(l.slice(0, MAX_ACCOUNTS)));
function remember(me: Me, clean = false) { const tk = getBearer(); if (clean) keepAccounts(accounts().map(({ login, name }) => ({ login, name }))); keepAccounts([{ login: me.login, name: me.name, ...(tk ? { token: tk } : {}) }, ...accounts().filter((a) => a.login !== me.login)]); }
export async function switchAccount(login: string) {
  const a = accounts().find((x) => x.login === login);
  try { await api("/api/session/activate", { login }); setBearer(a?.token || null); location.href = "/app"; return true; } catch { keepAccounts(accounts().filter((x) => x.login !== login)); return false; }
}
// The server says which accounts are really signed in here; a native shell may hold more by token.
export async function loadAccounts(): Promise<Acc[]> {
  try {
    const { accounts: real } = await api("/api/session/accounts") as { accounts: Acc[] }, old = accounts(), tok = (l: string) => old.find((x) => x.login === l)?.token;
    keepAccounts([...real.map((a) => ({ ...a, ...(tok(a.login) ? { token: tok(a.login) } : {}) })), ...old.filter((a) => a.token && !real.some((x) => x.login === a.login))]);
  } catch {}
  return accounts();
}
export async function dropAccount(login: string) { await act(api("/api/session/signout", { login })); await wipe(login); keepAccounts(accounts().filter((x) => x.login !== login)); }

// ---------- live connection ----------
let sock: Socket | null = null;
export const socket = () => sock;
const listeners: [string, (...d: any[]) => void][] = [];
export const on = (ev: string, f: (d: any, ...more: any[]) => void) => { listeners.push([ev, f]); };
const readyHooks: (() => void)[] = [];
export const onReady = (f: () => void) => { readyHooks.push(f); };
export const setStatus = (s: Status) => { set((x) => ({ me: { ...x.me!, status: s } })); emit("set-status", s); };
export const emit = (ev: string, d?: unknown) => { sock?.emit(ev, d); };

function connect() {
  sock?.disconnect();
  const s = (sock = io({ transports: ["websocket", "polling"], reconnectionDelay: 500, reconnectionDelayMax: 5000 }));
  s.on("connect", () => s.emit("identify", { token: getBearer() || undefined, login: get().me?.login }, (_: boolean, who?: { login: string; token: boolean }) => {
    // The apps also carry a token. One of an account used before must not speak for this one, nor be kept under its name.
    if (who && getBearer() && !who.token) { setBearer(null); if (get().me?.login === who.login) remember(get().me!, true); }
    if (who && get().me && who.login !== get().me!.login) return location.replace("/app");   // signed out or switched in another window
    const again = get().everLive || get().stale;
    set({ live: true, everLive: true, stale: false });
    tellAway(true);
    if (get().room) joinRoom(get().room);
    readyHooks.forEach((f) => f());
    flush();
    if (again) { refresh(); reload(); }   // catch up on what was missed
  }));
  s.on("disconnect", () => set({ live: false }));
  // The server wants to see this browser's key (public/js/device-key.js).
  s.on("prove", (n: string, cb: (sig: string) => void) => void window.DialogKey?.answer(n).then(cb, () => {}));
  s.on("connect_error", (e: Error) => { if (e.message === "prove") Promise.resolve(window.DialogKey?.prove()).then((ok) => (sock !== s ? 0 : ok ? s.connect() : void boot()), () => setTimeout(() => sock === s && s.connect(), 3000)); });
  for (const [ev, f] of listeners) s.on(ev, f);
}
// The system says the network is gone: say so now, not when the next ping fails half a minute later.
addEventListener("offline", () => sock?.io.engine?.close());
addEventListener("online", () => { if (sock && !sock.connected) sock.connect(); else if (!sock && (get().stale || get().phase === "down")) void boot(true); });
document.addEventListener("visibilitychange", () => { if (!document.hidden) { if (sock && !sock.connected) sock.connect(); maybeRead(); } });
addEventListener("focus", () => { tellAway(); maybeRead(); }); addEventListener("blur", () => tellAway()); document.addEventListener("visibilitychange", () => tellAway());
// The server only skips the phone's notification for a chat somebody is really looking at.
let away: boolean | null = null;
function tellAway(force = false) { const v = document.hidden || !document.hasFocus(); if (force || v !== away) { away = v; sock?.emit("away", v); } }

// ---------- the open chat ----------
const patchRoom = (room: string, f: (r: Room) => Partial<Room>) => set((s) => (s.rooms[room] ? { rooms: { ...s.rooms, [room]: { ...s.rooms[room], ...f(s.rooms[room]) } } } : {}));
export { patchRoom };
const patchChat = (room: string, p: Partial<Chat>) => set((s) => ({ chats: s.chats.map((c) => (c.room === room ? { ...c, ...p } : c)) }));
const patchChannel = (room: string, f: (c: Channel) => Partial<Channel>) => set((s) => (findChannel(s.servers, room) ? { servers: s.servers.map((x) => (x.channels.some((c) => c.room === room) ? { ...x, channels: x.channels.map((c) => (c.room === room ? { ...c, ...f(c) } : c)) } : x)) } : {}));
function joinRoom(room: string) { sock?.emit("join", { room, token: getBearer() || undefined, login: get().me?.login, light: true }, (r: any) => { if (get().room !== room) return; if (r?.error) return void boot(); const x = get().rooms[room]; if (r?.fresh && x && !x.newer && !x.msgs.some((m) => m.id >= r.fresh)) { reload(); refresh(); } }); }

let openSeq = 0;
// `path` is the address; the server says which room it is and what's in it. A chat opened before
// is drawn from memory at once and replaced by the fresh answer when it lands.
export async function openPath(path: string, key: string) {
  const seq = ++openSeq, known = Object.values(get().rooms).find((r) => r.link === key), msg = Number(new URL(path, location.origin).searchParams.get("m")) || 0;
  set({ roomError: null }); const me = get().me?.login, gone = !get().live && (get().stale || get().everLive), copy = !known && gone && wanted(me) ? await roomAt(me!, key) : undefined; if (seq !== openSeq) return;
  if (copy) set((s) => ({ room: copy.room, rooms: { ...s.rooms, [copy.room]: { ...copy, msgs: withPending(copy.msgs, copy.room), ...(msg && copy.msgs.some((m) => m.id === msg) ? { focus: msg, focusTick: 1 } : {}) } } }));
  else if (known) {
    if (get().room !== known.room) { set({ room: known.room }); joinRoom(known.room); }
    if (msg && known.msgs.some((m) => m.id === msg)) patchRoom(known.room, (r) => ({ focus: msg, focusTick: (r.focusTick || 0) + 1 }));
  } else if (get().room) set({ room: "" });
  try {
    const r: Room & { call: { count: number } } = await api("/api/v2/open?path=" + encodeURIComponent(path));
    if (seq !== openSeq) return;
    const chat = get().chats.find((c) => c.room === r.room) || findChannel(get().servers, r.room)?.c, prev = get().rooms[r.room];
    const readTo = prev ? prev.readTo : firstUnread(r, chat?.unread || 0);
    set((s) => ({ room: r.room, rooms: { ...s.rooms, [r.room]: { ...r, readTo: get().room === r.room && prev ? prev.readTo : readTo, focusTick: (prev?.focusTick || 0) + (r.focus ? 1 : 0), msgs: withPending(r.msgs, r.room) } } }));
    if (!known) joinRoom(r.room);
    patchChat(r.room, { name: r.name, call: r.call.count });
    maybeRead();
  } catch (e) {
    if (seq !== openSeq) return;
    if (e instanceof ApiError && e.status !== 0 && e.status !== 401 && !(e.status >= 502 && e.status <= 504)) { if (known) set((s) => { const rooms = { ...s.rooms }; delete rooms[known.room]; return { rooms, room: "" }; }); set({ roomError: { key, code: e.code, data: e.data } }); }
    else if (!known && !copy) setTimeout(() => { if (seq === openSeq) void openPath(path, key); }, 2500);
  }
}
// Where the "new messages" line goes: the id of the last message already read.
function firstUnread(r: Room, n: number) { if (!n) return 0; const theirs = r.msgs.filter((m) => m.fromLogin !== get().me?.login && !SYS.has(m.type)); const f = theirs[Math.max(0, theirs.length - n)]; const i = r.msgs.indexOf(f); return i > 0 ? r.msgs[i - 1].id : 0; }
export const SYS = new Set(["call_started", "call_ended", "call_missed", "join", "leave"]);
export function leaveRoom() { openSeq++; if (get().room) { patchRoom(get().room, () => ({ readTo: 0 })); set({ room: "" }); emit("leave"); } set({ roomError: null }); }
export function reload() { const r = get().room ? getUnder() : getRoute(); if (r.view === "chat") void openPath(r.key, r.key); }
const withPending = (msgs: Msg[], room: string) => { const have = new Set(msgs.map((m) => m.id)); return [...msgs, ...[...outbox.values()].filter((o) => o.msg.room === room && !have.has(o.msg.id)).map((o) => o.msg)]; };

const loadingRoom = new Set<string>();
export async function loadOlder(room: string) { return page(room, "before"); }
export async function loadNewer(room: string) { return page(room, "after"); }
async function page(room: string, dir: "before" | "after") {
  const r = get().rooms[room]; if (!r || loadingRoom.has(room) || !(dir === "before" ? r.more : r.newer)) return;
  const real = r.msgs.filter((m) => m.id); const edge = dir === "before" ? real[0] : real.at(-1); if (!edge) return;
  loadingRoom.add(room);
  try {
    const p = await api(`/api/v2/history?room=${encodeURIComponent(room)}&${dir}=${edge.id}`);
    patchRoom(room, (x) => { const have = new Set(x.msgs.map((m) => m.id)), add = p.msgs.filter((m: Msg) => !have.has(m.id)); return dir === "before" ? { msgs: [...add, ...x.msgs], more: p.more } : { msgs: [...x.msgs, ...add], newer: p.newer }; });
  } catch { /* scrolling again retries */ } finally { loadingRoom.delete(room); }
}
export async function toLatest(room: string) { const r = get().rooms[room]; if (r?.newer) await openPath(r.link, r.link); }

// ---------- read state ----------
let atBottom = true;
export function setAtBottom(v: boolean) { atBottom = v; if (v) maybeRead(); }
const readSent = new Map<string, number>();
export function maybeRead() {
  const r = get().rooms[get().room]; if (!r || document.hidden || !document.hasFocus() || !atBottom || r.newer || !get().live || getRoute().view !== "chat") return;
  const id = Math.max(0, ...r.msgs.map((m) => m.id || 0)); if (!id || (readSent.get(r.room) || 0) >= id) return;
  readSent.set(r.room, id); emit("read", { room: r.room, id }); patchChat(r.room, { unread: 0, mention: false }); patchChannel(r.room, () => ({ unread: 0, pings: 0 }));
}

// ---------- sending ----------
export type Draft = { text?: string; file?: File | Blob | Local; name?: string; voice?: boolean; asFile?: boolean; gif?: string; sticker?: string; stickerName?: string; forwardOf?: number; reply?: Msg | null; link?: string; as?: { id: number; name: string } | null; once?: { up?: Promise<Uploaded> }; seeOnce?: boolean };   // seeOnce: can be opened a single time (views/Once.tsx); once: the same file goes to several chats and is uploaded a single time; as: the webhook bot this is written as; link: a GIF, picture or film somewhere on the web, sent as if it were attached
type Out = { msg: Msg; d: Draft; up?: Uploaded; big?: boolean; share?: string; envelope?: string; busy: boolean; cancel?: () => void; kept?: boolean };   // kept: also in the copy on this device, so closing the app loses nothing
const outbox = new Map<string, Out>();
const kindOf = (d: Draft) => (d.gif ? "gif" : d.sticker ? "sticker" : d.file ? (d.voice ? "audio" : !d.asFile && /^(image|video|audio)\//.test(d.file.type) ? d.file.type.split("/")[0] : "file") : "text");
const setMsg = (o: Out, p: Partial<Msg>) => { o.msg = { ...o.msg, ...p }; patchRoom(o.msg.room, (r) => ({ msgs: r.msgs.map((m) => (m.localId === o.msg.localId && !m.id ? o.msg : m)) })); };

// Pictures may be bigger than other files (the server checks that they are pictures); sent "as a file" they are files.
export const limitOf = (f: { type: string }, asFile?: boolean) => (!asFile && /^image\/(png|jpeg|gif|webp|avif|bmp)$/.test(f.type) ? get().maxImage : get().maxFile);
export function send(room: string, d: Draft) {
  const me = get().me; if (!me) return;
  // Over the limit it stays on this device and goes from here to whoever downloads it (src/files).
  const big = !!d.file && d.file.size > limitOf(d.file, d.asFile); if (big && d.as) return fail(new ApiError("sv_hook_big", 0, null)); if (big && !("name" in d.file!)) return fail(new ApiError("file_too_big", 0, null));
  if (d.file && !d.file.size) return fail(new ApiError("empty", 0, null));
  const localId = crypto.randomUUID(), blob = d.file && !big && !d.asFile && !d.seeOnce && /^(image|video|audio)\//.test(d.file.type) ? URL.createObjectURL(d.file as Blob) : undefined;
  const msg: Msg = {
    id: 0, localId, room, fromLogin: d.as ? null : me.login, name: d.as?.name || me.name, ...(d.as && { hook: d.as.id }), ts: Date.now(), type: big ? "file" : d.seeOnce ? "once" : kindOf(d), text: d.seeOnce ? "" : (d.text || "").trim(), media: d.gif || d.sticker || blob || null, blob, state: "sending", progress: d.file ? 0 : undefined,
    mediaName: d.seeOnce ? kindOf(d) : d.voice ? "voice" : d.name || (d.file as File)?.name || d.stickerName || null, mediaSize: d.file?.size, ...(d.reply ? { replyTo: d.reply.id, replyName: d.reply.name, replyType: d.reply.type, replyText: d.reply.text } : {}),
  };
  const o: Out = { msg, d, big, busy: false }; outbox.set(localId, o);
  patchRoom(room, (r) => ({ msgs: [...r.msgs, msg] }));
  void store(o).then(() => deliver(o));
}
// Secret texts are left out: they could only be kept unencrypted. So are files that go from device to device.
async function store(o: Out) {
  const l = get().me?.login; if (!wanted(l) || o.big || isSecret(o.msg.room) || (o.d.file && o.d.file.size > 25 * 1048576)) return;
  const { blob, ...msg } = o.msg; o.kept = await keepOut(l!, { localId: msg.localId!, msg: blob ? { ...msg, media: null } : msg, d: { ...o.d, once: undefined } }); if (!outbox.has(msg.localId!)) void dropOut(l!, msg.localId!);
}
let restored = false;
async function restoreOut() {
  const l = get().me?.login; if (restored || !wanted(l)) return; restored = true;
  for (const w of (await allOut(l!)).sort((a, b) => a.msg.ts - b.msg.ts)) {
    if (outbox.has(w.localId)) continue; const f = w.d.file as File | undefined, blob = f && !["file", "once"].includes(w.msg.type) ? URL.createObjectURL(f) : undefined;
    const o: Out = { msg: { ...w.msg, state: "sending", error: undefined, ...(blob ? { blob, media: blob } : {}) }, d: w.d, busy: false, kept: true }; outbox.set(w.localId, o); patchRoom(o.msg.room, (r) => ({ msgs: [...r.msgs, o.msg] }));
  }
  if (get().live) flush();
}
export async function forward(room: string, id: number) {
  const localId = crypto.randomUUID();
  const r = await ask({ room, localId, forwardOf: id }); if (r.error) { fail(new ApiError(r.error, 0, null)); return false; }
  if (r.msg) take(r.msg); return true;
}
export async function sendShare(room: string, share: string) { const r = await ask({ room, localId: crypto.randomUUID(), share }); if (r.error || !r.msg) { fail(new ApiError(r.error || "network", 0, null)); return false; } take(r.msg); return true; }
const ask = (body: unknown): Promise<any> => new Promise((ok) => { if (!sock?.connected) return ok({ offline: true }); sock.timeout(15000).emit("send", body, (err: unknown, r: any) => ok(err ? { offline: true } : r)); });

async function deliver(o: Out) {
  if (o.busy) return; o.busy = true;
  try {
    const files = o.big ? await import("../files/swarm") : null;
    if (files && !o.share) {
      let shown = 0; const p = files.prepare(o.d.file as File | Local, (v) => { if (v - shown > 0.01 || v === 1) { shown = v; setMsg(o, { progress: v }); } });
      o.cancel = p.cancel; o.share = await p.done; o.cancel = undefined; setMsg(o, { progress: undefined });
    } else if (o.d.file && !o.big && !o.up) {
      let shown = 0;
      const shared = o.d.once?.up; if (shared) { try { o.up = await shared; } catch { return void setTimeout(() => void deliver(o), 1500); } setMsg(o, { progress: undefined }); }
      else {
      const u = upload(o.d.file as Blob, { name: (!o.d.seeOnce && o.msg.mediaName) || "file", voice: o.d.voice, asFile: o.d.asFile, onProgress: (p) => { if (p - shown > 0.02 || p === 1) { shown = p; setMsg(o, { progress: p }); } } });
      if (o.d.once) { o.d.once.up = u.done; u.done.catch(() => { if (o.d.once) o.d.once.up = undefined; }); } o.cancel = u.cancel; const up = await u.done; o.cancel = undefined;
      if (up.type === "image" && up.size > HEAVY && !o.d.seeOnce) { const small = await smaller(o.d.file as Blob); if (small && (await uploadPreview(up.id, small)) && o.msg.blob) { URL.revokeObjectURL(o.msg.blob); const blob = URL.createObjectURL(small); setMsg(o, { blob, media: blob }); } }
      o.up = up;
      setMsg(o, { progress: undefined });
      }
    }
    // The server fetches it once and keeps its own copy, so nobody's address reaches that site. If it can't, the link goes as text.
    if (o.d.link && !o.up) { try { const up = await api<Uploaded>("/api/v2/fetch-media", { url: o.d.link }); o.up = up; setMsg(o, { type: up.type as Msg["type"], text: "", media: up.media, mediaName: up.name, mediaSize: up.size }); } catch (e) { if (e instanceof ApiError && e.code === "network") throw e; } o.d = { ...o.d, link: undefined }; }
    const body: any = { room: o.msg.room, localId: o.msg.localId, text: o.d.seeOnce ? (o.d.text || "").trim() : o.msg.text, once: o.d.seeOnce, replyTo: o.msg.replyTo || undefined, upload: o.up?.id, share: o.share, gif: o.d.gif, sticker: o.d.sticker, name: o.d.stickerName, as: o.d.as?.id };
    if (isSecret(o.msg.room) && o.msg.type === "text") {
      const me = get().me!.login, peer = o.msg.room.slice(4).split("~").find((l) => l !== me)!;
      try { o.envelope ||= await encrypt(o.msg.text, me, peer); } catch { throw new ApiError("secret", 0, null); }
      body.text = o.envelope; body.e2e = true; delete body.replyText; rememberText(o.envelope!, o.msg.text);
    }
    const r = await ask(body);
    if (r.offline) return;                                    // stays "sending"; goes out on reconnect
    if (r.error === "upload_gone" && o.d.file) { o.up = undefined; o.d.once = undefined; o.share = undefined; o.busy = false; return void deliver(o); }
    if (r.error) throw new ApiError(r.error, 0, null);
    take(r.msg, o.msg.localId);
    if (files) void files.offer(o.share!, o.d.file as File | Local, r.msg, get().chats.find((c) => c.room === o.msg.room)?.link || get().rooms[o.msg.room]?.link || "");
  } catch (e) {
    const code = e instanceof ApiError ? e.code : "server_error";
    if (!outbox.has(o.msg.localId!)) return;                  // cancelled
    if (code === "network" || code === "unauth") return;
    if (!get().rooms[o.msg.room]) fail(e);                    // shared into a chat that isn't open: nobody would see the red mark
    setMsg(o, { state: "failed", progress: undefined, error: code === "secret" ? t("secret_fail") : errText(code).replace("{n}", String(Math.round(get().maxFile / 1048576))) });
  } finally { o.busy = false; }
}
// What waited goes out one after the other within a chat, so it arrives in the order it was written.
const flushing = new Set<string>();
function flush() {
  for (const room of new Set([...outbox.values()].map((o) => o.msg.room))) {
    if (flushing.has(room)) continue; flushing.add(room);
    void (async () => { for (const o of [...outbox.values()]) if (o.msg.room === room && o.msg.state === "sending" && outbox.has(o.msg.localId!)) await deliver(o); })().finally(() => flushing.delete(room));
  }
}
// An upload can fail while the socket stays up; try those again too.
setInterval(() => { if (get().live && outbox.size) flush(); }, 8000);
export function retry(localId: string) { const o = outbox.get(localId); if (o) { setMsg(o, { state: "sending", error: undefined }); void deliver(o); } }
export function discard(localId: string) {
  const o = outbox.get(localId); if (!o) return;
  outbox.delete(localId); if (o.kept) void dropOut(get().me!.login, localId); o.cancel?.(); if (o.msg.blob) URL.revokeObjectURL(o.msg.blob);
  patchRoom(o.msg.room, (r) => ({ msgs: r.msgs.filter((m) => m.localId !== localId || m.id) }));
}
addEventListener("beforeunload", (e) => { if ([...outbox.values()].some((o) => o.msg.state === "sending" && !(o.kept && !get().live))) e.preventDefault(); });

// A confirmed message: replaces my pending copy, or joins the end of the chat.
function take(m: Msg, localId = m.localId) {
  const o = localId ? outbox.get(localId) : undefined;
  if (o) { outbox.delete(localId!); if (o.kept) void dropOut(get().me!.login, localId!); if (o.msg.blob) setTimeout(() => URL.revokeObjectURL(o.msg.blob!), 60000); }
  patchRoom(m.room, (r) => {
    const msg: Msg = { ...m, id: Number(m.id), ts: Number(m.ts), reactions: m.reactions || {}, localId: localId || undefined, blob: o?.msg.blob };
    const i = r.msgs.findIndex((x) => x.id === msg.id || (localId && x.localId === localId && !x.id));
    if (i >= 0) return { msgs: r.msgs.map((x, k) => (k === i ? { ...msg, blob: msg.blob || x.blob, localId: msg.localId || x.localId, reactions: x.id ? x.reactions : msg.reactions } : x)) };
    if (r.newer) return {};                                   // looking at old history: the live end isn't loaded
    const at = r.msgs.findIndex((x) => !x.id);                // before anything still being sent
    return { msgs: at < 0 ? [...r.msgs, msg] : [...r.msgs.slice(0, at), msg, ...r.msgs.slice(at)] };
  });
}
export { take as takeMessage };

// ---------- what the server tells us ----------
const mine = (l?: string | null) => !!l && l === get().me?.login;
on("message", (m: Msg) => {
  take(m); if (m.fromLogin) clearTyping(m.room, m.fromLogin);
  if (m.room === get().room) setTimeout(maybeRead, 60);
});
on("dm-ping", (p) => {
  const s = get(), c = s.chats.find((x) => x.room === p.room), openChat = s.room === p.room, looking = openChat && !document.hidden && document.hasFocus();
  if (c) patchChat(p.room, { last: p.last, ts: p.ts, unread: looking && atBottom ? 0 : Math.min(100, c.unread + 1), mention: c.mention || p.mention }); else refresh();
  if (s.me?.status === "dnd") return;
  if (c?.muted && !p.mention) return;
  if (!inQuiet()) messageSound({ mention: p.mention, openChat: looking });
  if (!looking && !document.hidden) toast({ kind: "message", title: c && c.kind !== "dm" ? `${p.fromName} · ${c.name}` : p.fromName, body: s.push.preview === false ? "" : preview(p.last), link: p.link, login: p.fromLogin });
});
// Servers: the list follows what the server says; quiet unless you asked for more or somebody means you.
let svT = 0, svOpen = false;
export function loadServers() { clearTimeout(svT); svT = window.setTimeout(async () => { const open = svOpen; svOpen = false; try { set({ servers: (await api<{ servers: Server[] }>("/api/v2/servers")).servers }); if (open) reload(); } catch { /* the next event or reconnect */ } }, 180); }
on("servers-changed", ({ id }) => { if (get().rooms[get().room]?.server?.id === id) svOpen = true; loadServers(); });
on("voice-live", ({ room, people }) => patchChannel(room, () => ({ people })));
on("server-pic", ({ id }) => set((s) => ({ ava: { ...s.ava, [id]: Date.now() } })));
on("channel-ping", (p) => {
  const s = get(), x = findChannel(s.servers, p.room), looking = s.room === p.room && !document.hidden && document.hasFocus(), seen = looking && atBottom; if (!x) return loadServers();
  patchChannel(p.room, (c) => ({ ts: p.ts, unread: seen ? 0 : Math.min(100, c.unread + 1), pings: seen ? 0 : c.pings + (p.mention ? 1 : 0) }));
  if (s.me?.status === "dnd" || x.s.level === "none" || (!p.mention && (x.c.muted || x.s.level !== "all"))) return;
  if (!inQuiet()) messageSound({ mention: p.mention, openChat: looking });
  if (!looking && !document.hidden) toast({ kind: "message", title: `${p.fromName} · #${x.c.name} · ${x.s.name}`, body: s.push.preview === false ? "" : preview(p.last), link: p.link, login: p.fromLogin || undefined, hook: p.hook || undefined });
});
export function inQuiet() {
  const q = get().push.quiet; if (!q?.on) return false;
  const m = (v: string) => { const [h, x] = v.split(":").map(Number); return h * 60 + x; }, d = new Date(), n = d.getHours() * 60 + d.getMinutes(), a = m(q.from), b = m(q.to);
  return a <= b ? n >= a && n < b : n >= a || n < b;
}
on("chat-preview", (p) => { if (get().chats.some((c) => c.room === p.room)) patchChat(p.room, { last: p.last, ts: p.ts }); else refresh(); });
on("read", ({ room, id }) => { const c = get().chats.find((x) => x.room === room); readSent.set(room, Math.max(id, readSent.get(room) || 0)); if (c?.unread) patchChat(room, { unread: 0, mention: false }); patchChannel(room, () => ({ unread: 0, pings: 0 })); });
const without = (r: Room, gone: Set<number>): Room => (r.msgs.some((m) => gone.has(m.id)) || (r.pinned && gone.has(r.pinned.id)) ? { ...r, msgs: r.msgs.filter((m) => !gone.has(m.id)), pinned: r.pinned && gone.has(r.pinned.id) ? null : r.pinned, favs: r.favs.filter((x) => !gone.has(x)) } : r);
on("msg-deleted", ({ id }) => set((s) => ({ rooms: Object.fromEntries(Object.entries(s.rooms).map(([k, r]) => [k, without(r, new Set([Number(id)]))])) })));
// Deleted only for me, here or on another device of mine.
const hidden = (room: string, ids: number[]) => patchRoom(room, (r) => without(r, new Set(ids.map(Number))));
on("msg-hidden", ({ room, ids }) => hidden(room, ids));
export async function hideForMe(room: string, id: number) { if (await act(api("/api/v2/hide", { room, ids: [id] }))) hidden(room, [id]); }
export const patchMsg = (id: number, q: Partial<Msg> | ((m: Msg) => Partial<Msg>)) => { const r = get().room; if (r) patchRoom(r, (x) => ({ msgs: x.msgs.map((m) => (m.id === Number(id) ? { ...m, ...(typeof q === "function" ? q(m) : q) } : m)) })); };

on("msg-edited", ({ id, text }) => patchMsg(id, { text, edited: true }));
on("msg-reaction", ({ id, reactions }) => patchMsg(id, { reactions }));
on("pinned", ({ room, pinned }) => patchRoom(room, () => ({ pinned })));
on("watermark", ({ room, updates }) => patchRoom(room, (r) => { const marks = { ...r.marks }; for (const u of updates) marks[u.login] = { delivered: u.delivered, seen: u.seen }; return { marks }; }));
on("room-cleared", ({ room }) => { patchRoom(room, () => ({ msgs: [], more: false, pinned: null })); refresh(); });
on("room-closed", ({ room }) => { set((s) => { const rooms = { ...s.rooms }; delete rooms[room]; return { rooms }; }); if (get().room === room) go("/app", { replace: true }); refresh(); });

const clearTyping = (room: string, login: string) => set((s) => { if (!s.typing[room]?.[login]) return {}; const x = { ...s.typing[room] }; delete x[login]; return { typing: { ...s.typing, [room]: x } }; });
on("typing", (p) => {
  const room = p.room; if (!room || !p.login || mine(p.login)) return;
  if (!p.isTyping) return clearTyping(room, p.login);
  const at = Date.now(); set((s) => ({ typing: { ...s.typing, [room]: { ...s.typing[room], [p.login]: { name: p.name, kind: p.kind || "text", at } } } }));
  setTimeout(() => { if (get().typing[room]?.[p.login]?.at === at) clearTyping(room, p.login); }, 6000);
});
on("presence", ({ login, status }: { login: string; status: Status }) => set((s) => ({
  chats: s.chats.map((c) => (c.login === login ? { ...c, status } : c)), people: { ...s.people, friends: s.people.friends.map((f) => (f.login === login ? { ...f, status } : f)) },
  rooms: Object.fromEntries(Object.entries(s.rooms).map(([k, r]) => [k, r.login === login || r.members?.some((m) => m.login === login) ? { ...r, status: r.login === login ? status : r.status, members: r.members?.map((m) => (m.login === login ? { ...m, status } : m)) } : r])),
})));
on("profile-updated", ({ login }) => { set((s) => ({ ava: { ...s.ava, [login]: Date.now() } })); refresh(); });
on("call-live", ({ room, count }) => patchChat(room, { call: count }));
on("relations-changed", () => { refresh(); const r = getUnder(); if (r.view === "chat" && r.key.startsWith("/app/dm/")) reload(); });
for (const ev of ["group-updated", "groups-changed", "group-deleted", "chats-changed", "group-invite", "pending-new", "pending-resolved"]) on(ev, () => refresh());
on("group-updated", ({ id }) => { if (get().room === "@grp:" + id) reload(); set((s) => ({ ava: { ...s.ava, ["g" + id]: Date.now() } })); });
on("notif", (n: Notif) => {
  set((s) => ({ alerts: s.alerts + (n.read ? 0 : 1), notifs: s.notifs ? [n, ...s.notifs] : null }));
  if (["friend", "invite", "feedback"].includes(n.kind) && get().me?.status !== "dnd" && !document.hidden) toast({ kind: "message", title: n.title, body: n.body, link: "/go/n/" + n.id, login: n.actor || undefined });
});
on("notif-read", async (w) => {
  set((s) => ({ notifs: s.notifs?.map((n) => (w.all || n.id === w.id || (w.room && n.room === w.room) || (w.actor && n.actor === w.actor && n.kind === "friend") ? { ...n, read: true } : n)) || null }));
  if (typeof w.unread === "number") set({ alerts: w.unread }); else refresh();
});
on("notif-gone", (w: { id?: number; all?: boolean; unread: number }) => set((s) => ({ alerts: w.unread, notifs: w.all ? [] : s.notifs?.filter((n) => n.id !== w.id) || null, notifsMore: !w.all && s.notifsMore })));
for (const ev of ["new-report", "admin-news"]) on(ev, () => { refresh(); dispatchEvent(new Event("dialog-admin-news")); });
on("warning", () => refresh()); on("user-warning", () => refresh());
on("force-logout", () => { void wipe(get().me?.login); signedOut(); void boot(true); });
on("auth-error", (m) => { if (m === "Session expired") void boot(); });
on("award", (a) => { ui("medal"); toast({ kind: "ok", title: `${a.icon} ${t("md_got", { name: a.auto ? t(("ma_" + a.code) as Key) : a.name })}`, body: a.auto ? t(("ma_" + a.code + "_d") as Key) : a.description, link: "/app/settings/medals" }); dispatchEvent(new Event("dialog-medal")); });

export function preview(l: { type: string; text?: string | null; mediaName?: string | null; name?: string; from?: string } | null): string {
  if (!l) return "";
  const x = l.text ? " · " + l.text : "";
  switch (l.type) {
    case "text": return l.text || ""; case "e2e": return t("encrypted"); case "image": return t("photo") + x; case "gif": return "GIF"; case "once": return "① " + t(l.mediaName === "video" ? "video" : l.mediaName === "audio" ? "voice_msg" : "photo"); case "video": return t("video") + x; case "sticker": return t("sticker");
    case "audio": return l.mediaName === "voice" ? t("voice_msg") : l.mediaName || t("audio"); case "call_started": return !l.name ? t("call") : l.from === get().me?.login ? t("sys_call_you") : t("sys_call_started", { name: l.name }); case "call_ended": return t("sys_call_ended", { t: l.text || "" }); case "call_missed": return t("sys_call_missed");
    case "join": case "leave": return ""; default: return l.mediaName || t("file");
  }
}

// ---------- alerts ----------
export async function loadNotifs(more = false) {
  const have = get().notifs || [];
  try { const r = await api(`/api/v2/notifs${more && have.length ? "?before=" + have.at(-1)!.id : ""}`); set({ notifs: more ? [...have, ...r.items] : r.items, notifsMore: r.more, alerts: r.unread }); } catch (e) { fail(e); }
}
export const dropNotif = async (id: number) => {
  set((s) => ({ notifs: s.notifs?.filter((n) => n.id !== id) || null }));
  if (!(await act(api("/api/v2/notifs/" + id, undefined, "DELETE")))) return void loadNotifs();
  if (get().notifsMore && !get().notifs?.length) void loadNotifs();
};
export const dropAll = () => act(api("/api/v2/notifs", undefined, "DELETE"));
// Off: no button, no list, no count. Messages, calls and pushes go on as before.
export async function showAlerts(alerts: boolean) { try { set({ push: (await api<{ push: Push }>("/api/v2/push", { alerts })).push }); return true; } catch (e) { fail(e); return false; } }
export const readAll = () => act(api("/api/v2/notifs/read", { all: true }));

// ---------- unread in the tab title ----------
let titled = "";
useStore.subscribe((s) => { const n = s.chats.reduce((a, c) => a + (c.muted ? 0 : c.unread), 0) + serverCount(s.servers), x = n ? `(${n > 99 ? "99+" : n}) Dialog` : "Dialog"; if (x !== titled) document.title = titled = x; });

navigator.serviceWorker?.addEventListener("message", (e) => { if (e.data?.type === "open-link" && e.data.link) void import("./router").then((r) => r.openLink(e.data.link)); });
