// Your own sounds (Settings, Sound & calls): which slot has one, and the sound itself. They belong to this device like
// the volumes next to them, so nothing goes to the server. The list is in localStorage, the sounds in a database of their own.
import { create } from "zustand";

export const RINGS = ["ringtone", "ringback"] as const, ALERTS = ["message", "mention"] as const, CALLS = ["call_start", "call_end", "user_join", "user_leave", "mic_on", "mic_off", "deafen_on", "deafen_off", "camera_on", "camera_off", "screen_start", "screen_stop"] as const;
export const SLOTS = [...RINGS, ...ALERTS, ...CALLS];
export type Slot = (typeof SLOTS)[number];
export const most = (s: Slot) => ((RINGS as readonly string[]).includes(s) ? 60 : 10);   // seconds
export type Clip = { name: string; sec: number; at: number };
type List = Partial<Record<Slot, Clip>>;

const KEY = "dialog_sounds", read = (): List => { try { return JSON.parse(localStorage.getItem(KEY) || "{}"); } catch { return {}; } };
export const useClips = create<{ list: List }>(() => ({ list: read() }));
const write = (list: List) => { localStorage.setItem(KEY, JSON.stringify(list)); useClips.setState({ list }); };
addEventListener("storage", (e) => { if (e.key === KEY) useClips.setState({ list: read() }); });   // another tab

const wait = <T,>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
let opened: Promise<IDBDatabase> | null = null;
const db = () => (opened ||= new Promise<IDBDatabase>((ok, no) => { const r = indexedDB.open("dialog-sounds", 1); r.onupgradeneeded = () => r.result.createObjectStore("clips"); r.onsuccess = () => { r.result.onclose = () => { opened = null; }; ok(r.result); }; r.onerror = () => { opened = null; no(r.error); }; }));
const change = async (f: (s: IDBObjectStore) => void) => { const x = (await db()).transaction("clips", "readwrite"); f(x.objectStore("clips")); await new Promise<void>((ok, no) => { x.oncomplete = () => ok(); x.onabort = x.onerror = () => no(x.error); }); };

export const clip = async (s: Slot): Promise<Blob | undefined> => { try { return await wait<Blob | undefined>((await db()).transaction("clips").objectStore("clips").get(s)); } catch { return undefined; } };
export async function saveClip(s: Slot, b: Blob, name: string, sec: number) { await change((x) => x.put(b, s)); write({ ...read(), [s]: { name, sec, at: Date.now() } }); }
export async function dropClip(s: Slot) { const l = read(); delete l[s]; write(l); await change((x) => x.delete(s)).catch(() => {}); }
