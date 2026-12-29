// The ways into the editor: from a message, from the composer, or to make a sticker.
import { send, setAtBottom, toast, useStore } from "../lib/store";
import { t } from "../lib/i18n";
import { ui } from "../lib/sound";
import type { Msg } from "../lib/types";
import { asUrl } from "../ui/image";
import { api } from "../lib/api";
import { editable, openStudio } from "./open";
import { loadStickers, useStickers } from "../lib/stickers";

const no = () => void toast({ kind: "error", title: t("ed_bad") });
export async function fileOf(src: string, name: string) { const r = await fetch(src); if (!r.ok) throw new Error("file"); const b = await r.blob(); return new File([b], name, { type: b.type, lastModified: Date.now() }); }
// A picture or film somebody sent → changed → sent to the same chat as a new message.
export async function editSent(m: Msg, room: string) {
  const f = await fileOf(m.blob || m.media!, m.mediaName || (m.type === "video" ? "video.mp4" : "photo.jpg")).catch(() => null); if (!f || !(await editable(f))) return no();
  openStudio({ kind: m.type === "video" ? "video" : "photo", file: f, send: useStore.getState().rooms[room]?.name || "", done: (x) => { ui("send"); setAtBottom(true); send(room, { file: x.file, name: x.file.name, text: x.caption }); } });
}
// null: with the camera first.
export async function makeSticker(f: File | null) {
  if (f && !(await editable(f))) return no(); await loadStickers().catch(() => {});
  const { mine } = useStickers.getState(); openStudio({ kind: "sticker", file: f, packs: [...new Set((mine || []).map((s) => s.pack).filter(Boolean))], done: async (x) => { await api("/api/stickers", { name: x.name, pack: x.pack, media: await asUrl(x.file) }); toast({ kind: "ok", title: t("stk_saved") }); void loadStickers(); } });
}
