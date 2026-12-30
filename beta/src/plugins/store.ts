// The plugins installed on this device: IndexedDB "dialog-plugins", one entry per account and plugin. Nothing of it is on the
// server; a quick note in localStorage says whether there is anything to start at all.
import { create } from "zustand";
import type { Perm, PFiles, PTag } from "../../../plugin-rules.js";

export type Setting = { type: "switch" | "text" | "area" | "number" | "slider" | "select" | "color" | "key"; label: string; about?: string; value: unknown; options?: { value: string; label: string }[]; min?: number; max?: number; step?: number };
export type Installed = {
  key: string; login: string; id: string; v: number; name: string; owner: string; ownerName: string; tags: PTag[]; perms: Perm[]; hosts: string[]; ports: number[]; size: number; level: number; mobile: boolean; shot: string;
  files: PFiles; on: boolean; at: number; test?: boolean; settings?: Record<string, Setting>; saved?: Record<string, unknown>; off?: "removed" | "crash" | "update";
};
export const useInstalled = create<{ list: Installed[]; ready: boolean; state: Record<string, { run: "on" | "err" | "stuck"; err?: string }>; log: { id: string; k: string; x: string; at: number }[]; newer: Record<string, number>; master: boolean }>(() => ({ list: [], ready: false, state: {}, log: [], newer: {}, master: localStorage.getItem("dialog_plugins_off") !== "1" }));

let db: Promise<IDBDatabase> | null = null;
const open = () => (db ||= new Promise((ok, no) => { const r = indexedDB.open("dialog-plugins", 1); r.onupgradeneeded = () => { r.result.createObjectStore("items", { keyPath: "key" }); r.result.createObjectStore("data"); }; r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); db = null; }; ok(r.result); }; r.onerror = () => { db = null; no(r.error); }; }));
const req = <T,>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const at = async (s: "items" | "data", w?: boolean) => (await open()).transaction(s, w ? "readwrite" : "readonly").objectStore(s);

const flag = (login: string) => "dialog_plugins_" + login;
export const anyFor = (login: string) => localStorage.getItem(flag(login)) === "1";
const note = (login: string) => { const n = useInstalled.getState().list.some((x) => x.login === login && !x.test); if (n) localStorage.setItem(flag(login), "1"); else localStorage.removeItem(flag(login)); };
export async function loadAll(login: string) { const l = (await req<Installed[]>((await at("items")).getAll())).filter((x) => x.login === login).sort((a, b) => a.at - b.at); useInstalled.setState({ list: l, ready: true }); note(login); return l; }
export async function keep(x: Installed) { useInstalled.setState((s) => ({ list: s.list.some((y) => y.key === x.key) ? s.list.map((y) => (y.key === x.key ? x : y)) : [...s.list, x] })); if (x.test) return; await req((await at("items", true)).put(x)); note(x.login); }
export async function drop(x: Installed) { useInstalled.setState((s) => ({ list: s.list.filter((y) => y.key !== x.key) })); if (x.test) return; await req((await at("items", true)).delete(x.key)); await req((await at("data", true)).delete(x.key)); note(x.login); }
export const patch = (key: string, p: Partial<Installed>) => { const x = useInstalled.getState().list.find((y) => y.key === key); return x ? keep({ ...x, ...p }) : Promise.resolve(); };

// What a plugin remembers for itself (dialog.storage): at most 1 MB each, written a moment later in one go.
const mem = new Map<string, Record<string, unknown>>(), due = new Map<string, number>();
export async function readData(x: Installed) { let d = mem.get(x.key); if (!d) { d = (x.test ? undefined : await req<Record<string, unknown> | undefined>((await at("data")).get(x.key)).catch(() => undefined)) || {}; mem.set(x.key, d); } return d; }
export async function writeData(x: Installed, k: string, v: unknown) {
  const d = { ...(await readData(x)) }; if (v === null || v === undefined) delete d[k]; else d[k] = v;
  if (JSON.stringify(d).length > 1048576) throw new Error("storage is full (1 MB)"); mem.set(x.key, d); if (x.test) return;
  clearTimeout(due.get(x.key)); due.set(x.key, window.setTimeout(async () => { if (useInstalled.getState().list.some((y) => y.key === x.key)) await req((await at("data", true)).put(mem.get(x.key), x.key)).catch(() => {}); }, 400));
}
export const forgetData = (key: string) => { clearTimeout(due.get(key)); mem.delete(key); };
// Signing out: what plugins remembered may hold words from chats, so it goes; the plugins themselves stay for the next time.
export async function wipeData(login: string) { for (const k of [...mem.keys()]) if (k.startsWith(login + "/")) forgetData(k); if (!anyFor(login)) return; const s = await at("data", true); for (const k of await req(s.getAllKeys())) if (String(k).startsWith(login + "/")) s.delete(k); }
// What somebody is still writing (views/PluginEdit.tsx). Not under the account's own keys, so signing out leaves it.
export const getDraft = async <T,>(k: string) => req<T | undefined>((await at("data")).get(k));
export const setDraft = async (k: string, v: unknown) => { const s = await at("data", true); if (v === undefined) await req(s.delete(k)); else await req(s.put(v, k)); };
