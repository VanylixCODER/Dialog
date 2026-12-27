// The list behind the Downloads page: everything this device got from someone or gives to someone. Kept in the
// browser, separately for each account.
import { create } from "zustand";

export type Item = {
  id: string; name: string; size: number; mime: string; at: number;
  dir: "in" | "out" | "plain" | "torrent";   // from a person's device, from this device, an ordinary file kept by the server, a torrent (desktop app)
  from: string; fromName: string; room?: string; chat?: string;
  // wait: nobody who has it is online. lost: this device can't find its own file any more.
  state: "on" | "wait" | "paused" | "done" | "lost" | "error"; error?: string;
  piece: number; bits?: Uint8Array; got: number; doneAt?: number;
  url?: string; token?: string; handle?: FileSystemFileHandle; stamp?: number;
  // live only
  speed?: number; up?: number; peers?: number; ratio?: number;
};
export const useFiles = create<{ items: Record<string, Item>; ready: boolean }>(() => ({ items: {}, ready: false }));
export const item = (id: string) => useFiles.getState().items[id] as Item | undefined;

let db: Promise<IDBDatabase> | null = null, who = "";
const opened = () => db || Promise.reject(new Error("closed"));
const req = <T,>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const store = async (name: string, mode: IDBTransactionMode) => (await opened()).transaction(name, mode).objectStore(name);
export async function openLibrary(login: string) {
  if (who === login) return; who = login; useFiles.setState({ items: {}, ready: false }); void db?.then((d) => d.close(), () => {});
  db = new Promise((ok, no) => { const r = indexedDB.open("dialog-files-" + login, 1); r.onupgradeneeded = () => { r.result.createObjectStore("items", { keyPath: "id" }); r.result.createObjectStore("hashes"); }; r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  try { const all = await req<Item[]>((await store("items", "readonly")).getAll()); if (who === login) useFiles.setState({ items: Object.fromEntries(all.map((x) => [x.id, x])), ready: true }); } catch { useFiles.setState({ ready: true }); }
}
export function closeLibrary() { who = ""; void db?.then((d) => d.close(), () => {}); db = null; useFiles.setState({ items: {}, ready: false }); }

const LIVE = ["speed", "up", "peers", "ratio"] as const, later = new Map<string, number>();
async function save(id: string) { later.delete(id); const x = item(id); if (!x || x.dir === "torrent") return; const y = { ...x }; for (const k of LIVE) delete y[k]; try { (await store("items", "readwrite")).put(y); } catch { /* private window: the list lasts as long as the page */ } }
export function put(x: Item) { useFiles.setState((s) => ({ items: { ...s.items, [x.id]: x } })); void save(x.id); }
export function patch(id: string, p: Partial<Item>, soon = false) {
  const x = item(id); if (!x) return; useFiles.setState((s) => ({ items: { ...s.items, [id]: { ...x, ...p } } }));
  if (Object.keys(p).every((k) => (LIVE as readonly string[]).includes(k))) return;
  if (!soon) { clearTimeout(later.get(id)); void save(id); } else if (!later.has(id)) later.set(id, window.setTimeout(() => void save(id), 1000));
}
export async function forget(id: string) { clearTimeout(later.get(id)); later.delete(id); useFiles.setState((s) => { const { [id]: _, ...items } = s.items; return { items }; }); try { (await store("items", "readwrite")).delete(id); (await store("hashes", "readwrite")).delete(id); } catch { /* same */ } }
export async function keepHashes(id: string, h: ArrayBuffer) { try { (await store("hashes", "readwrite")).put(h, id); } catch { /* same */ } }
export async function hashesOf(id: string): Promise<ArrayBuffer | undefined> { try { return await req((await store("hashes", "readonly")).get(id)); } catch { return undefined; } }

export const has = (b: Uint8Array, i: number) => !!(b[i >> 3] & (1 << (i & 7))), mark = (b: Uint8Array, i: number) => { b[i >> 3] |= 1 << (i & 7); };
export const count = (x: { size: number; piece: number }) => Math.ceil(x.size / x.piece), lenOf = (x: { size: number; piece: number }, i: number) => Math.min(x.piece, x.size - i * x.piece);
