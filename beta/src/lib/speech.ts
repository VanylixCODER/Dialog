// Voice messages as text, made on this device (beta/src/speech/). The files for it come once from our own server (speech.js)
// and stay in the cache "dialog-speech"; the recording never leaves the device, and neither does the text, which is kept in
// IndexedDB so that nothing is worked out twice.
import { create } from "zustand";
import { fail } from "./store";
import { t } from "./i18n";
import { confirm } from "../ui/ui";
import { ApiError } from "./api";
import { size } from "./format";

export type Size = "tiny" | "base";
export const SIZES: Record<Size, { layers: number; heads: number; bytes: number }> = { tiny: { layers: 4, heads: 6, bytes: 45e6 }, base: { layers: 6, heads: 8, bytes: 81e6 } };
const files = (s: Size) => ["engine-1.31.1.wasm", "words-1.json", `${s}-1-encoder.onnx`, `${s}-1-decoder.onnx`], BYTES: Record<string, number> = { "engine-1.31.1.wasm": 14848852, "words-1.json": 1036584, "tiny-1-encoder.onnx": 10124990, "tiny-1-decoder.onnx": 30719241, "base-1-encoder.onnx": 23201314, "base-1-decoder.onnx": 53693315 };
export type Prefs = { size: Size; lang: string; auto: boolean };
const PREF = "dialog_speech", load = (): Prefs => { try { const p = JSON.parse(localStorage.getItem(PREF) || "{}"); return { size: p.size === "tiny" ? "tiny" : "base", lang: typeof p.lang === "string" ? p.lang : "", auto: p.auto === true }; } catch { return { size: "base", lang: "", auto: false }; } };
export type Said = { text: string; lang?: string; run?: "wait" | "on"; done?: number; bad?: boolean; open?: boolean };
type State = { prefs: Prefs; have: Partial<Record<Size, boolean>>; got: number | null; said: Record<string, Said> };
export const useSpeech = create<State>(() => ({ prefs: load(), have: {}, got: null, said: {} }));
export const canSpeech = typeof WebAssembly === "object" && typeof Worker === "function" && "caches" in window;
export function setSpeech(p: Partial<Prefs>) { const prefs = { ...useSpeech.getState().prefs, ...p }; localStorage.setItem(PREF, JSON.stringify(prefs)); useSpeech.setState({ prefs }); if (p.size) end(); }

// ---------- the files ----------
const BOX = "dialog-speech", url = (f: string) => "/speech/" + f;
export async function look() { if (!canSpeech || !(await caches.has(BOX))) return useSpeech.setState({ have: {} }); const c = await caches.open(BOX), have: Partial<Record<Size, boolean>> = {}; for (const s of ["tiny", "base"] as const) have[s] = (await Promise.all(files(s).map((f) => c.match(url(f))))).every(Boolean); useSpeech.setState({ have }); }
let getting: Promise<boolean> | null = null;
export const fetchAll = (s: Size) => (getting ||= (async () => {
  const c = await caches.open(BOX), need: string[] = []; for (const f of files(s)) if (!(await c.match(url(f)))) need.push(f);
  const all = need.reduce((a, f) => a + BYTES[f], 0) || 1; let n = 0; useSpeech.setState({ got: 0 });
  for (const f of need) {
    const r = await fetch(url(f)); if (!r.ok || !r.body) throw new ApiError(r.status === 503 ? "server_error" : "network", r.status, null); const rd = r.body.getReader(), l: Uint8Array<ArrayBuffer>[] = []; let had = 0;
    for (;;) { const { done, value } = await rd.read(); if (done) break; l.push(value as Uint8Array<ArrayBuffer>); had += value.length; n += value.length; useSpeech.setState({ got: Math.min(1, n / all) }); }
    if (had !== BYTES[f]) throw new ApiError("network", 0, null); await c.put(url(f), new Response(new Blob(l)));
  }
  void navigator.storage?.persist?.().catch(() => {}); await look(); return true;
})().catch((e) => { fail(e); return false; }).finally(() => { getting = null; useSpeech.setState({ got: null }); }));
export async function dropFiles() { end(); await caches.delete(BOX); setSpeech({ auto: false }); await look(); }
// The first time it says what will be loaded; nothing is fetched without a yes.
export async function ready() { const s = useSpeech.getState(); if (!s.have[s.prefs.size]) await look(); if (useSpeech.getState().have[s.prefs.size]) return true; if (getting) return getting; if (!(await confirm(t("vt_ask", { size: size(SIZES[s.prefs.size].bytes) }), t("vt_get"), false))) return false; return fetchAll(s.prefs.size); }

// ---------- the worker ----------
let w: Worker | null = null, up: Promise<void> | null = null, n = 0, idle = 0; const jobs = new Map<number, { ok: (s: Said) => void; no: (e: Error) => void; part: (text: string, done: number) => void }>();
function end() { clearTimeout(idle); w?.terminate(); w = null; up = null; for (const j of jobs.values()) j.no(new Error("stopped")); jobs.clear(); }
const rest = () => { clearTimeout(idle); idle = window.setTimeout(() => { if (!jobs.size) end(); }, 60000); };
function start(s: Size) {
  return (up ||= (async () => {
    const c = await caches.open(BOX), [engine, words, enc, dec] = await Promise.all(files(s).map(async (f) => { const r = await c.match(url(f)); if (!r) throw new Error("files"); return r.arrayBuffer(); }));
    const x = (w = new Worker(new URL("../speech/worker.ts", import.meta.url), { type: "module" }));
    await new Promise<void>((ok, no) => {
      x.onerror = (e) => { no(new Error(e.message)); if (w === x) end(); };
      x.onmessage = ({ data: m }) => { if (m.t === "ready") return ok(); if (m.t === "bad") return no(new Error(m.x)); const j = jobs.get(m.id); if (!j) return; if (m.t === "part") return j.part(m.text, m.done); jobs.delete(m.id); rest(); if (m.t === "done") j.ok({ text: m.text, lang: m.lang }); else j.no(new Error(m.x)); };
      x.postMessage({ t: "load", engine, words, enc, dec, layers: SIZES[s].layers, heads: SIZES[s].heads }, [engine, words, enc, dec]);
    });
  })().catch((e) => { end(); throw e; }));
}
async function sound(src: string) {
  const r = await fetch(src); if (!r.ok) throw new Error("no file"); const b = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(await r.arrayBuffer()); if (b.duration > 1800) throw new Error("long");
  const out = b.getChannelData(0).slice(); for (let c = 1; c < b.numberOfChannels; c++) { const d = b.getChannelData(c); for (let i = 0; i < out.length; i++) out[i] += d[i]; } if (b.numberOfChannels > 1) for (let i = 0; i < out.length; i++) out[i] /= b.numberOfChannels; return out;
}

// ---------- one message ----------
const put = (src: string, s: Said) => useSpeech.setState((x) => ({ said: { ...x.said, [src]: s } })), id = (src: string) => (src.length > 200 ? src.length + ":" + src.slice(-120) : src);
let line: Promise<unknown> = Promise.resolve();
export async function toText(src: string, again = false) {
  const had = useSpeech.getState().said[src]; if (had?.run) return; if (!again) { const kept = await saved(src); if (kept) return put(src, { ...kept, open: true }); } if (!(await ready())) return;
  put(src, { text: "", run: "wait", open: true });
  await (line = line.then(async () => {
    try {
      const p = useSpeech.getState().prefs; clearTimeout(idle); const s = await sound(src); await start(p.size); put(src, { text: "", run: "on", done: 0, open: true });
      const k = ++n, r = await new Promise<Said>((ok, no) => { jobs.set(k, { ok, no, part: (text, done) => put(src, { ...useSpeech.getState().said[src], text, run: "on", done }) }); w!.postMessage({ t: "hear", id: k, sound: s, lang: p.lang, likely: [...new Set([document.documentElement.lang, ...navigator.languages].map((l) => l.slice(0, 2).toLowerCase()))] }, [s.buffer]); });
      put(src, { ...r, open: useSpeech.getState().said[src]?.open }); await keep(src, r);
    } catch (e) { console.warn("speech:", e); put(src, { text: "", bad: true, open: true }); }
  }));
}
export const showText = (src: string, open: boolean) => { const s = useSpeech.getState().said[src]; if (s) put(src, { ...s, open }); };
// Comes into view: words that were made before are shown again, or made now if that is wanted.
export async function glance(src: string) { if (!canSpeech || useSpeech.getState().said[src]) return; const kept = await saved(src); if (useSpeech.getState().said[src]) return; if (kept) return put(src, { ...kept, open: useSpeech.getState().prefs.auto }); const s = useSpeech.getState(); if (!s.prefs.auto) return; if (!s.have[s.prefs.size]) await look(); if (useSpeech.getState().have[s.prefs.size]) void toText(src); }

// ---------- kept words ----------
let db: Promise<IDBDatabase> | null = null;
const store = async (rw?: boolean) => (await (db ||= new Promise((ok, no) => { const r = indexedDB.open("dialog-speech", 1); r.onupgradeneeded = () => r.result.createObjectStore("said", { keyPath: "id" }).createIndex("at", "at"); r.onsuccess = () => ok(r.result); r.onerror = () => { db = null; no(r.error); }; }))).transaction("said", rw ? "readwrite" : "readonly").objectStore("said");
const wait = <T,>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const saved = async (src: string) => { try { const x = await wait((await store()).get(id(src))) as { text: string; lang: string } | undefined; return x && { text: x.text, lang: x.lang }; } catch { return undefined; } };
async function keep(src: string, r: Said) { try { const s = await store(true); await wait(s.put({ id: id(src), text: r.text, lang: r.lang, at: Date.now() })); const n = await wait(s.count()); if (n > 3000) { let k = n - 2800; const c = s.index("at").openCursor(); c.onsuccess = () => { if (c.result && k-- > 0) { c.result.delete(); c.result.continue(); } }; } } catch { /* shown all the same */ } }
// Signing out takes the words along; the files stay, they are the same for everybody.
addEventListener("dialog-signing-out", () => { end(); useSpeech.setState({ said: {} }); void store(true).then((s) => s.clear()).catch(() => {}); });
