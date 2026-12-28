// The line between two columns (or under the call on top): drag it, use the arrow keys, or double-click to reset.
import { useState } from "react";
import { mirrored, useT } from "../lib/i18n";
import { zoom } from "../lib/theme";

export function useWidth(name: string, def: number, min: number, max: number): [number, (w: number | null, done?: boolean) => void] {
  const key = "dialog_beta_w_" + name, [w, set] = useState<number | null>(() => Number(localStorage.getItem(key)) || null);
  return [Math.round(Math.max(min, Math.min(max, w ?? def))), (n, done) => { const v = n === null ? null : Math.max(min, Math.min(max, n)); set(v); if (done) { if (v === null) localStorage.removeItem(key); else localStorage.setItem(key, String(Math.round(v))); } }];
}
export function Grip({ col, w, set, side = "left" }: { col: number | string; side?: "left" | "right" | "top"; w: number; set: (w: number | null, done?: boolean) => void }) {
  const t = useT(), top = side === "top", dir = (side === "right" ? -1 : 1) * (!top && mirrored() ? -1 : 1), body = document.body.classList;
  const down = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button) return; e.preventDefault(); const el = e.currentTarget, x = top ? e.clientY : e.clientX; let now = w; el.setPointerCapture(e.pointerId); body.add("sizing", ...(top ? ["sizing-y"] : []));
    const move = (m: PointerEvent) => { now = w + (((top ? m.clientY : m.clientX) - x) * dir) / zoom(); set(now); }, up = () => { body.remove("sizing", "sizing-y"); el.removeEventListener("pointermove", move); if (now !== w) set(now, true); };
    el.addEventListener("pointermove", move); el.addEventListener("lostpointercapture", up, { once: true });
  };
  return <div className="grip" data-side={side} style={{ gridColumn: col }} role="separator" aria-orientation={top ? "horizontal" : "vertical"} aria-label={t("resize")} aria-valuenow={w} tabIndex={0} onPointerDown={down} onDoubleClick={() => set(null, true)} onKeyDown={(e) => { const d = e.key === (top ? "ArrowUp" : "ArrowLeft") ? -20 * dir : e.key === (top ? "ArrowDown" : "ArrowRight") ? 20 * dir : 0; if (d) { e.preventDefault(); set(w + d, true); } }} />;
}
