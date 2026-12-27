// Pull the chat list down on a phone to load everything again. If a newer Dialog is out by then, the page
// itself reloads and comes back as that version.
import { useEffect, useRef, useState, type RefObject } from "react";
import { Check } from "lucide-react";
import { useT } from "../lib/i18n";
import { zoom } from "../lib/theme";
import { boot, reload, socket } from "../lib/store";

const FAR = 74, wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const newer = async () => { const now = document.querySelector<HTMLScriptElement>('script[type="module"][src*="/assets/"]')?.getAttribute("src"), page = await (await fetch("/app", { cache: "no-store" })).text(); return !!now && page.includes('id="root"') && !page.includes(now); };
export function Pull({ list }: { list: RefObject<HTMLElement | null> }) {
  const t = useT(), me = useRef<HTMLDivElement>(null), [now, setNow] = useState<"" | "pull" | "ready" | "busy" | "done">(""), at = useRef(now); at.current = now;
  useEffect(() => {
    const el = list.current!, tag = me.current!; let y0 = 0, x0 = 0, d = 0, on = false, off = false;
    const put = (n: number, smooth: boolean) => { d = n; for (const e of [el, tag]) { e.style.transition = smooth ? "transform .28s cubic-bezier(.2, .8, .2, 1)" : "none"; e.style.transform = n ? `translateY(${n}px)` : ""; } tag.style.setProperty("--p", String(Math.min(1, n / FAR))); };
    const down = (e: TouchEvent) => { on = false; off = e.touches.length > 1 || el.scrollTop > 0 || at.current === "busy" || at.current === "done"; y0 = e.touches[0].clientY; x0 = e.touches[0].clientX; };
    const move = (e: TouchEvent) => {
      if (off) return; const dy = (e.touches[0].clientY - y0) / zoom(), dx = Math.abs(e.touches[0].clientX - x0);
      if (!on) { if (Math.abs(dy) < 8 && dx < 8) return; if (dy < 8 || dx > dy || !e.cancelable) { off = true; return; } on = true; }
      e.preventDefault(); const n = Math.max(0, 150 * (1 - Math.exp(-(dy - 8) / 170))); put(n, false); setNow(n >= FAR ? "ready" : "pull"); if (n >= FAR && at.current === "pull") navigator.vibrate?.(8);
    };
    const up = async () => {
      if (!on || off) return; on = false; off = true; if (d < FAR) { put(0, true); return setNow(""); }
      put(52, true); setNow("busy");
      const fresh = newer().catch(() => false), s = socket(); if (s && !s.connected) s.connect();
      await Promise.all([boot(), wait(650)]); if (await Promise.race([fresh, wait(2500).then(() => false)])) return location.reload();
      reload(); setNow("done"); await wait(850); put(0, true); setNow("");
    };
    el.addEventListener("touchstart", down, { passive: true }); el.addEventListener("touchmove", move, { passive: false }); el.addEventListener("touchend", up); el.addEventListener("touchcancel", up);
    return () => { el.removeEventListener("touchstart", down); el.removeEventListener("touchmove", move); el.removeEventListener("touchend", up); el.removeEventListener("touchcancel", up); el.style.transform = ""; };
  }, []);
  return <div className="pull" ref={me} data-on={now || undefined} role="status">{now === "done" ? <Check size={18} /> : <i className="pull-spin" />}<span>{now === "busy" ? t("reloading") : now === "done" ? t("reloaded") : now === "ready" ? t("pull_let_go") : now ? t("pull_more") : ""}</span></div>;
}
