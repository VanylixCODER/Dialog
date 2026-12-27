// A downloaded picture, film or song, played from this device.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { Download, FolderOpen, X } from "lucide-react";
import { useT } from "../lib/i18n";
import { size } from "../lib/format";
import { IconBtn, Spinner } from "../ui/ui";
import { kindOf, saveItem, urlOf, useView } from "../files/open";
import { shell } from "../files/disk";
import type { Item } from "../files/library";

export function useUrl(x: Item | null) { const [u, set] = useState<string | null | undefined>(undefined); useEffect(() => { if (!x) return; let live = true, off = () => {}; set(undefined); void urlOf(x).then((r) => { if (!live) return r?.off(); off = r?.off || off; set(r?.url || null); }); return () => { live = false; off(); }; }, [x?.id, x?.state]); return u; }
export function Viewer() { const x = useView((s) => s.x); return createPortal(<AnimatePresence>{x && <Box key={x.id} x={x} />}</AnimatePresence>, document.body); }
function Box({ x }: { x: Item }) {
  const t = useT(), u = useUrl(x), k = kindOf(x), root = useRef<HTMLDivElement>(null), [bad, setBad] = useState(false), close = () => useView.setState({ x: null });
  useEffect(() => { const b = document.activeElement as HTMLElement | null; root.current?.focus(); return () => b?.focus?.({ preventScroll: true }); }, []);
  const fail = () => setBad(true);
  return (
    <motion.div ref={root} className="lb viewer" role="dialog" aria-modal="true" aria-label={x.name} tabIndex={-1} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }} onKeyDown={(e) => { if (e.key === "Escape") close(); }} onClick={(e) => { if (!(e.target as Element).closest("img,video,audio,button,a,p")) close(); }}>
      <header><span><b>{x.name}</b><small>{size(x.size)}</small></span><IconBtn label={t(x.token && shell() ? "dl_show" : "dl_save")} tip={false} onClick={() => void saveItem(x)}>{x.token && shell() ? <FolderOpen size={19} /> : <Download size={19} />}</IconBtn><IconBtn label={t("close")} tip={false} onClick={close}><X size={21} /></IconBtn></header>
      {bad || u === null ? <p>{t(u === null ? "dl_lost" : "dl_cant_play")}</p> : !u ? <Spinner /> : k === "image" ? <img src={u} alt={x.name} onError={fail} /> : k === "video" ? <video src={u} controls autoPlay playsInline onError={fail} /> : <audio src={u} controls autoPlay onError={fail} />}
    </motion.div>
  );
}
