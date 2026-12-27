// The terminal beside the sign-in form: a second way to fill in the same fields, and a toy. Take it by
// its bar and throw it: it slides, bounces off the edges and comes to rest. Closed, it waits as a small
// button in the corner. Wide windows only; the form alone is always enough.
import { useEffect, useRef, useState } from "react";
import { SquareTerminal } from "lucide-react";
import { useT } from "../lib/i18n";
import { motionOff, zoom } from "../lib/theme";

export type TermRow = { k: string; label: string; mask?: boolean };
export function Terminal({ cmd, rows, f, set, enter, log, bad }: { cmd: string; rows: TermRow[]; f: Record<string, string>; set: (k: string, v: string) => void; enter: () => void; log: string; bad: boolean }) {
  const t = useT(), [open, setOpen] = useState(() => localStorage.getItem("dialog_login_term") !== "0"), [max, setMax] = useState(false), box = useRef<HTMLDivElement>(null), at = useRef({ x: 0, y: 0, raf: 0 });
  const put = (tilt = 0) => { if (box.current) box.current.style.transform = `translate(${at.current.x}px, ${at.current.y}px) rotate(${tilt}deg)`; };
  // How far it may go: the window's edges, in the page's own pixels, seen from where it would lie untouched.
  const room = () => { const e = box.current!, z = zoom(), p = e.parentElement!.getBoundingClientRect(), x = p.left / z + e.offsetLeft, y = p.top / z + e.offsetTop, W = innerWidth / z, H = innerHeight / z; return { l: 8 - x, r: Math.max(8 - x, W - 8 - x - e.offsetWidth), t: 8 - y, b: Math.max(8 - y, H - 8 - y - e.offsetHeight) }; };
  const hold = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
  useEffect(() => {
    const fit = () => { if (!box.current) return; const r = room(), a = at.current; if (!a.x && !a.y) return; a.x = hold(a.x, r.l, r.r); a.y = hold(a.y, r.t, r.b); put(); };
    addEventListener("resize", fit); return () => { removeEventListener("resize", fit); cancelAnimationFrame(at.current.raf); };
  }, []);
  function grab(e: React.PointerEvent) {
    if (e.button || max || (e.target as Element).closest("button")) return;
    e.preventDefault(); const a = at.current, bar = e.currentTarget as HTMLElement, z = zoom(), x0 = a.x - e.clientX / z, y0 = a.y - e.clientY / z, r = room(); cancelAnimationFrame(a.raf);
    let path = [{ x: e.clientX / z, y: e.clientY / z, t: e.timeStamp }]; bar.setPointerCapture(e.pointerId); box.current!.dataset.held = "";
    const move = (m: PointerEvent) => { a.x = hold(x0 + m.clientX / z, r.l - 60, r.r + 60); a.y = hold(y0 + m.clientY / z, r.t, r.b + 60); path = [...path.filter((p) => m.timeStamp - p.t < 90), { x: m.clientX / z, y: m.clientY / z, t: m.timeStamp }]; put(); };
    const drop = (u: PointerEvent) => {
      bar.removeEventListener("pointermove", move); bar.removeEventListener("pointerup", drop); bar.removeEventListener("pointercancel", drop); if (box.current) delete box.current.dataset.held;
      const p = path.filter((q) => u.timeStamp - q.t < 90), o = p[0], n = p.at(-1), dt = o && n ? n.t - o.t : 0, cap = (v: number) => hold(v, -4200, 4200);
      fly(dt > 0 && !motionOff() ? cap(((n!.x - o.x) / dt) * 1000) : 0, dt > 0 && !motionOff() ? cap(((n!.y - o.y) / dt) * 1000) : 0);
    };
    bar.addEventListener("pointermove", move); bar.addEventListener("pointerup", drop); bar.addEventListener("pointercancel", drop);
  }
  function fly(vx: number, vy: number) {
    const a = at.current, r = room(); let last = performance.now();
    if (motionOff()) { a.x = hold(a.x, r.l, r.r); a.y = hold(a.y, r.t, r.b); return put(); }
    const step = (now: number) => {
      const dt = Math.min(0.032, (now - last) / 1000); last = now; const slow = Math.pow(0.12, dt); vx *= slow; vy *= slow; a.x += vx * dt; a.y += vy * dt;
      if (a.x < r.l) { a.x = r.l; vx = Math.abs(vx) * 0.62; } else if (a.x > r.r) { a.x = r.r; vx = -Math.abs(vx) * 0.62; }
      if (a.y < r.t) { a.y = r.t; vy = Math.abs(vy) * 0.62; } else if (a.y > r.b) { a.y = r.b; vy = -Math.abs(vy) * 0.62; }
      const go = Math.hypot(vx, vy) > 14; put(go ? hold(vx / 420, -7, 7) : 0); if (go && box.current) a.raf = requestAnimationFrame(step);
    };
    a.raf = requestAnimationFrame(step);
  }
  const show = (on: boolean) => { cancelAnimationFrame(at.current.raf); at.current = { x: 0, y: 0, raf: 0 }; setMax(false); setOpen(on); localStorage.setItem("dialog_login_term", on ? "1" : "0"); };
  if (!open) return <button type="button" className="term-open" onClick={() => show(true)}><SquareTerminal size={17} />{t("term")}</button>;
  const pad = Math.max(0, ...rows.map((r) => [...r.label].length));
  return (
    <section className="term" ref={box} data-max={max || undefined} aria-label={t("term")}>
      <header onPointerDown={grab} onDoubleClick={() => { if (!max) { cancelAnimationFrame(at.current.raf); box.current!.style.transform = ""; } else setTimeout(put); setMax(!max); }}>
        <b>exec <i>{cmd}</i></b>
        <span><button type="button" data-k="min" aria-label={t("minimize")} onClick={() => show(false)} /><button type="button" data-k="max" aria-label={t("maximize")} onClick={() => { cancelAnimationFrame(at.current.raf); if (!max) box.current!.style.transform = ""; else setTimeout(put); setMax(!max); }} /><button type="button" data-k="x" aria-label={t("close")} onClick={() => show(false)} /></span>
      </header>
      <div className="term-body" onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.querySelector("input")?.focus(); }}>
        <p>[guest@dialog ~]$ exec <i>{cmd}</i></p>
        {rows.map((r) => <label key={r.k}><span>~$ {r.label}:{" ".repeat(pad - [...r.label].length + 1)}</span><input type={r.mask ? "password" : "text"} value={f[r.k] || ""} autoComplete="off" autoCapitalize="none" spellCheck={false} data-1p-ignore data-lpignore="true" onChange={(e) => set(r.k, e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); enter(); } }} /></label>)}
        <p className="term-log" data-bad={bad || undefined}>{log && "> " + log}<u /></p>
        <img src="/src/landing/boot.webp" alt="" width={104} height={104} draggable={false} />
      </div>
    </section>
  );
}
