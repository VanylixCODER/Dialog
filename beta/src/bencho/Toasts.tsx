// After Bencho's toast-stack: newest in front, the rest tucked behind; pointing at it fans it out.
import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { CircleAlert, CircleCheck, Info, X } from "lucide-react";
import { dismiss, useStore } from "../lib/store";
import { openLink } from "../lib/router";
import { useT } from "../lib/i18n";
import { Avatar } from "../ui/ui";

const H = 62, GAP = 8, PEEK = 10;
export function Toasts() {
  const list = useStore((s) => s.toasts), [open, setOpen] = useState(false), t = useT();
  const n = list.length, h = open ? n * H + (n - 1) * GAP : H + (Math.min(n, 3) - 1) * PEEK;
  return (
    <div className="toasts" role="status" aria-live="polite" style={{ height: n ? h : 0 }} onPointerEnter={() => setOpen(true)} onPointerLeave={() => setOpen(false)}>
      <AnimatePresence>
        {list.map((x, k) => {
          const y = open ? k * (H + GAP) : Math.min(k, 2) * PEEK, Icon = x.kind === "ok" ? CircleCheck : x.kind === "error" ? CircleAlert : Info;
          const body = <><span className="toast-ic" data-kind={x.kind}>{x.login || x.hook ? <Avatar login={x.login} hook={x.hook} name={x.title} size={36} /> : <Icon size={20} />}</span><span className="toast-tx"><b>{x.title}</b>{x.body && <span>{x.body}</span>}</span></>;
          return (
            <motion.div key={x.id} className="toast" style={{ height: H, zIndex: 10 - k }} drag="x" dragSnapToOrigin dragConstraints={{ left: 0, right: 0 }} dragElastic={0.6} onDragEnd={(_, i) => { if (Math.abs(i.offset.x) > 90) dismiss(x.id); }}
              initial={{ y: -24, opacity: 0, scale: 0.96 }} animate={{ y, opacity: open || k < 3 ? 1 : 0, scale: open ? 1 : 1 - Math.min(k, 2) * 0.05 }} exit={{ opacity: 0, x: 60, transition: { duration: 0.2 } }} transition={{ type: "spring", stiffness: 380, damping: 34 }}>
              {x.link ? <button type="button" className="toast-go" onClick={() => { dismiss(x.id); void openLink(x.link!); }}>{body}</button> : <div className="toast-go">{body}</div>}
              {x.action && <button type="button" className="btn small" onClick={() => { x.action!.run(); dismiss(x.id); }}>{x.action.label}</button>}
              <button type="button" className="ib small" aria-label={t("close")} onClick={() => dismiss(x.id)}><X size={16} /></button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
