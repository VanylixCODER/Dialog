// After Bencho's liq-toggle: a droplet that stretches along its travel and can be dragged.
import { useEffect, useRef, useState } from "react";
import { animate, motion, useMotionValue, useSpring, useTransform, useVelocity } from "framer-motion";
import { motionOff } from "../lib/theme";
import { ui } from "../lib/sound";
import { mirrored } from "../lib/i18n";

const TRACK = 48, THUMB = 20, PAD = 4, OPEN = TRACK - THUMB - PAD;
export function Switch({ on, onChange: change, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  const rail = useRef<HTMLButtonElement>(null), x = useMotionValue(on ? OPEN : PAD), [held, setHeld] = useState(false);
  const onChange = (v: boolean) => { ui(v ? "on" : "off"); change(v); }, grip = useRef<{ from: number; at: number; moved: boolean } | null>(null), dragged = useRef(false);
  const v = useSpring(useVelocity(x), { stiffness: 380, damping: 34, mass: 0.6 });
  const wide = useTransform(v, (n) => 1 + Math.min(0.35, Math.abs(n) / 700)), tall = useTransform(wide, (w) => 1 / w);
  useEffect(() => { if (held) return; if (motionOff()) return x.set(on ? OPEN : PAD); const a = animate(x, on ? OPEN : PAD, { type: "spring", stiffness: 420, damping: 30, mass: 0.9 }); return () => a.stop(); }, [on, held, x]);
  const end = () => {
    const g = grip.current; grip.current = null; setHeld(false); if (!g?.moved) return;
    dragged.current = true; setTimeout(() => (dragged.current = false));
    const next = x.get() > (OPEN + PAD) / 2; if (next !== on) onChange(next);
  };
  return (
    <button ref={rail} type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} className="sw" data-on={on || undefined}
      onPointerDown={(e) => { grip.current = { from: e.clientX, at: x.get(), moved: false }; setHeld(true); try { rail.current!.setPointerCapture(e.pointerId); } catch { /* synthetic */ } }}
      onPointerMove={(e) => { const g = grip.current; if (!g) return; const d = (e.clientX - g.from) * (mirrored() ? -1 : 1); if (Math.abs(d) > 3) g.moved = true; if (g.moved) x.set(Math.max(PAD, Math.min(OPEN, g.at + d))); }}
      onPointerUp={end} onPointerCancel={end} onClick={() => { if (!dragged.current) onChange(!on); }}>
      <motion.span style={{ x, scaleX: wide, scaleY: tall, width: THUMB, height: THUMB }} />
    </button>
  );
}
