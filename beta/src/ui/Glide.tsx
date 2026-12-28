// The highlight behind the chosen row. One element for the whole list: it flows from the old row to the new one, the side it
// moves towards goes first and the other follows, and its size and corners become those of the new row on the way.
import { useLayoutEffect, useRef } from "react";
import { animate, motionValue } from "framer-motion";
import { motionOff } from "../lib/theme";

// Everything that opens or moves uses these, so the app feels like one thing.
export const TAB = { type: "spring", stiffness: 470, damping: 35, mass: 0.85 } as const, OPEN = { type: "spring", stiffness: 470, damping: 37.5, mass: 0.9 } as const, SOFT = [0.32, 0.72, 0, 1] as [number, number, number, number];
const LEAD = { type: "spring", stiffness: 656, damping: 45 } as const, TRAIL = { type: "spring", stiffness: 328, damping: 34 } as const;

// `of`: which row inside the parent is the chosen one. `hover`: instead it follows the pointer and the keyboard.
export function Glide({ of, hover }: { of: string; hover?: boolean }) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const me = ref.current!, box = me.parentElement!, win = box.ownerDocument.defaultView || window, v = [0, 0, 0, 0].map((x) => motionValue(x));   // left, top, right, bottom
    let goal: number[] | null = null, run: { stop: () => void }[] = [], raf = 0, over: Element | null = null;
    const draw = () => { const [l, t, r, b] = v.map((x) => x.get()); me.style.transform = `translate(${l}px, ${t}px)`; me.style.width = Math.max(0, r - l) + "px"; me.style.height = Math.max(0, b - t) + "px"; };
    const off = v.map((x) => x.on("change", draw)), moving = () => v.some((x) => x.isAnimating());
    // Measured against the list itself: a menu is still growing when its first row lights up, and the page may be zoomed.
    const put = (flow: boolean) => {
      const to = hover ? over : box.querySelector(of), a = to?.isConnected ? to.getBoundingClientRect() : null;
      if (!a?.height) { goal = null; delete me.dataset.show; return; }
      const p = box.getBoundingClientRect(), z = p.width / box.offsetWidth || 1, l = (a.left - p.left) / z - box.clientLeft + box.scrollLeft, t = (a.top - p.top) / z - box.clientTop + box.scrollTop, next = [l, t, l + a.width / z, t + a.height / z];
      if (goal && next.every((x, i) => Math.abs(x - goal![i]) < 0.5)) return;
      const first = !goal; goal = next; run.forEach((x) => x.stop()); me.style.borderRadius = getComputedStyle(to!).borderRadius; me.dataset.show = "";
      if (first || !(flow || moving()) || motionOff()) { v.forEach((x, i) => x.jump(next[i])); return draw(); }
      const right = l > v[0].get(), down = t > v[1].get();
      run = v.map((x, i) => animate(x, next[i], (i % 2 ? down : right) === i > 1 ? LEAD : TRAIL));
    };
    const soon = () => { win.cancelAnimationFrame(raf); raf = win.requestAnimationFrame(() => put(true)); };
    put(false);
    const seen = new MutationObserver((l) => { if (l.some((m) => m.target !== me)) soon(); }), size = new ResizeObserver(() => put(false)); size.observe(box);
    const at = (e: Event) => { const x = (e.target as Element).closest?.(of); if (x) { over = x; put(true); } }, out = () => { over = null; put(true); };
    if (hover) { box.addEventListener("pointerover", at); box.addEventListener("focusin", at); box.addEventListener("pointerleave", out); }
    else seen.observe(box, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-on", "aria-current", "aria-selected", "aria-checked", "data-hit"] });
    return () => { win.cancelAnimationFrame(raf); seen.disconnect(); size.disconnect(); off.forEach((f) => f()); run.forEach((x) => x.stop()); box.removeEventListener("pointerover", at); box.removeEventListener("focusin", at); box.removeEventListener("pointerleave", out); };
  }, [of, hover]);
  return <i ref={ref} className="glide" aria-hidden="true" style={{ left: 0, top: 0 }} />;
}
