// Where the bytes of a file are: a file the person picked, the browser's own disk space, or a real folder (desktop app).
import type { Item } from "./library";

type Files = NonNullable<NonNullable<Window["dialogDesktop"]>["files"]>;
export const shell = (): Files | null => window.dialogDesktop?.files || null;
export const canStore = () => !!shell() || (!!navigator.storage?.getDirectory && typeof Worker !== "undefined");

let worker: Worker | null = null, seq = 0; const waiting = new Map<number, { ok: (v: any) => void; no: (e: Error) => void }>();
function ask(op: string, a: object, move: Transferable[] = []): Promise<any> {
  if (!worker) { worker = new Worker(new URL("./disk.worker.ts", import.meta.url), { type: "module" }); worker.onmessage = (e) => { const w = waiting.get(e.data.n); waiting.delete(e.data.n); e.data.error ? w?.no(new Error(e.data.error)) : w?.ok(e.data.r); }; }
  return new Promise((ok, no) => { const n = ++seq; waiting.set(n, { ok, no }); worker!.postMessage({ n, op, ...a }, move); });
}

// Files picked in this visit. The page can't read them again after a restart unless it was given a handle.
const picked = new Map<string, File>(), handles = new WeakMap<File, FileSystemFileHandle>();
export const remember = (f: File, h: FileSystemFileHandle) => handles.set(f, h), handleOf = (f: File) => handles.get(f);
export const setPicked = (id: string, f: File) => picked.set(id, f), forgetPicked = (id: string) => picked.delete(id);

// A file on this computer that never was a File in the page (a torrent's): enough of one to be hashed, sent and read.
export type Local = { name: string; size: number; type: string; lastModified: number; token: string; slice(a: number, b: number): { arrayBuffer(): Promise<ArrayBuffer> } };
export const localFile = (x: { token: string; name: string; size: number }, type = ""): Local => ({ ...x, type, lastModified: 0, slice: (a, b) => ({ arrayBuffer: () => shell()!.read(x.token, a, Math.min(b, x.size) - a) }) });
export async function toFile(x: Local): Promise<File> { const parts: ArrayBuffer[] = []; for (let o = 0; o < x.size; o += 8 << 20) parts.push(await x.slice(o, o + (8 << 20)).arrayBuffer()); return new File(parts, x.name, { type: x.type }); }

export type Reader = (at: number, len: number) => Promise<ArrayBuffer>;
const ofBlob = (b: Blob): Reader => (at, len) => b.slice(at, at + len).arrayBuffer();
// Can this device read the whole file right now? null = no longer.
export async function readerOf(x: Item, ask = false): Promise<Reader | null> {
  const s = shell();
  if (x.token && s) return (await s.exists(x.token)) ? (at, len) => s.read(x.token!, at, len) : null;
  const b = await blobOf(x, ask); return b && b.size === x.size ? ofBlob(b) : null;
}
export async function blobOf(x: Item, ask = false): Promise<Blob | null> {
  const p = picked.get(x.id); if (p) return p;
  try {
    if (x.handle) { const h = x.handle as any; if ((await h.queryPermission({ mode: "read" })) !== "granted" && !(ask && (await h.requestPermission({ mode: "read" })) === "granted")) return null; const f: File = await h.getFile(); return f.size === x.size && (!x.stamp || f.lastModified === x.stamp) ? f : null; }
    if (x.dir === "in" && !x.token) return (await (await (await navigator.storage.getDirectory()).getFileHandle(x.id)).getFile()).slice(0, x.size, x.mime);
  } catch { /* gone */ }
  return null;
}

// A download being written.
export type Sink = { fresh: boolean; write(at: number, b: ArrayBuffer): Promise<void>; read: Reader; close(done?: boolean): Promise<void> };
export async function sinkFor(x: Item): Promise<Sink> {
  const s = shell();
  if (x.token && s) { const t = x.token, had = await s.open(t); return { fresh: !had, write: (at, b) => s.write(t, at, b), read: (at, len) => s.read(t, at, len), close: (done) => (done ? s.done(t) : s.close(t)) }; }
  const had = await ask("open", { id: x.id, size: x.size });
  return { fresh: !had, write: (at, buf) => ask("write", { id: x.id, at, buf }, [buf]), read: (at, len) => ask("read", { id: x.id, at, len }), close: () => ask("close", { id: x.id }) };
}
export async function wipe(x: Item) { if (x.token) await shell()?.remove(x.token); else if (x.dir === "in") await ask("remove", { id: x.id }).catch(() => {}); }
export async function room(): Promise<number> { if (shell()) return shell()!.free(); try { const e = await navigator.storage.estimate(); return (e.quota || 0) - (e.usage || 0); } catch { return Infinity; } }
