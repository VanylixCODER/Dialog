// Files over the upload limit: they go from one person's device to another's, piece by piece, and everyone who has
// a piece passes it on. The server only knows the names and fingerprints and introduces the devices (shares.js).
// One browser tab at a time works on a file (a lock); the others follow along over a BroadcastChannel.
import { create } from "zustand";
import { api, ApiError, getBearer } from "../lib/api";
import { fail, on, onReady, sendShare, socket, toast, useStore } from "../lib/store";
import { t } from "../lib/i18n";
import { ui } from "../lib/sound";
import { size } from "../lib/format";
import { android } from "../lib/native";
import type { Msg } from "../lib/types";
import { closeAll, connect, linked, tell, whenAsked, type Data, type Link } from "./link";
import { canStore, forgetPicked, handleOf, readerOf, room, setPicked, shell, sinkFor, wipe, type Local, type Reader, type Sink } from "./disk";
import { closeLibrary, count, forget, has, hashesOf, item, keepHashes, lenOf, mark, openLibrary, patch as patchItem, put as putItem, useFiles, type Item } from "./library";

const MB = 1048576, FRAME = 64 * 1024, MAX_LINKS = 8, MAX_GUESTS = 40, AHEAD = 48 * MB;
export const pieceFor = (size: number) => (size < 1024 * MB ? MB : size < 16384 * MB ? 4 * MB : 16 * MB);
const sha = (b: ArrayBuffer) => crypto.subtle.digest("SHA-256", b).then((x) => new Uint8Array(x));
const b64 = { on: (b: Uint8Array) => { let s = ""; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); }, off: (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)) };

// ---------- other tabs ----------
const tabs = "BroadcastChannel" in window ? new BroadcastChannel("dialog-files") : null;
const me = () => useStore.getState().me?.login || "";
const say = (m: object) => { try { tabs?.postMessage({ me: me(), ...m }); } catch { /* something that can't be copied */ } };
const put = (x: Item) => { putItem(x); say({ put: x }); };
const patch = (id: string, p: Partial<Item>, soon = false) => { patchItem(id, p, soon); say({ patch: p, id }); };
if (tabs) tabs.onmessage = ({ data: d }) => {
  if (d.me !== me() || !useFiles.getState().ready) return;
  if (d.put) { useFiles.setState((s) => ({ items: { ...s.items, [d.put.id]: d.put } })); void run(d.put.id); }
  else if (d.patch) { const before = item(d.id)?.state; useFiles.setState((s) => (s.items[d.id] ? { items: { ...s.items, [d.id]: { ...s.items[d.id], ...d.patch } } } : {})); if (d.patch.state && d.patch.state !== before) wake(d.id); }
  else if (d.gone) { stop(d.gone); useFiles.setState((s) => { const { [d.gone]: _, ...items } = s.items; return { items }; }); }
};

// ---------- who has a file right now (for the cards in chats) ----------
export type Seen = { all: number; some: number };
export const useSeen = create<Record<string, Seen>>(() => ({}));
const watching = new Map<string, number>(); let ask: string[] = [], askT = 0;
async function look() { askT = 0; const ids = ask.splice(0); if (!ids.length || !socket()?.connected) return; const r = await tell("share-watch", { ids }); if (r.state) useSeen.setState(Object.fromEntries((r.state as ({ id: string } & Seen)[]).map((x) => [x.id, { all: x.all, some: x.some }]))); }
const soonLook = (id: string) => { ask.push(id); askT ||= window.setTimeout(look, 30); };
export function watch(id: string) {
  const n = watching.get(id) || 0; watching.set(id, n + 1); if (!n) soonLook(id);
  return () => { const k = (watching.get(id) || 1) - 1; if (k) return void watching.set(id, k); watching.delete(id); if (socket()?.connected) void tell("share-unwatch", { ids: [id] }); };
}
on("share-state", ({ id, all, some }) => { useSeen.setState({ [id]: { all, some } }); const w = working.get(id); if (w && all + some > 0) w.soon(); });

// ---------- one file ----------
type Peer = { link: Link; all: boolean; bits: Uint8Array; wait: Map<number, number>; at: number; in: { i: number; buf: Uint8Array; got: number } | null; out: number[]; busy: boolean; bad: number };
const working = new Map<string, Work>();
class Work {
  peers = new Map<string, Peer>(); sink: Sink | null = null; read!: Reader; hashes!: Uint8Array; bits!: Uint8Array; n: number; left = 0; timer = 0; ended = false; shun = new Map<string, number>(); tries = 0; down = 0; up = 0; shown = performance.now(); un = () => {}; saving = new Set<number>(); announced = false; soonT = 0; wants = new Map<number, (() => void)[]>(); head = -1; headAt = 0; finish!: () => void; over = new Promise<void>((ok) => { this.finish = ok; });
  constructor(public x: Item) { this.n = count(x); }
  get done() { return this.left === 0; }
  async start() {
    const x = this.x;
    if (x.dir === "out" || x.state === "done") {
      const r = await readerOf(x); if (!r) { patch(x.id, { state: "lost" }); return false; }
      this.read = r; this.bits = new Uint8Array(0);
      if (x.state === "lost") patch(x.id, { state: x.dir === "out" ? "on" : "done" });
    } else {
      const h = (await hashesOf(x.id)) || (await this.fetchHashes()); if (!h) return false; this.hashes = new Uint8Array(h);
      const s = (this.sink = await sinkFor(x)); this.read = s.read;
      this.bits = s.fresh || !x.bits ? new Uint8Array(Math.ceil(this.n / 8)) : x.bits.slice(); for (let i = 0; i < this.n; i++) if (!has(this.bits, i)) this.left++;
      if (this.ended) { await s.close(); return false; }
    }
    this.un = watch(x.id); working.set(x.id, this); await this.announce(); this.timer = window.setInterval(() => void this.tick(), 1000); if (this.left) void this.find(); else if (x.dir === "in" && x.state !== "done") await this.complete();
    return true;
  }
  async fetchHashes() { try { const r = await fetch(`/api/v2/share/${this.x.id}/hashes`, { headers: getBearer() ? { Authorization: "Bearer " + getBearer() } : {} }); if (r.status === 404) { patch(this.x.id, { state: "error", error: "gone" }); return null; } if (!r.ok) return null; const b = await r.arrayBuffer(); if (b.byteLength !== this.n * 32) return null; void keepHashes(this.x.id, b); return b; } catch { return null; } }
  async announce() { if (!socket()?.connected) return; const r = await tell("share-have", { ids: [this.x.id], all: this.done }); if (r.no?.length && !this.done) { patch(this.x.id, { state: "error", error: "gone" }); stop(this.x.id); } }
  soon() { if (this.done || this.soonT) return; this.soonT = window.setTimeout(() => { this.soonT = 0; void this.find(); }, 300); }
  async find() {
    if (this.ended || this.done || !socket()?.connected || this.peers.size >= MAX_LINKS) return;
    const { peers = [] } = (await tell("share-peers", { id: this.x.id })) as { peers?: { sid: string; all: boolean }[] }, mine = socket()?.id || "", now = Date.now();
    // Someone with the whole file is asked by whoever needs it; of two unfinished ones the smaller id calls.
    const l = peers.filter((p) => !linked(this.x.id, p.sid) && (p.all || mine < p.sid) && (this.shun.get(p.sid) || 0) < now).sort(() => Math.random() - 0.5).sort((a, b) => Number(b.all) - Number(a.all));
    for (const p of l.slice(0, MAX_LINKS - this.peers.size)) connect(this.x.id, p.sid).then((k) => this.meet(k), () => this.shun.set(p.sid, Date.now() + 15000));
  }
  meet(link: Link) {
    if (this.ended || this.peers.size >= MAX_GUESTS) return link.close();
    const p: Peer = { link, all: false, bits: new Uint8Array(Math.ceil(this.n / 8)), wait: new Map(), at: Date.now(), in: null, out: [], busy: false, bad: 0 }; this.peers.set(link.sid, p);
    link.onClose = () => { if (this.peers.get(link.sid) !== p) return; this.peers.delete(link.sid); this.fill(); if (!this.ended && !this.done) { this.shun.set(link.sid, Date.now() + 3000); setTimeout(() => this.soon(), 3100); } };
    link.onData = (d) => this.hear(p, d);
    this.post(p, this.done ? { t: "have", all: true } : { t: "have", b: b64.on(this.bits) });
  }
  post(p: Peer, m: object) { p.link.send(JSON.stringify(m)).catch(() => p.link.close()); }
  hear(p: Peer, d: Data) {
    p.at = Date.now();
    if (typeof d !== "string") {
      const c = p.in; if (!c || c.got + d.byteLength > c.buf.length) return p.link.close();
      c.buf.set(new Uint8Array(d), c.got); c.got += d.byteLength; this.down += d.byteLength; if (c.got === c.buf.length) { p.in = null; void this.keep(p, c.i, c.buf.buffer as ArrayBuffer); } return;
    }
    let m: any; try { m = JSON.parse(d); } catch { return p.link.close(); } const i = Number(m.i), okI = Number.isInteger(i) && i >= 0 && i < this.n;
    if (m.t === "have") { if (m.all) p.all = true; else { const b = b64.off(String(m.b || "")); if (b.length === p.bits.length) p.bits = b; } this.ask(p); }
    else if (m.t === "has" && okI) { mark(p.bits, i); this.ask(p); }
    else if (m.t === "all") { p.all = true; this.ask(p); }
    else if (m.t === "get" && okI) { if (p.out.length < 64) p.out.push(i); void this.serve(p); }
    else if (m.t === "piece" && okI) { if (!p.wait.has(i) || p.in) return p.link.close(); p.in = { i, buf: new Uint8Array(lenOf(this.x, i)), got: 0 }; }
    else if (m.t === "no" && okI) { p.wait.delete(i); p.all = false; p.bits[i >> 3] &= ~(1 << (i & 7)); this.fill(); }
  }
  async serve(p: Peer) {
    if (p.busy) return; p.busy = true;
    try {
      for (let i; (i = p.out.shift()) !== undefined; ) {
        if (!this.done && !has(this.bits, i)) { this.post(p, { t: "no", i }); continue; }
        let buf: ArrayBuffer; try { buf = await this.read(i * this.x.piece, lenOf(this.x, i)); if (buf.byteLength !== lenOf(this.x, i)) throw new Error("short"); }
        catch { if (this.done) this.missing(); return; }        // moved, changed or deleted on this device
        await p.link.send(JSON.stringify({ t: "piece", i }));
        for (let o = 0; o < buf.byteLength; o += FRAME) { const c = buf.slice(o, o + FRAME); await p.link.send(c); this.up += c.byteLength; p.at = Date.now(); }
      }
    } catch { p.link.close(); } finally { p.busy = false; }
  }
  missing() { if (this.ended) return; patch(this.x.id, { state: "lost" }); stop(this.x.id); }
  // The rarest of what this device has, so that pieces spread; near the end the same piece may be asked for twice.
  fill() { for (const p of this.peers.values()) this.ask(p); }
  ask(p: Peer) {
    if (this.ended || this.done || !this.sink) return;
    const most = Math.max(2, Math.min(12, Math.floor(AHEAD / this.x.piece / Math.max(1, this.peers.size)))), now = Date.now(), asked = new Map<number, number>();
    for (const q of this.peers.values()) for (const [i, at] of q.wait) asked.set(i, Math.max(asked.get(i) || 0, at));
    const live = this.head >= 0 && now - this.headAt < 60000, lane = live ? Math.min(most, Math.max(2, Math.ceil((4 * MB) / this.x.piece))) : most;   // short queues, so that a jump in the film is answered soon
    while (p.wait.size < lane + (this.wants.size ? 1 : 0) && this.saving.size < most) {
      if (live) { const i = this.next(p, asked, now); if (i >= 0) { p.wait.set(i, now); asked.set(i, now); this.post(p, { t: "get", i }); continue; } if (p.wait.size >= lane) return; }   // a slow disk holds the asking back, not the memory
      let best = -1, few = Infinity, seen = 0; const from = Math.floor(Math.random() * this.n);
      for (let k = 0; k < this.n && seen < 40; k++) {
        const i = (from + k) % this.n; if (has(this.bits, i) || this.saving.has(i) || p.wait.has(i) || !(p.all || has(p.bits, i)) || (asked.has(i) && (this.left > 20 || now - asked.get(i)! < 8000))) continue;
        seen++; let c = 0; for (const q of this.peers.values()) if (q.all || has(q.bits, i)) c++; if (c < few) { few = c; best = i; } if (this.peers.size < 2) break;
      }
      if (best < 0) return; p.wait.set(best, now); asked.set(best, now); this.post(p, { t: "get", i: best });
    }
  }
  // Somebody is watching: these bytes next, and what follows them.
  async bytes(at: number, end: number): Promise<ArrayBuffer | null> {
    const { size: all, piece } = this.x; if (!(at >= 0) || at >= all) return null; const i = Math.floor(at / piece), to = Math.min(all, (i + 1) * piece, at + 4 * MB, end > at ? end + 1 : all);
    if (!this.done && !has(this.bits, i)) { this.head = i; this.headAt = Date.now(); await new Promise<void>((ok) => { this.wants.set(i, [...(this.wants.get(i) || []), ok]); this.fill(); }); if (this.ended) throw new Error("ended"); }
    else if (!this.done) { this.head = i; this.headAt = Date.now(); this.fill(); }
    return this.read(at, to - at);
  }
  // The next piece the player needs that this person has and nobody was just asked for. A slow answer is asked for again elsewhere.
  next(p: Peer, asked: Map<number, number>, now: number): number {
    const can = (i: number) => i < this.n && !has(this.bits, i) && !this.saving.has(i) && !p.wait.has(i) && (p.all || has(p.bits, i)) && !(asked.has(i) && now - asked.get(i)! < 4000);
    for (const i of this.wants.keys()) if (can(i)) return i;
    const far = Math.max(3, Math.ceil((32 * MB) / this.x.piece)); for (let i = this.head; i < this.head + far; i++) if (can(i)) return i; return -1;
  }
  async keep(p: Peer, i: number, buf: ArrayBuffer) {
    p.wait.delete(i); if (this.ended || has(this.bits, i) || this.saving.has(i)) return this.ask(p);
    this.saving.add(i); this.ask(p);
    try {
      const h = await sha(buf); for (let k = 0; k < 32; k++) if (h[k] !== this.hashes[i * 32 + k]) { this.shun.set(p.link.sid, Date.now() + (++p.bad > 1 ? 36e5 : 5000)); p.link.close(); return; }
      if (this.ended) return; await this.sink!.write(i * this.x.piece, buf); if (this.ended) return;
      mark(this.bits, i); this.left--; this.wants.get(i)?.forEach((f) => f()); this.wants.delete(i); for (const q of this.peers.values()) if (!q.all && !has(q.bits, i)) this.post(q, { t: "has", i });
      patch(this.x.id, { bits: this.bits.slice(), got: Math.min(this.x.size, (item(this.x.id)?.got || 0) + lenOf(this.x, i)) }, true);
      if (!this.left) await this.complete();
    } catch (e) { if (this.ended) return; patch(this.x.id, { state: "error", error: /quota|full|ENOSPC|space/i.test(String(e)) ? "space" : "disk" }); stop(this.x.id); } finally { this.saving.delete(i); this.fill(); }
  }
  async complete() {
    const wait = new Promise<void>((ok) => { this.gap = ok; }); this.read = async (at, len) => { await wait; if (this.ended) throw new Error("ended"); return this.read(at, len); };   // between the two files
    await this.sink?.close(true); this.sink = null; patch(this.x.id, { state: "done", bits: undefined, got: this.x.size, doneAt: Date.now() }); this.x = item(this.x.id) || this.x;
    const r = await readerOf(this.x); if (!r) return this.missing(); this.read = r; this.gap?.();
    for (const p of this.peers.values()) { p.wait.clear(); if (p.all) p.link.close(); else this.post(p, { t: "all" }); }
    void this.announce(); android?.fileDone?.(t("dl_done"), this.x.name); ui("good"); toast({ kind: "ok", title: t("dl_done"), body: this.x.name, link: "/app/downloads" });
  }
  tick() {
    const now = performance.now(), s = (now - this.shown) / 1000, x = item(this.x.id); this.shown = now; if (!x) return;
    const mix = (a: number, b: number) => { const v = a * 0.7 + (b / s) * 0.3; return v < 500 ? 0 : Math.round(v); }, live = { speed: mix(x.speed || 0, this.down), up: mix(x.up || 0, this.up), peers: this.peers.size }; this.down = this.up = 0;
    if (live.speed !== (x.speed || 0) || live.up !== (x.up || 0) || live.peers !== (x.peers || 0)) patch(x.id, live);
    for (const p of [...this.peers.values()]) if (p.wait.size && Date.now() - p.at > 30000) p.link.close();
    if (this.wants.size) this.fill();
    if (!this.done && ++this.tries % 10 === 0) { void this.find(); this.fill(); }
  }
  gap: (() => void) | null = null;
  async end() {
    if (this.ended) return; this.ended = true; this.gap?.(); for (const l of this.wants.values()) l.forEach((f) => f()); this.wants.clear(); clearInterval(this.timer); clearTimeout(this.soonT); this.un(); if (working.get(this.x.id) === this) working.delete(this.x.id);
    for (const p of [...this.peers.values()]) p.link.close(); this.peers.clear(); if (socket()?.connected) void tell("share-drop", { ids: [this.x.id] });
    while (this.saving.size) await new Promise((r) => setTimeout(r, 20)); await this.sink?.close().catch(() => {}); patchItem(this.x.id, { speed: 0, up: 0, peers: 0 }); this.finish();
  }
}
whenAsked((l) => { const w = working.get(l.id); w ? w.meet(l) : l.close(); });

// ---------- the lock ----------
const active = (x?: Item) => !!x && (x.dir === "in" || x.dir === "out") && (x.state === "on" || x.state === "done");
const lines = new Map<string, { abort: AbortController; work: Work | null }>();
async function run(id: string) {
  if (lines.has(id) || !active(item(id))) return; const line = { abort: new AbortController(), work: null as Work | null }; lines.set(id, line);
  const body = async () => {
    for (let wait = 2000; !line.abort.signal.aborted && active(item(id)); wait = Math.min(60000, wait * 2)) {
      const w = (line.work = new Work(item(id)!)); let ok = false; try { ok = await w.start(); } catch (e) { console.warn("files", e); }
      if (ok) await w.over; else { w.ended = true; if (active(item(id))) await new Promise((r) => { const t = setTimeout(r, wait); line.abort.signal.addEventListener("abort", () => { clearTimeout(t); r(0); }); }); }
    }
  };
  try { if (navigator.locks) await navigator.locks.request(`dialog-file-${me()}-${id}`, { signal: line.abort.signal }, body); else await body(); } catch { /* let go while waiting */ }
  if (lines.get(id) === line) lines.delete(id);
}
function stop(id: string) { const l = lines.get(id); if (!l) return Promise.resolve(); lines.delete(id); l.abort.abort(); return l.work ? l.work.end() : Promise.resolve(); }
const wake = (id: string) => { if (active(item(id))) void run(id); else void stop(id); };

// ---------- what the screens call ----------
export async function pause(id: string) { patch(id, { state: "paused" }); await stop(id); }
export async function resume(id: string) { patch(id, { state: "on", error: undefined }); await run2(id); }
const run2 = async (id: string) => { await stop(id); void run(id); };
export async function remove(x: Item, file: boolean) { say({ gone: x.id }); await stop(x.id); forgetPicked(x.id); if (file && x.dir === "in") await wipe(x).catch(() => {}); await forget(x.id); }

// For the player (stream.ts): some bytes of a file this tab works on; null if it doesn't.
export async function stretch(id: string, at: number, end: number): Promise<{ buf?: ArrayBuffer; size: number; name: string } | null> {
  for (let n = 0; n < 40 && !working.has(id) && lines.has(id); n++) await new Promise((r) => setTimeout(r, 250));   // just starting
  const w = working.get(id); if (!w) return null; return { buf: (await w.bytes(at, end)) || undefined, size: w.x.size, name: w.x.name };
}
export const shareOf = (m: { media?: string | null }) => (m.media?.startsWith("share:") ? m.media.slice(6) : "");
export async function download(m: Msg, chat: string) {
  const id = shareOf(m), had = item(id); if (!id) return; if (had && had.state !== "error" && had.state !== "lost") return had.state === "paused" ? resume(id) : undefined;
  if (!canStore()) return toast({ kind: "error", title: t("dl_old_browser") });
  try {
    const s = await api<{ id: string; name: string; size: number; mime: string; piece: number }>("/api/v2/share/" + id);
    if ((await room()) < s.size * 1.02) return toast({ kind: "error", title: t("dl_no_space") });
    void navigator.storage?.persist?.().catch(() => {});
    const token = had?.token || (await shell()?.create({ name: s.name, size: s.size }));
    put({ id, name: s.name, size: s.size, mime: s.mime, piece: s.piece, at: Date.now(), dir: "in", from: m.fromLogin || "", fromName: m.name, room: m.room, chat, state: "on", got: 0, token }); void run(id);
  } catch (e) { fail(e); }
}

// Reading a big file once before sending, to take its fingerprints. `cancel` stops it.
export function prepare(file: File | Local, onProgress: (p: number) => void) {
  let off = false; const piece = pieceFor(file.size), n = Math.ceil(file.size / piece), all = new Uint8Array(n * 32);
  const done = (async () => {
    let next = 0, ready = 0; if (n > 65536) throw new ApiError("file_too_big", 0, null);
    const work = async () => { while (next < n) { const i = next++; if (off) throw new ApiError("aborted", 0, null); let b: ArrayBuffer; try { b = await file.slice(i * piece, (i + 1) * piece).arrayBuffer(); } catch { throw new ApiError("file_read", 0, null); } all.set(await sha(b), i * 32); onProgress(++ready / n); } };
    await Promise.all([work(), work(), work()]);
    let r: Response; try { r = await fetch("/api/v2/share?" + new URLSearchParams({ name: file.name, type: file.type, size: String(file.size), piece: String(piece) }), { method: "POST", body: all, headers: { "Content-Type": "application/octet-stream", ...(getBearer() ? { Authorization: "Bearer " + getBearer() } : {}) } }); } catch { throw new ApiError("network", 0, null); }
    const d = await r.json().catch(() => null); if (!r.ok || !d?.id) throw new ApiError(d?.error || "server_error", r.status, d); return d.id as string;
  })();
  return { done, cancel: () => { off = true; } };
}
// The message is out: from now on this device gives the file to whoever may have it.
export async function offer(id: string, file: File | Local, m: Msg, chat: string) {
  const own = "token" in file; if (!own) setPicked(id, file); const token = own ? file.token : shell() ? await shell()!.adopt(file).catch(() => undefined) : undefined;
  put({ id, name: file.name, size: file.size, mime: file.type, piece: pieceFor(file.size), at: Date.now(), dir: "out", from: m.fromLogin || "", fromName: m.name, room: m.room, chat, state: "on", got: file.size, token: token || undefined, handle: own ? undefined : handleOf(file), stamp: file.lastModified }); await run2(id);
}
// The same file into another chat; the device already gives it away.
export const shareAgain = (id: string, room: string) => sendShare(room, id);
// This device's own copy can't be read any more: allow it again, or point at the file.
export async function allow(x: Item) { if (await readerOf(x, true)) { patch(x.id, { state: x.dir === "out" ? "on" : "done" }); void run2(x.id); return true; } return false; }
export async function refind(x: Item, file: File, handle?: FileSystemFileHandle) {
  const no = () => { toast({ kind: "error", title: t("dl_other_file") }); return false; }; if (file.size !== x.size) return no();
  try { const h = (await hashesOf(x.id)) || (await (await fetch(`/api/v2/share/${x.id}/hashes`, { headers: getBearer() ? { Authorization: "Bearer " + getBearer() } : {} })).arrayBuffer()), w = new Uint8Array(h), n = count(x); for (const i of new Set([0, n >> 1, n - 1])) { const s = await sha(await file.slice(i * x.piece, (i + 1) * x.piece).arrayBuffer()); if (s.some((v, k) => v !== w[i * 32 + k])) return no(); } } catch { return no(); }
  setPicked(x.id, file); patch(x.id, { state: x.dir === "out" ? "on" : "done", handle: handle || handleOf(file), stamp: file.lastModified, token: (shell() && (await shell()!.adopt(file).catch(() => undefined))) || undefined }); void run2(x.id); return true;
}
// An ordinary attachment, kept by the server: only noted down in the list.
export function note(m: Msg, chat: string) { if (!m.id || !m.media || m.media.startsWith("blob:")) return; put({ id: "m" + m.id, name: m.mediaName || m.type, size: m.mediaSize || 0, mime: m.type === "file" ? "" : m.type + "/*", piece: 1, at: Date.now(), dir: "plain", from: m.fromLogin || "", fromName: m.name, room: m.room, chat, state: "done", got: m.mediaSize || 0, url: m.media, doneAt: Date.now() }); }

// ---------- life ----------
onReady(async () => {
  const l = me(); if (!l) return; const first = !useFiles.getState().ready; await openLibrary(l); if (first && navigator.locks === undefined) { /* http on a local address: one tab is assumed */ }
  for (const id of Object.keys(useFiles.getState().items)) if (active(item(id))) void run(id);
  for (const w of working.values()) { void w.announce(); w.soon(); } ask = [...watching.keys()]; void look();
});
addEventListener("dialog-signed-out", () => { for (const id of [...lines.keys()]) void stop(id); closeAll(); closeLibrary(); useSeen.setState({}, true); });
addEventListener("beforeunload", (e) => { if ([...working.values()].some((w) => (item(w.x.id)?.up || 0) > 0 && !shell())) e.preventDefault(); });

// ---------- the Android app: a notification with a progress bar, which also keeps it awake in the background ----------
if (android?.transfer) {
  let on = false, still = 0;
  setInterval(() => {
    const l = [...working.values()].map((w) => item(w.x.id)!).filter((x) => x && ((x.dir === "in" && x.state === "on" && !!x.peers) || !!x.up)), d = l.filter((x) => x.dir === "in" && x.state === "on"), x = d[0] || l[0];
    if (!x) { if (on && ++still > 20) { on = false; android!.transferEnd?.(); } return; }   // a short gap is no reason to let the phone sleep
    on = true; still = 0; const more = (d[0] ? d : l).length - 1, name = x.name + (more ? ` +${more}` : "");
    if (d[0]) android!.transfer!(t("dl_loading"), `${name} · ${size(x.got) || "0 B"} / ${size(x.size)}${x.speed ? ` · ${size(x.speed)}/s` : ""}`, Math.floor((x.got / x.size) * 100)); else android!.transfer!(t("dl_sending", { s: size(x.up) || "0 B" }), name, -1);
  }, 1000);
}
