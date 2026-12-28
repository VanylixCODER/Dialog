// Background loading: while the app is open and connected it keeps the copy on this device fresh (copy.ts): the last
// messages of the latest chats, their pictures, stickers and voice messages. Videos and other files are left out.
import { create } from "zustand";
import { api } from "./api";
import { allMedia, allRooms, dropMedia, dropRoom, forgetMessage, getKv, MEDIA, noteMedia, possible, roomCopy, saveRoom, setKv, setWanted, tellWorker, wanted, wipe, type MediaItem, type Meta } from "./copy";
import { heavy, smallOf } from "./picture";
import { on, onReady, useStore } from "./store";
import type { Chat, Msg, Room } from "./types";

const CHATS = 50, MESSAGES = 200, MB = 1048576, ROOM = 300 * MB, ONE = 15 * MB, DAY = 86400e3;
export const useOffline = create<{ on: boolean; busy: boolean; msgs: number; bytes: number; at: number }>(() => ({ on: false, busy: false, msgs: 0, bytes: 0, at: 0 }));
const set = useOffline.setState, login = () => useStore.getState().me?.login || "", rest = (ms: number) => new Promise((r) => setTimeout(r, ms));
const going = (l: string) => wanted(l) && login() === l && useStore.getState().live;

export async function turn(on: boolean) {
  const l = login(); if (!l || !possible()) return; set({ on });
  if (!on) { await wipe(l, true); return set({ msgs: 0, bytes: 0, at: 0, busy: false }); }
  setWanted(l, true); void navigator.storage?.persist?.().catch(() => {}); await tellWorker(true); await sweep();
}
async function count(l: string) { const meta = (await getKv<Meta>(l, "meta")) || {}, media = await allMedia(l); set({ msgs: Object.values(meta).reduce((a, m) => a + m.n, 0), bytes: media.reduce((a, m) => a + m.size, 0), at: (await getKv<number>(l, "at")) || 0 }); }

async function saveList(l: string) { const { me, chats, servers, people, prefs, push, pushKey, maxFile, maxImage, alerts, stale } = useStore.getState(); if (me?.login === l && !stale) await setKv(l, "boot", { me, chats, servers, people, prefs, push, pushKey, maxFile, maxImage, alerts }); }

// What is kept: chats, and the channels of servers somebody wrote in.
type Kept = Pick<Chat, "room" | "link" | "ts" | "pinned"> & { pic: string };
const keepable = (): Kept[] => { const s = useStore.getState(); return [...s.chats.map((c) => ({ room: c.room, link: c.link, ts: c.ts, pinned: c.pinned, pic: c.kind === "dm" ? `/api/avatar/${c.login}` : `/api/group-avatar/${c.id}?own=1` })), ...s.servers.flatMap((x) => x.channels.filter((c) => c.ts).map((c) => ({ room: c.room, link: c.link, ts: c.ts, pinned: false, pic: `/api/server-avatar/${x.id}?own=1` })))]; };
async function saveChat(l: string, c: Kept, had: Meta[string] | undefined) {
  const whole = !had || Date.now() - had.full > DAY, s = useStore.getState(), open = s.room === c.room && !s.rooms[c.room].newer ? s.rooms[c.room] : null;
  let r: Room = !whole && open ? open : await api<Room>("/api/v2/open?path=" + encodeURIComponent(c.link)), msgs = r.msgs.filter((m) => m.id), more = r.more, full = whole;
  if (!whole) { const old = (await roomCopy(l, c.room))?.msgs || []; if (msgs.length && old.some((m) => m.id >= msgs[0].id)) { more = true; msgs = [...old.filter((m) => m.id < msgs[0].id), ...msgs]; } else full = true; }
  while (full && more && msgs.length < MESSAGES && going(l)) { await rest(250); const p = await api<{ msgs: Msg[]; more: boolean }>(`/api/v2/history?room=${encodeURIComponent(c.room)}&before=${msgs[0].id}`); if (!p.msgs.length) { more = false; break; } msgs = [...p.msgs, ...msgs]; more = p.more; }
  if (!going(l)) return null; if (msgs.length > MESSAGES) { msgs = msgs.slice(-MESSAGES); more = true; }
  // What only this visit knows (addresses of pictures in memory, where the "new" line was) stays out.
  const { focus, focusTick, readTo, ...room } = r; void focus; void focusTick; void readTo;
  await saveRoom(l, { ...room, focus: 0, newer: false, more, msgs: msgs.map(({ blob, localId, state, progress, error, ...m }) => { void blob; void localId; void state; void progress; void error; return m; }) });
  return { ts: c.ts, id: msgs.at(-1)?.id || 0, full: full ? Date.now() : had!.full, n: msgs.length };
}

const fileOf = (m: Msg) => (!m.media?.startsWith("/uploads/") || !["image", "sticker", "gif", "audio"].includes(m.type) ? "" : heavy(m) ? smallOf(m) : (m.mediaSize || 0) > ONE ? "" : m.media);
async function grab(url: string, max: number, box: Cache) {
  const res = await fetch(url); if (!res.ok) return 0; const b = await res.blob(); if (b.size > max) return 0;
  await box.put(url, new Response(b, { headers: { "Content-Type": res.headers.get("Content-Type") || b.type, "Content-Length": String(b.size), "X-Content-Type-Options": "nosniff" } })); return b.size;
}
// "Pictures and videos" (views/Media.tsx): one that is kept by hand, films included, also over mobile data.
export async function pin(m: MediaItem) { const l = login(); if (!wanted(l)) return false; const n = await grab(m.media, 400 * MB, await caches.open(MEDIA)); if (!n) return false; await noteMedia(l, { url: m.media, size: n, pin: m }); await count(l); return true; }
export async function unpin(url: string) { const l = login(); await dropMedia(l, url); await count(l); }
async function saveMedia(l: string) {
  const net = (navigator as any).connection; if (net?.saveData || net?.type === "cellular") return;   // on mobile data: messages only
  const had = await allMedia(l), have = new Map(had.map((k) => [k.url, k.size])), pins = new Set(had.filter((k) => k.pin).map((k) => k.url)), list: { url: string; ts: number; size: number }[] = [], seen = new Set<string>();
  for (const r of await allRooms(l)) for (const m of r.msgs) { const url = fileOf(m); if (url && !seen.has(url)) { seen.add(url); list.push({ url, ts: m.ts, size: have.get(url) || (heavy(m) ? MB : m.mediaSize || MB / 4) }); } }
  let sum = 0; const keep = list.sort((a, b) => b.ts - a.ts).filter((x) => (sum += x.size) <= ROOM), urls = new Set(keep.map((x) => x.url));
  for (const url of have.keys()) if (!urls.has(url) && !pins.has(url)) await dropMedia(l, url);   // the message is gone, or newer ones need the room
  const box = await caches.open(MEDIA);
  for (const x of keep) {
    if (have.has(x.url)) continue; if (!going(l)) return;
    try { const b = await grab(x.url, ONE, box); if (b) await noteMedia(l, { url: x.url, size: b }); }
    catch (e) { if ((e as Error)?.name === "QuotaExceededError") return; }
    await rest(60);
  }
}

let running = false, again = false;
export async function sweep() {
  const l = login(); if (!going(l)) return; if (running) { again = true; return; } running = true; set({ on: true, busy: true }); if (localStorage.getItem("dialog_offline_" + l) !== "1") setWanted(l, true);   // on by itself: noted, so that signing out another account leaves the shared files
  const work = async () => {
    await saveList(l); await tellWorker(true);
    const meta = (await getKv<Meta>(l, "meta")) || {}, chats = keepable().sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.ts - a.ts).slice(0, CHATS), rooms = new Set(chats.map((c) => c.room)); let news = false;
    for (const room of Object.keys(meta)) if (!rooms.has(room)) { await dropRoom(l, room); delete meta[room]; news = true; await setKv(l, "meta", meta); }
    for (const c of chats) {
      const had = meta[c.room]; if (had && had.ts >= c.ts && Date.now() - had.full < DAY) continue; if (!going(l)) return;
      try { const m = await saveChat(l, c, had); if (!m) return; meta[c.room] = m; news = true; await setKv(l, "meta", meta); if (!had || m.full !== had.full) void fetch(c.pic).catch(() => {}); await count(l); } catch (e) { if ((e as Error)?.name === "QuotaExceededError") break; }
      await rest(300);
    }
    if (news || !(await getKv(l, "media"))) { await saveMedia(l); await setKv(l, "media", 1); } await setKv(l, "at", Date.now());
  };
  try { if (navigator.locks) await navigator.locks.request("dialog-offline-" + l, { ifAvailable: true }, (k) => (k ? work() : undefined)); else await work(); } catch { /* the next round */ }
  running = false; if (wanted(l)) { set({ busy: false }); await count(l); } if (again) { again = false; soon(); }
}
let t = 0, last = 0;
function soon(ms = 0) { if (t || !wanted(login())) return; t = window.setTimeout(() => { t = 0; last = Date.now(); void sweep(); }, ms || Math.max(8000, last + 60000 - Date.now())); }
useStore.subscribe((s, o) => { if ((s.chats !== o.chats || s.servers !== o.servers) && s.live) soon(); if (s.me?.login !== o.me?.login) { const on = wanted(s.me?.login); set({ on, busy: false, msgs: 0, bytes: 0, at: 0 }); if (on) void count(s.me!.login); } });
onReady(() => soon(15000));   // the page itself comes first
on("msg-deleted", ({ id, room }) => { const l = login(); if (wanted(l)) void (async () => { for (const r of room ? [room] : Object.keys((await getKv<Meta>(l, "meta")) || {})) await forgetMessage(l, r, Number(id)); })(); });
on("room-cleared", ({ room }) => { const l = login(); if (wanted(l)) void (async () => { await dropRoom(l, room); const m = (await getKv<Meta>(l, "meta")) || {}; delete m[room]; await setKv(l, "meta", m); soon(); })(); });
on("msg-hidden", ({ room, ids }) => { const l = login(); if (wanted(l)) void (async () => { for (const id of ids) await forgetMessage(l, room, Number(id)); })(); });
