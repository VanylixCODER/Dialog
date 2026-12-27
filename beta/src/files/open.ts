// What can be done with a file from the list: play it here, open it with the system, save it, show its folder.
import { create } from "zustand";
import { android, type AndroidShell } from "../lib/native";
import { toast } from "../lib/store";
import { t } from "../lib/i18n";
import { blobOf, shell } from "./disk";
import { patch, type Item } from "./library";

const EXT: Record<string, string> = { image: "png jpg jpeg gif webp avif bmp svg", video: "mp4 webm mov m4v ogv mkv", audio: "mp3 ogg oga opus wav m4a flac aac weba" };
export const ext = (x: { name: string }) => { const m = /\.([a-z0-9]{1,8})$/i.exec(x.name); return m ? m[1].toLowerCase() : ""; };
export type Kind = "image" | "video" | "audio" | "torrent" | "archive" | "file";
export function kindOf(x: { name: string; mime: string }): Kind {
  const e = ext(x), m = x.mime.split("/")[0]; if (m === "image" || m === "video" || m === "audio") return m; for (const k in EXT) if (EXT[k].split(" ").includes(e)) return k as Kind;
  return e === "torrent" ? "torrent" : /^(zip|rar|7z|tar|gz|xz|zst|bz2|iso)$/.test(e) ? "archive" : "file";
}
export const plays = (x: { name: string; mime: string }) => ["image", "video", "audio"].includes(kindOf(x));

// An address the page can play from; `off` gives the memory back.
export async function urlOf(x: Item): Promise<{ url: string; off: () => void } | null> {
  if (x.url) return { url: x.url, off: () => {} }; if (x.token && shell()) return { url: await shell()!.url(x.token), off: () => {} };
  const b = await blobOf(x); if (!b) return null; const url = URL.createObjectURL(b.type ? b : b.slice(0, b.size, x.mime)); return { url, off: () => URL.revokeObjectURL(url) };
}
export const useView = create<{ x: Item | null }>(() => ({ x: null }));
const lost = (x: Item) => { if (x.dir !== "plain") patch(x.id, { state: "lost" }); toast({ kind: "error", title: t("dl_lost") }); };
export async function openItem(x: Item) {
  if (plays(x)) return useView.setState({ x });
  if (x.token && shell()) return (await shell()!.openFile(x.token)) || lost(x); return saveItem(x, true);
}
const droid = android as (AndroidShell & { saveStart?: (name: string, mime: string, size: string) => string; saveChunk?: (id: string, b64: string) => boolean; saveEnd?: (id: string, open: boolean) => boolean; openUrl?: (url: string, name: string) => void }) | null;
export async function saveItem(x: Item, open = false) {
  if (x.token && shell()) return shell()!.show(x.token);
  if (!x.url && droid?.saveStart) {
    const b = await blobOf(x); if (!b) return lost(x); const id = droid.saveStart(x.name, x.mime, String(x.size)); if (!id) return toast({ kind: "error", title: t("dl_no_space") });
    const read = (c: Blob) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] || ""); r.onerror = () => no(r.error); r.readAsDataURL(c); });
    for (let o = 0; o < b.size; o += 3 << 20) if (!droid.saveChunk!(id, await read(b.slice(o, o + (3 << 20))))) return toast({ kind: "error", title: t("dl_disk") });
    droid.saveEnd!(id, open); return;
  }
  const u = await urlOf(x); if (!u) return lost(x); const a = document.createElement("a"); a.href = u.url; a.download = x.name; a.click(); setTimeout(u.off, 6e5);
}
