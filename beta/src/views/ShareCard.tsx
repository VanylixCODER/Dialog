// A file that comes straight from somebody's device, as it looks in a chat.
import { useEffect, useRef, useState } from "react";
import { Download, File as FileIcon, FolderOpen, Pause, Play, RotateCw, Save } from "lucide-react";
import { useStore } from "../lib/store";
import { t as tr, useT } from "../lib/i18n";
import { dur, size } from "../lib/format";
import { cx } from "../ui/ui";
import { shell } from "../files/disk";
import { useFiles, type Item } from "../files/library";
import { allow, download, pause, refind, resume, shareOf, useSeen, watch } from "../files/swarm";
import { kindOf, openItem, plays, streams } from "../files/open";
import { canStream, watchItem } from "../files/stream";
import type { Msg } from "../lib/types";

export function Ring({ p }: { p: number }) { const r = 17, c = 2 * Math.PI * r; return <svg className="dl-ring" viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r={r} /><circle cx="20" cy="20" r={r} style={{ strokeDasharray: c, strokeDashoffset: c * (1 - Math.max(0.02, p)) }} /></svg>; }
export const part = (x: Item) => (x.size ? x.got / x.size : 0);
// One line about how it's going; the same words in the chat and on the Downloads page.
export function stateText(x: Item, seen?: { all: number; some: number }): string {
  if (x.dir === "torrent") {
    if (x.state === "error") return tr("tor_bad"); const peers = tr("tor_peers", { n: x.peers || 0 }), up = x.up ? ` · ${tr("dl_sending", { s: size(x.up) })}` : "";
    if (x.got >= x.size) return x.state === "paused" ? tr("dl_done") : `${tr("tor_seed")} · ${peers}${up}`; const part = `${size(x.got) || "0 B"} / ${size(x.size)}`;
    return x.state === "paused" ? `${tr("dl_paused")} · ${part}` : `${part}${x.speed ? ` · ${size(x.speed)}/s · ${tr("dl_left", { t: dur((x.size - x.got) / x.speed) })}` : ""} · ${peers}${up}`;
  }
  const speed = x.speed ? ` · ${size(x.speed)}/s` : "";
  if (x.state === "error") return tr(x.error === "gone" ? "dl_gone" : x.error === "space" ? "dl_no_space" : "dl_disk");
  if (x.state === "lost") return tr("dl_lost"); if (x.up) return tr("dl_sending", { s: size(x.up) });
  if (x.dir === "out") return tr("dl_sharing"); if (x.state === "done") return tr("dl_done");
  const have = `${size(x.got) || "0 B"} / ${size(x.size)}`; if (x.state === "paused") return `${tr("dl_paused")} · ${have}`;
  if (x.speed) return `${have}${speed} · ${tr("dl_left", { t: dur((x.size - x.got) / x.speed) })}`;
  return x.peers ? have : seen && !seen.all && seen.some < 2 ? tr("dl_waiting") : tr("dl_finding");
}
// Points at the file again after the browser forgot it.
export function Refind({ x }: { x: Item }) {
  const t = useT(), box = useRef<HTMLInputElement>(null);
  const go = async () => { if (x.handle && (await allow(x))) return; const w = window as any; if (w.showOpenFilePicker && !shell()) { try { const [h] = await w.showOpenFilePicker(); void refind(x, await h.getFile(), h); } catch { /* closed */ } } else box.current?.click(); };
  return <><button type="button" className="btn small" onClick={go}>{t("dl_find")}</button><input ref={box} type="file" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void refind(x, f); e.target.value = ""; }} /></>;
}

export function ShareCard({ m, room, mine }: { m: Msg; room: string; mine: boolean }) {
  const t = useT(), id = shareOf(m), x = useFiles((s) => s.items[id]) as Item | undefined, seen = useSeen((s) => s[id]) as { all: number; some: number } | undefined, live = useStore((s) => s.live), box = useRef<HTMLDivElement>(null), [near, setNear] = useState(false);
  useEffect(() => { const o = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setNear(true); o.disconnect(); } }, { rootMargin: "400px" }); o.observe(box.current!); return () => o.disconnect(); }, []);
  useEffect(() => (near ? watch(id) : undefined), [near, id]);
  const chat = useStore((s) => s.rooms[room]?.link) || "", name = m.fwdName || m.name, here = x && !(x.state === "error" && x.dir === "in" && x.error === "gone"), done = here && (x.state === "done" || x.dir === "out"), off = !here && live && seen && !seen.all;
  const act = !here || x.state === "error" ? () => download(m, chat) : done ? () => openItem(x) : x.state === "paused" ? () => resume(id) : () => pause(id);
  const lost = here && x.state === "lost", label = !here || x.state === "error" ? t("download") : done ? t(plays(x) ? "play" : "open") : t(x.state === "paused" ? "dl_resume" : "pause");
  const Icon = !here || x.state === "error" ? Download : done ? (plays(x) ? Play : shell() ? FolderOpen : x.dir === "out" ? FileIcon : Save) : x.state === "paused" ? Play : Pause;
  const watchNow = async () => { if (!here || x.state === "error") await download(m, chat); const y = useFiles.getState().items[id]; if (y) watchItem(y); };
  return (
    <div className="doc share" ref={box} data-share={id} data-state={here ? x.state : off ? "off" : "new"}>
      <button type="button" className={cx("doc-ic", off && "dimmed")} aria-label={`${label} ${m.mediaName || ""}`} onClick={act} disabled={!!off || lost}>{here && !done && x.state !== "error" && <Ring p={part(x)} />}<Icon size={20} className="on" /></button>
      <span><b>{m.mediaName || t("file")}</b><small>{size(m.mediaSize)}{!here && <> · {off ? t("dl_none") : t("dl_direct")}</>}</small>
        {here && <small className="st-line" data-up={!!x.up || undefined}>{stateText(x, seen)}</small>}
        {off && <small className="st-line">{mine ? t("dl_own_off") : t("dl_ask_friend", { name })}</small>}
        {!done && !off && !lost && streams({ name: m.mediaName || "" }) && canStream() && <button type="button" className="btn small" onClick={() => void watchNow()}><Play size={14} /> {t(kindOf({ name: m.mediaName || "", mime: "" }) === "audio" ? "play" : "view_watch")}</button>}
        {lost && <Refind x={x} />}{here && x.state === "error" && <button type="button" className="btn small" onClick={() => download(m, chat)}><RotateCw size={14} /> {t("retry")}</button>}</span>
    </div>
  );
}
