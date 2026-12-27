// Torrents, for the desktop app (desktop/src/torrents.js does the work). They live in the same list as other downloads.
import { create } from "zustand";
import { onReady } from "../lib/store";
import { patch, put, useFiles, item, type Item } from "./library";

export type TFile = { name: string; path: string; size: number };
export type Torrent = { key: string; name: string; size: number; files: TFile[]; folder: string; at: number; got: number; done: boolean; paused: boolean; sent?: number; speed?: number; up?: number; peers?: number; checking?: boolean; doneAt?: number; error?: string; gone?: boolean };
export type Peek = { key: string; name: string; size: number; files: TFile[]; have: boolean; folder: string };
export type TorrentShell = {
  peek(src: string | ArrayBuffer): Promise<Peek>; add(key: string, folder?: string): Promise<void>; list(): Promise<Torrent[]>; pause(key: string): Promise<void>; resume(key: string): Promise<void>; remove(key: string, disk: boolean): Promise<void>;
  open(key: string): Promise<boolean>; show(key: string): Promise<void>; file(key: string, i: number): Promise<{ token: string; name: string; size: number }>; torrent(key: string): Promise<ArrayBuffer>; folder(): Promise<{ id: string; path: string } | null>; on(f: (x: Torrent) => void): void;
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
export type Adding = { src?: { url: string } | { file: File } } | null;
export const useAdding = create<{ a: Adding }>(() => ({ a: null }));
export const addTorrent = (src?: { url: string } | { file: File }) => useAdding.setState({ a: { src } });
