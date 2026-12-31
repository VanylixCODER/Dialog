// The copy of the chats on this device, for when there is no connection: what is stored and how. On unless the person
// turned it off (Settings, Preferences: the flag is then "0"); one database per account, gone with "sign out". offline.ts fills it, store.ts reads it.
import type { Msg, Room } from "./types";

export const MEDIA = "dialog-media";   // CacheStorage; public/sw.js answers from it
const flag = (login: string) => "dialog_offline_" + login;
export const possible = () => "serviceWorker" in navigator && "caches" in window && "indexedDB" in window;
// "0": turned off by the person. "-": being cleared right now, nothing may be added.
export const wanted = (login?: string) => !!login && possible() && !/^[0-]$/.test(localStorage.getItem(flag(login)) || "");
export const setWanted = (login: string, on: boolean) => localStorage.setItem(flag(login), on ? "1" : "0");

const req = <T,>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const dbs = new Map<string, Promise<IDBDatabase>>(), nameOf = (login: string) => "dialog-copy-" + login;
function db(login: string) {
  let p = dbs.get(login); if (p) return p;
  p = new Promise((ok, no) => {
    const r = indexedDB.open(nameOf(login), 1);
    r.onupgradeneeded = () => { const d = r.result; d.createObjectStore("kv"); d.createObjectStore("rooms", { keyPath: "room" }).createIndex("link", "link"); d.createObjectStore("out", { keyPath: "localId" }); d.createObjectStore("media", { keyPath: "url" }); };
    r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); dbs.delete(login); }; ok(r.result); }; r.onerror = () => { dbs.delete(login); no(r.error); };
  });
  dbs.set(login, p); return p;
}
const at = async (login: string, store: string, mode: IDBTransactionMode = "readonly") => (await db(login)).transaction(store, mode).objectStore(store);
const quiet = <T,>(p: Promise<T>) => p.catch(() => undefined);

export type Meta = Record<string, { ts: number; id: number; full: number; n: number }>;   // per chat: the last message in the list, the newest one saved, when it was last read in full
export const getKv = async <T,>(login: string, k: string) => quiet(at(login, "kv").then((s) => req<T | undefined>(s.get(k))));
export const setKv = async (login: string, k: string, v: unknown) => { if (wanted(login)) await req((await at(login, "kv", "readwrite")).put(v, k)); };
export const saveRoom = async (login: string, r: Room) => { if (wanted(login)) await req((await at(login, "rooms", "readwrite")).put(r)); };
export const dropRoom = async (login: string, room: string) => { await quiet(at(login, "rooms", "readwrite").then((s) => req(s.delete(room)))); };
export const roomCopy = async (login: string, room: string) => quiet(at(login, "rooms").then((s) => req<Room | undefined>(s.get(room))));
export const allRooms = async (login: string) => (await quiet(at(login, "rooms").then((s) => req<Room[]>(s.getAll())))) || [];
export async function roomAt(login: string, link: string): Promise<Room | undefined> {
  const r = await quiet(at(login, "rooms").then((s) => req<Room | undefined>(s.index("link").get(link)))); if (!r) return;
  return r.autoClearMs ? { ...r, msgs: r.msgs.filter((m) => m.ts >= Date.now() - r.autoClearMs) } : r;
}
export async function forgetMessage(login: string, room: string, id: number) { const r = await roomCopy(login, room); if (r?.msgs.some((m) => m.id === id)) await quiet(saveRoom(login, { ...r, pinned: r.pinned?.id === id ? null : r.pinned, msgs: r.msgs.filter((m) => m.id !== id) })); }

// Messages written without a connection, files up to 25 MB included.
export type Waiting = { localId: string; msg: Msg; d: any };
export async function keepOut(login: string, w: Waiting) { if (!wanted(login)) return false; try { await req((await at(login, "out", "readwrite")).put(w)); return true; } catch { return false; } }
export const dropOut = async (login: string, localId: string) => { if (wanted(login)) await quiet(at(login, "out", "readwrite").then((s) => req(s.delete(localId)))); };
export const allOut = async (login: string) => (wanted(login) && (await quiet(at(login, "out").then((s) => req<Waiting[]>(s.getAll()))))) || [];

export type Kept = { url: string; size: number; pin?: MediaItem };   // pin: chosen by hand in "Pictures and videos", stays until it is taken off there
export type MediaItem = { id: number; type: "image" | "gif" | "video"; media: string; mediaName: string | null; mediaSize: number; ts: number; name: string; room: string; link: string };
export const allMedia = async (login: string) => (await quiet(at(login, "media").then((s) => req<Kept[]>(s.getAll())))) || [];
export const noteMedia = async (login: string, k: Kept) => { if (wanted(login)) await req((await at(login, "media", "readwrite")).put(k)); else await (await caches.open(MEDIA)).delete(k.url); };
export async function dropMedia(login: string, url: string) { await (await caches.open(MEDIA)).delete(url); await quiet(at(login, "media", "readwrite").then((s) => req(s.delete(url)))); }

const others = (login: string) => Object.keys(localStorage).some((k) => k.startsWith("dialog_offline_") && k !== flag(login) && !/^[0-]$/.test(localStorage.getItem(k) || ""));
export async function tellWorker(on: boolean) { const r = await navigator.serviceWorker?.getRegistration().catch(() => undefined); (r?.active || r?.waiting || r?.installing)?.postMessage({ type: "offline", on }); }
// Everything of this account leaves the device; the app itself too, unless another account here still uses it.
export async function wipe(login?: string, stay = false) {
  if (!login || !possible()) return; const off = stay || localStorage.getItem(flag(login)) === "0"; localStorage.setItem(flag(login), off ? "0" : "-");
  try { if (others(login)) for (const k of await allMedia(login)) await dropMedia(login, k.url); else { await caches.delete(MEDIA); await tellWorker(false); } } catch { /* nothing there */ }
  (await quiet(db(login)))?.close(); dbs.delete(login); await new Promise<void>((ok) => { const r = indexedDB.deleteDatabase(nameOf(login)); r.onsuccess = r.onerror = r.onblocked = () => ok(); });
  if (!off) localStorage.removeItem(flag(login));   // signed out, not turned off: the next time it is on again
}
// The page was closed while it was being cleared: finish it.
for (const k of Object.keys(localStorage)) if (k.startsWith("dialog_offline_") && localStorage.getItem(k) === "-") void wipe(k.slice(15));
