// What can be done with a file from the list: play it here, open it with the system, save it, show its folder.
import { create } from "zustand";
import { android } from "../lib/native";
import { toast } from "../lib/store";
import { t } from "../lib/i18n";
import { blobOf, shell } from "./disk";
import { patch, type Item } from "./library";

const EXT: Record<string, string> = { image: "png jpg jpeg gif webp avif bmp svg", video: "mp4 webm mov m4v ogv mkv", audio: "mp3 ogg oga opus wav m4a flac aac weba" };
export const ext = (x: { name: string }) => { const m = /\.([a-z0-9]{1,8})$/i.exec(x.name); return m ? m[1].toLowerCase() : ""; };
// Only sound, films and pictures are ever handed to a player.
export const MIME: Record<string, string> = { mp4: "video/mp4", m4v: "video/mp4", mov: "video/mp4", webm: "video/webm", ogv: "video/ogg", mkv: "video/x-matroska", mp3: "audio/mpeg", ogg: "audio/ogg", oga: "audio/ogg", opus: "audio/ogg", wav: "audio/wav", m4a: "audio/mp4", flac: "audio/flac", aac: "audio/aac", weba: "audio/webm" };
export type Kind = "image" | "video" | "audio" | "torrent" | "archive" | "file";
export function kindOf(x: { name: string; mime: string }): Kind {
  const e = ext(x), m = x.mime.split("/")[0]; if (m === "image" || m === "video" || m === "audio") return m; for (const k in EXT) if (EXT[k].split(" ").includes(e)) return k as Kind;
  return e === "torrent" ? "torrent" : /^(zip|rar|7z|tar|gz|xz|zst|bz2|iso)$/.test(e) ? "archive" : "file";
}
export const plays = (x: { name: string; mime: string }) => ["image", "video", "audio"].includes(kindOf(x));
export const streams = (x: { name: string }) => !!MIME[ext(x)];   // can be played while it arrives

// An address the page can play from; `off` gives the memory back.
export async function urlOf(x: Item): Promise<{ url: string; off: () => void } | null> {
  if (x.url) return { url: x.url, off: () => {} }; if (x.token && shell()) return { url: await shell()!.url(x.token), off: () => {} };
  const b = await blobOf(x); if (!b) return null; const url = URL.createObjectURL(b.type ? b : b.slice(0, b.size, x.mime)); return { url, off: () => URL.revokeObjectURL(url) };
}
// What the viewer shows. `live`: a file that is still arriving; how it's going, and what to do when the viewer closes.
export type Live = { url: string; stat?: () => Promise<{ got: number; size: number; speed: number; peers: number; checking?: boolean } | null>; off?: () => void; keep?: () => void };
export const useView = create<{ x: Item | null; live?: Live }>(() => ({ x: null }));
const lost = (x: Item) => { if (x.dir !== "plain") patch(x.id, { state: "lost" }); toast({ kind: "error", title: t("dl_lost") }); };
export async function openItem(x: Item) {
  if (plays(x)) return useView.setState({ x, live: undefined });
  if (x.token && shell()) return (await shell()!.openFile(x.token)) || lost(x); return saveItem(x, true);
}
const droid = android;
export async function saveItem(x: Item, open = false) {
  if (x.token && shell()) return shell()!.show(x.token);
  if (!x.url && droid?.saveStart) {
    const b = await blobOf(x); if (!b) return lost(x); const id = droid.saveStart(x.name, x.mime); if (!id) return toast({ kind: "error", title: t("dl_no_space") });
    const read = (c: Blob) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] || ""); r.onerror = () => no(r.error); r.readAsDataURL(c); });
    for (let o = 0; o < b.size; o += 3 << 20) if (!droid.saveChunk!(id, await read(b.slice(o, o + (3 << 20))))) return toast({ kind: "error", title: t("dl_disk") });
    toast(droid.saveEnd!(id, open) ? { kind: "ok", title: t("saved"), body: x.name } : { kind: "error", title: t("dl_disk") }); return;
  }
  if (!x.url && droid) return toast({ kind: "info", title: t("dl_update_app") });   // the app before 1.4 can't
  const u = await urlOf(x); if (!u) return lost(x); const a = document.createElement("a"); a.href = u.url; a.download = x.name; a.click(); setTimeout(u.off, 6e5);
}
