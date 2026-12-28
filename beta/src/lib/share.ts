// "Share" in another app → Dialog. The Android app keeps what came in and hands it over when the page asks; an installed
// web app gets it from the browser as a form, which the service worker (public/sw.js) puts aside in a cache. Either way it
// lands here, and the window with your chats opens (views/Share.tsx).
import { create } from "zustand";
import { useStore } from "./store";
import { android } from "./native";
import { bytes } from "../ui/image";

export type Shared = { text: string; names: { name: string; size: number }[]; files: File[]; ready: boolean; pct: number };
export const useShared = create<{ on: Shared | null }>(() => ({ on: null }));
export const sharedDone = () => useShared.setState({ on: null });
const box = "dialog-share", wait = () => new Promise((r) => setTimeout(r));

async function fromPhone() {
  const raw = android?.sharedTake?.(); if (!raw) return; const { text, files } = JSON.parse(raw) as { text: string; files: { name: string; mime: string; size: number }[] };
  const on: Shared = { text, names: files, files: [], ready: !files.length, pct: 0 }, all = files.reduce((a, f) => a + f.size, 0) || 1; let had = 0; useShared.setState({ on });
  const still = () => useShared.getState().on?.names === files, out: File[] = [];
  // About a megabyte at a time, so the page keeps moving while a film comes over.
  for (let i = 0; i < files.length; i++) {
    const parts: Blob[] = []; for (;;) { const b = android!.sharedRead!(i); if (!b) break; const x = bytes("data:;base64," + b); parts.push(x); had += x.size; if (!still()) return; useShared.setState({ on: { ...on, pct: Math.min(99, Math.round((had / all) * 100)) } }); await wait(); }
    const f = new File(parts, files[i].name, { type: files[i].mime }); if (f.size) out.push(f);
  }
  if (still()) useShared.setState({ on: { ...on, files: out, ready: true } });
}
async function fromBrowser() {
  if (!new URLSearchParams(location.search).has("share") || !("caches" in window) || !(await caches.has(box))) return;
  const c = await caches.open(box), files: File[] = []; let text = "";
  for (const k of await c.keys()) { const r = (await c.match(k))!; if (k.url.endsWith("/text")) text = await r.text(); else files.push(new File([await r.blob()], decodeURIComponent(r.headers.get("x-name") || "file"), { type: r.headers.get("content-type") || "" })); }
  await caches.delete(box); if (text || files.length) useShared.setState({ on: { text, names: files, files, ready: true, pct: 100 } });
}
let busy = false;
const look = async () => { if (busy || useStore.getState().phase !== "ready") return; busy = true; try { if (android) await fromPhone(); else await fromBrowser(); } catch (e) { console.error("share", e); } busy = false; };
// Not signed in yet: it waits until somebody is.
useStore.subscribe((s, o) => { if (s.phase === "ready" && o.phase !== "ready") void look(); });
(window as any).__dialogShare = () => { sharedDone(); setTimeout(look, 50); };
