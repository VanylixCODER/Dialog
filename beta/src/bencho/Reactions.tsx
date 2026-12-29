// After Bencho's emoji-reactions: a picker pill whose emoji swells under the pointer, and chips
// whose counts roll.
import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Plus } from "lucide-react";
import { useT } from "../lib/i18n";
import { Emo } from "../lib/emoji";

export const QUICK = ["👍", "❤️", "😂", "🔥", "😮", "😢", "🎉"];
export function ReactionBar({ mine, onPick, onMore }: { mine: string[]; onPick: (e: string) => void; onMore: () => void }) {
  const [at, setAt] = useState(-1), t = useT();
  return (
    <div className="rx-pill" role="group" aria-label={t("react")} onPointerLeave={() => setAt(-1)}>
      {QUICK.map((e, i) => (
        <motion.button key={e} type="button" className="rx-emo" aria-label={e} aria-pressed={mine.includes(e)} data-mine={mine.includes(e) || undefined} onPointerEnter={() => setAt(i)} onClick={() => onPick(e)}
          initial={{ opacity: 0, y: 8, scale: 0.5 }} animate={{ opacity: 1, y: at === i ? -3 : 0, scale: at === i ? 1.25 : 1 }} transition={{ type: "spring", bounce: 0.3, duration: 0.25, delay: at < 0 ? 0.02 + i * 0.018 : 0 }}><Emo e={e} lazy={false} /></motion.button>
      ))}
      <button type="button" className="rx-emo more" aria-label={t("more")} onClick={onMore}><Plus size={18} /></button>
    </div>
  );
}
export function Count({ n }: { n: number }) {
  return <span className="rx-n" aria-label={String(n)}>{[...String(n)].map((d, i, a) => <span key={a.length - i} aria-hidden="true"><span style={{ transform: `translateY(${-Number(d) * 1.4}em)` }}>{[..."0123456789"].map((x) => <i key={x}>{x}</i>)}</span></span>)}</span>;
}
export function Chips({ reactions, me, names, onToggle }: { reactions: Record<string, string[]>; me: string; names: (l: string) => string; onToggle: (e: string) => void }) {
  const list = Object.entries(reactions).filter(([, l]) => l.length); if (!list.length) return null;
  return (
    <div className="rx-row">
      <AnimatePresence initial={false} mode="popLayout">
        {list.map(([e, l]) => (
          <motion.button key={e} type="button" className="rx-chip" data-mine={l.includes(me) || undefined} aria-pressed={l.includes(me)} title={l.map(names).join(", ")} whileTap={{ scale: 0.92 }} onClick={() => onToggle(e)}
            initial={{ opacity: 0, scale: 0.5 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.5, transition: { duration: 0.14 } }} transition={{ type: "spring", bounce: 0.35, duration: 0.4 }}><span><Emo e={e} /></span><Count n={l.length} /></motion.button>
        ))}
      </AnimatePresence>
    </div>
  );
}
