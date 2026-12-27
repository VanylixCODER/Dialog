// Torrents, for the desktop app (desktop/src/torrents.js does the work). They live in the same list as other downloads.
import { create } from "zustand";
import { onReady } from "../lib/store";
import { patch, put, useFiles, item, type Item } from "./library";
import { shell } from "./disk";
import { streams, useView } from "./open";

export type TFile = { name: string; path: string; size: number };
export type Torrent = { key: string; name: string; size: number; files: TFile[]; folder: string; at: number; got: number; done: boolean; paused: boolean; sent?: number; speed?: number; up?: number; peers?: number; checking?: boolean; doneAt?: number; error?: string; gone?: boolean };
export type Peek = { key: string; name: string; size: number; files: TFile[]; have: boolean; folder: string };
export type TorrentShell = {
  peek(src: string | ArrayBuffer): Promise<Peek>; add(key: string, folder?: string): Promise<void>; list(): Promise<Torrent[]>; pause(key: string): Promise<void>; resume(key: string): Promise<void>; remove(key: string, disk: boolean): Promise<void>;
  open(key: string): Promise<boolean>; show(key: string): Promise<void>; file(key: string, i: number): Promise<{ token: string; name: string; size: number }>; torrent(key: string): Promise<ArrayBuffer>; folder(): Promise<{ id: string; path: string } | null>;
  // from 1.6: playing a file while it arrives
  watch?(key: string, i: number): Promise<{ url: string; name: string; size: number }>; unwatch?(key: string): Promise<void>; stat?(key: string, i: number): Promise<{ got: number; size: number; speed: number; peers: number; checking?: boolean } | null>;
  on(f: (x: Torrent) => void): void;
};
export const torrents = (): TorrentShell | null => window.dialogDesktop?.torrents || null;
export const more = new Map<string, Torrent>();   // what the list doesn't need: files, folder
const toItem = (x: Torrent): Item => ({ id: "t" + x.key, name: x.name, size: x.size, mime: "", piece: 1, at: x.at, dir: "torrent", from: "", fromName: "", state: x.error ? "error" : x.paused ? "paused" : x.done ? "done" : "on", error: x.error, got: x.done ? x.size : x.got || 0, doneAt: x.doneAt, speed: x.speed, up: x.up, peers: x.peers, ratio: x.sent && x.size ? x.sent / x.size : 0 });
function hear(x: Torrent) {
  const id = "t" + x.key; if (x.gone) { more.delete(x.key); useFiles.setState((s) => { const { [id]: _, ...items } = s.items; return { items }; }); return; }
  more.set(x.key, x); if (!useFiles.getState().ready) return; item(id) ? patch(id, toItem(x)) : put(toItem(x));
}
torrents()?.on(hear);
onReady(() => { const t = torrents(); if (!t) return; const go = () => void t.list().then((l) => l.forEach(hear)).catch(() => {}); if (useFiles.getState().ready) go(); else { const off = useFiles.subscribe((s) => { if (s.ready) { off(); go(); } }); } });

// "Add a torrent", from the Downloads page or from a .torrent somebody sent.
export type Adding = { src?: { url: string } | { file: File } | { key: string } } | null;   // key: one from the list, to see what is in it
export const useAdding = create<{ a: Adding }>(() => ({ a: null }));
export const addTorrent = (src?: NonNullable<Adding>["src"]) => useAdding.setState({ a: { src } });

// Playing something from a torrent. A finished one is on the disk already, so the app before 1.6 can do that too.
export const canWatch = (key: string, name: string) => streams({ name }) && (!!torrents()?.watch || !!more.get(key)?.done);
export async function watchTorrent(key: string, i: number, what: string) {
  const T = torrents()!, x: Item = { id: "t" + key, name: what, size: 0, mime: "", piece: 1, at: 0, dir: "torrent", from: "", fromName: "", state: "done", got: 0 };
  if (!T.watch) { const f = await T.file(key, i); return useView.setState({ x: { ...x, name: f.name, size: f.size }, live: { url: await shell()!.url(f.token) } }); }
  const f = await T.watch(key, i), own = !more.has(key);
  useView.setState({ x: { ...x, name: f.name, size: f.size }, live: { url: f.url, stat: () => T.stat!(key, i), off: own ? () => void T.unwatch!(key) : undefined } });
}
