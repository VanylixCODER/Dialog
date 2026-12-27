import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronLeft, ChevronRight, Download, X } from "lucide-react";
import { create } from "zustand";
import { useStore } from "../lib/store";
import { useT } from "../lib/i18n";
import { exact } from "../lib/format";
import { note } from "../files/swarm";
import { IconBtn } from "../ui/ui";

const useBox = create<{ at: { room: string; id: number; src: string } | null }>(() => ({ at: null }));
export const openMedia = (room: string, id: number, src: string) => useBox.setState({ at: { room, id, src } });
export function Lightbox() { const at = useBox((s) => s.at); return createPortal(<AnimatePresence>{at && <Box key="lb" at={at} />}</AnimatePresence>, document.body); }
function Box({ at }: { at: { room: string; id: number; src: string } }) {
  const t = useT(), msgs = useStore((s) => s.rooms[at.room]?.msgs) || [], pics = msgs.filter((m) => m.id && (m.type === "image" || m.type === "gif")), i = pics.findIndex((m) => m.id === at.id), m = pics[i], [big, setBig] = useState(false), root = useRef<HTMLDivElement>(null);
  const src = m ? m.blob || m.media! : at.src, close = () => useBox.setState({ at: null }), step = (d: number) => { const n = pics[i + d]; if (n) { setBig(false); openMedia(at.room, n.id, n.blob || n.media!); } };
  useEffect(() => { const b = document.activeElement as HTMLElement | null; root.current?.focus(); return () => b?.focus?.({ preventScroll: true }); }, []);
  return (
    <motion.div ref={root} className="lb" role="dialog" aria-modal="true" aria-label={t("photo")} tabIndex={-1} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }}
      onKeyDown={(e) => { if (e.key === "Escape") close(); if (e.key === "ArrowLeft") step(-1); if (e.key === "ArrowRight") step(1); }} onClick={(e) => { if (!(e.target as Element).closest("img,button,a")) close(); }}>
      <header>{m && <span><b>{m.name}</b><small>{exact(m.ts)}</small></span>}<a className="ib" href={src} download={m?.mediaName || "photo"} aria-label={t("save")} onClick={() => m && note(m, useStore.getState().rooms[at.room]?.link || "")}><Download size={19} /></a><IconBtn label={t("close")} tip={false} onClick={close}><X size={21} /></IconBtn></header>
      <motion.img key={src} src={src} alt={m?.mediaName || t("photo")} data-big={big || undefined} onClick={() => setBig(!big)} drag={big} dragConstraints={{ left: -900, right: 900, top: -900, bottom: 900 }} initial={{ scale: 0.94, opacity: 0 }} animate={{ scale: big ? 2.2 : 1, opacity: 1, ...(big ? {} : { x: 0, y: 0 }) }} transition={{ type: "spring", stiffness: 380, damping: 36 }} />
      {i > 0 && <button type="button" className="ib lb-l" aria-label="←" onClick={() => step(-1)}><ChevronLeft size={26} /></button>}{i >= 0 && i < pics.length - 1 && <button type="button" className="ib lb-r" aria-label="→" onClick={() => step(1)}><ChevronRight size={26} /></button>}
    </motion.div>
  );
}
