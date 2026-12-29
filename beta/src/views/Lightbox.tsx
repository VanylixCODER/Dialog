import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronLeft, ChevronRight, Download, Pencil, X } from "lucide-react";
import { create } from "zustand";
import { useStore } from "../lib/store";
import type { Msg } from "../lib/types";
import { useT } from "../lib/i18n";
import { exact, size } from "../lib/format";
import { heavy, smallOf } from "../lib/picture";
import { note } from "../files/swarm";
import { editSent } from "../edit/ways";
import { IconBtn, Spinner } from "../ui/ui";

const useBox = create<{ at: { room: string; id: number; src: string; list?: Msg[] } | null }>(() => ({ at: null }));
export const openMedia = (room: string, id: number, src: string, list?: Msg[]) => useBox.setState({ at: { room, id, src, list } });   // list: to step through, when it isn't the chat's own
export function Lightbox() { const at = useBox((s) => s.at); return createPortal(<AnimatePresence>{at && <Box key="lb" at={at} />}</AnimatePresence>, document.body); }
function Box({ at }: { at: { room: string; id: number; src: string; list?: Msg[] } }) {
  const t = useT(), here = useStore((s) => s.rooms[at.room]?.msgs), msgs = at.list || here || [], pics = msgs.filter((m) => m.id && (m.type === "image" || m.type === "gif" || (at.list && m.type === "video"))), i = pics.findIndex((m) => m.id === at.id), m = pics[i], [big, setBig] = useState(false), root = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(0), [none, setNone] = useState(0), [busy, setBusy] = useState(false), small = !!m && !m.blob && heavy(m) && full !== m.id && none !== m.id;
  const can = useStore((s) => !!s.rooms[m?.room || at.room]?.can.post), orig = m ? (heavy(m) ? m.media! : m.blob || m.media!) : at.src, src = small ? smallOf(m!) : orig, close = () => useBox.setState({ at: null }), step = (d: number) => { const n = pics[i + d]; if (n) { setBig(false); openMedia(n.room || at.room, n.id, n.blob || n.media!, at.list); } };
  useEffect(() => { const b = document.activeElement as HTMLElement | null; root.current?.focus(); return () => b?.focus?.({ preventScroll: true }); }, []);
  return (
    <motion.div ref={root} className="lb" role="dialog" aria-modal="true" aria-label={t("photo")} tabIndex={-1} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }}
      onKeyDown={(e) => { if (e.key === "Escape") close(); if (e.key === "ArrowLeft") step(-1); if (e.key === "ArrowRight") step(1); }} onClick={(e) => { if (!(e.target as Element).closest("img,video,button,a")) close(); }}>
      <header>{m && <span><b>{m.name}</b><small>{exact(m.ts)}</small></span>}{small && <button type="button" className="btn small lb-hd" onClick={() => { setFull(m!.id); setBusy(true); }}>{t("photo_full")} · {size(m!.mediaSize)}</button>}{busy && <Spinner />}{m && (m.type === "image" || m.type === "video") && m.media?.startsWith("/uploads/") && !/\.(gif|svg)$/i.test(m.media) && can && <IconBtn label={t("ed_send")} onClick={() => { close(); void editSent(m, m.room || at.room); }}><Pencil size={18} /></IconBtn>}<a className="ib" href={orig} download={m?.mediaName || "photo"} aria-label={t("save")} onClick={() => m && note(m, useStore.getState().rooms[at.room]?.link || "")}><Download size={19} /></a><IconBtn label={t("close")} tip={false} onClick={close}><X size={21} /></IconBtn></header>
      {m?.type === "video" ? <video key={m.id} src={src} controls autoPlay playsInline /> : <motion.img key={m ? m.id : src} src={src} onLoad={() => setBusy(false)} onError={() => { setBusy(false); if (small) setNone(m!.id); }} alt={m?.mediaName || t("photo")} data-big={big || undefined} onClick={() => setBig(!big)} drag={big} dragConstraints={{ left: -900, right: 900, top: -900, bottom: 900 }} initial={{ scale: 0.94, opacity: 0 }} animate={{ scale: big ? 2.2 : 1, opacity: 1, ...(big ? {} : { x: 0, y: 0 }) }} transition={{ type: "spring", stiffness: 380, damping: 36 }} />}
      {i > 0 && <button type="button" className="ib lb-l" aria-label="←" onClick={() => step(-1)}><ChevronLeft size={26} /></button>}{i >= 0 && i < pics.length - 1 && <button type="button" className="ib lb-r" aria-label="→" onClick={() => step(1)}><ChevronRight size={26} /></button>}
    </motion.div>
  );
}
