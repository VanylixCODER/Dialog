// A picture, film or song: one that is on this device, or one still on its way (files/stream.ts).
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { Download, FolderOpen, X } from "lucide-react";
import { useT } from "../lib/i18n";
import { toast } from "../lib/store";
import { go } from "../lib/router";
import { size } from "../lib/format";
import { IconBtn, Spinner } from "../ui/ui";
import { kindOf, saveItem, urlOf, useView, type Live } from "../files/open";
import { shell } from "../files/disk";
import { more, torrents, useAdding } from "../files/torrents";
import { useSeen } from "../files/swarm";
import { useFiles, type Item } from "../files/library";
import { stateText } from "./ShareCard";

export function useUrl(x: Item | null) { const [u, set] = useState<string | null | undefined>(undefined); useEffect(() => { if (!x) return; let live = true, off = () => {}; set(undefined); void urlOf(x).then((r) => { if (!live) return r?.off(); off = r?.off || off; set(r?.url || null); }); return () => { live = false; off(); }; }, [x?.id, x?.state]); return u; }
export function Viewer() { const { x, live } = useView(); return createPortal(<AnimatePresence>{x && <Box key={x.id + x.name} x={x} live={live} />}</AnimatePresence>, document.body); }
function Box({ x, live }: { x: Item; live?: Live }) {
  const t = useT(), own = useUrl(live ? null : x), u = live ? live.url : own, k = kindOf(x), root = useRef<HTMLDivElement>(null), [bad, setBad] = useState(false), close = () => useView.setState({ x: null, live: undefined });
  const now = (useFiles((s) => s.items[x.id]) || x) as Item, seen = useSeen((s) => s[x.id]), tor = x.dir === "torrent", key = x.id.slice(1), kept = tor && more.has(key), [st, setSt] = useState<Awaited<ReturnType<NonNullable<Live["stat"]>>>>(null);
  const [ready, setReady] = useState(false), [again, setAgain] = useState(0), from = useRef(0), told = useRef(false), wait = useRef(0);
  useEffect(() => { const b = document.activeElement as HTMLElement | null; root.current?.focus(); return () => { clearTimeout(wait.current); live?.off?.(); b?.focus?.({ preventScroll: true }); }; }, []);
  useEffect(() => { if (!live?.stat) return; const f = () => void live.stat!().then(setSt, () => {}); f(); const n = setInterval(f, 1000); return () => clearInterval(n); }, []);
  const coming = !!live && (tor ? !!st && st.got < st.size : now.state !== "done"), nobody = tor ? !st?.peers : !now.peers;
  // A broken connection, or nobody who has the file for a while, is no reason to give up: go on from the same second.
  const fail = (e: React.SyntheticEvent<HTMLMediaElement | HTMLImageElement>) => {
    const m = e.currentTarget as HTMLMediaElement; if (!coming || !(m.error?.code === 2 || nobody) || (now.state === "error" && !tor)) return setBad(true);
    from.current = m.currentTime || from.current; setReady(false); wait.current = window.setTimeout(() => setAgain((n) => n + 1), 1500);
  };
  const media = {
    src: again ? `${u}?${again}` : u || undefined, controls: true, autoPlay: true, onError: fail, onLoadedMetadata: (e: React.SyntheticEvent<HTMLMediaElement>) => { if (from.current) e.currentTarget.currentTime = from.current; },
    onWaiting: () => setReady(false), onPlaying: () => setReady(true), onLoadedData: () => setReady(true),
    // Films often carry sound (Dolby, DTS) or a picture that browsers can't decode: say so instead of playing in silence.
    onTimeUpdate: (e: React.SyntheticEvent<HTMLMediaElement>) => { const v = e.currentTarget as any; if (told.current || k !== "video" || v.currentTime - from.current < 4) return; told.current = true; if (!v.videoWidth || (x.size > 100 * 1048576 && v.webkitAudioDecodedByteCount === 0)) toast({ kind: "info", title: t("view_codec"), body: t("view_codec_d") }); },
  };
  const line = tor ? st && (coming ? [`${size(st.got) || "0 B"} / ${size(st.size)}`, st.speed > 500 ? `${size(st.speed)}/s` : "", t("tor_peers", { n: st.peers })].filter(Boolean).join(" · ") : size(st.size)) : live && now.state !== "done" ? stateText(now, seen) : "";
  const keep = async () => { close(); useAdding.setState({ a: null }); try { await torrents()!.add(key); go("/app/downloads"); } catch { toast({ kind: "error", title: t("tor_bad") }); } };
  const save = tor ? (kept ? { label: t("dl_show"), icon: <FolderOpen size={19} />, run: () => void torrents()!.show(key) } : { label: t("download"), icon: <Download size={19} />, run: () => void keep() }) : live && now.state !== "done" ? null : { label: t(now.token && shell() ? "dl_show" : "dl_save"), icon: now.token && shell() ? <FolderOpen size={19} /> : <Download size={19} />, run: () => void saveItem(now) };
  return (
    <motion.div ref={root} className="lb viewer" role="dialog" aria-modal="true" aria-label={x.name} tabIndex={-1} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }} onKeyDown={(e) => { if (e.key === "Escape") close(); }} onClick={(e) => { if (!(e.target as Element).closest("img,video,audio,button,a,p")) close(); }}>
      <header><span><b>{x.name}</b><small>{line || size(x.size)}</small></span>{save && <IconBtn label={save.label} tip={false} onClick={save.run}>{save.icon}</IconBtn>}<IconBtn label={t("close")} tip={false} onClick={close}><X size={21} /></IconBtn></header>
      {bad || u === null ? <p>{t(u === null ? "dl_lost" : "dl_cant_play")}</p> : !u ? <Spinner /> : k === "image" ? <img src={u} alt={x.name} onError={fail} /> : k === "video" ? <video key={again} {...media} playsInline /> : <audio key={again} {...media} />}
      {live && !ready && !bad && <div className="view-wait"><Spinner /></div>}
    </motion.div>
  );
}
