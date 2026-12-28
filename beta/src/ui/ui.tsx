import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { Hash, Megaphone, X } from "lucide-react";
import { useStore } from "../lib/store";
import { useT } from "../lib/i18n";
import { PHONE, zoom } from "../lib/theme";
import type { Status } from "../lib/types";
import { create } from "zustand";
import { Glide, OPEN } from "./Glide";

export const cx = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join(" ");

export function Avatar({ login, group, server, hook, channel, name, size = 40, status }: { login?: string; group?: string; server?: string; hook?: number | null; channel?: boolean; name: string; size?: number; status?: Status }) {
  const v = useStore((s) => s.ava[server ? "s" + server : hook ? "h" + hook : group ? "g" + group : login || ""]), own = !!(server || hook || group), src = server ? `/api/server-avatar/${server}?own=1` : hook ? `/api/hook-avatar/${hook}?own=1` : group ? `/api/group-avatar/${group}?own=1` : login ? `/api/avatar/${login}` : "";
  const [none, setNone] = useState(false);
  useEffect(() => setNone(false), [v, src]);
  return (
    <span className="ava" style={{ "--s": size + "px" } as React.CSSProperties} aria-hidden="true">
      {/* A group, server or webhook bot without a photo answers with nothing: its initials are drawn */}
      {!src || (own && none) ? <span className="ava-txt" style={{ "--h": hue(name) } as React.CSSProperties}>{channel ? <Megaphone size={size * 0.44} /> : initials(name) || <Hash size={size * 0.44} />}</span>
        : <img src={v ? `${src}${own ? "&" : "?"}v=${v}` : src} alt="" width={size} height={size} loading="lazy" decoding="async" draggable={false} onError={() => setNone(true)} />}
      {status && <i className="st" data-st={status === "invisible" ? "offline" : status} />}
    </span>
  );
}
const initials = (n: string) => n.trim().split(/\s+/).slice(0, 2).map((w) => [...w][0] || "").join("").toUpperCase();
const hue = (n: string) => [...n].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);

export function IconBtn({ label, children, className, tip = true, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; tip?: boolean }) {
  return <button type="button" {...p} className={cx("ib", className)} aria-label={label} data-tip={tip ? label : undefined}>{children}</button>;
}
export const Empty = ({ icon, title, sub, children }: { icon?: ReactNode; title: string; sub?: ReactNode; children?: ReactNode }) => <div className="empty">{icon && <span className="empty-ic">{icon}</span>}<h2>{title}</h2>{sub && <p>{sub}</p>}{children}</div>;
export const Spinner = () => { const t = useT(); return <span className="spin" role="status" aria-label={t("loading")} />; };

// ---------- sheets ----------
const FOCUSABLE = 'button:not([disabled]),a[href],input:not([disabled]),textarea,select,[tabindex]:not([tabindex="-1"])';
export function Sheet({ open, onClose, title, children, wide, className }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean; className?: string }) {
  return createPortal(<AnimatePresence>{open && <SheetBody onClose={onClose} title={title} wide={wide} className={className}>{children}</SheetBody>}</AnimatePresence>, document.body);
}
// A window grows out of the place that was pressed; on a phone it comes up from the bottom edge.
let press = { x: 0, y: 0, at: 0 };
addEventListener("pointerdown", (e) => { press = { x: e.clientX, y: e.clientY, at: Date.now() }; }, { capture: true, passive: true });
function SheetBody({ onClose, title, children, wide, className }: { onClose: () => void; title: string; children: ReactNode; wide?: boolean; className?: string }) {
  const t = useT(), id = useId(), box = useRef<HTMLDivElement>(null), phone = matchMedia(PHONE).matches;
  const [from] = useState(() => { const near = Date.now() - press.at < 900, z = zoom(), k = (v: number, m: number) => Math.max(-m, Math.min(m, v * 0.32)); return { x: near ? k((press.x - innerWidth / 2) / z, 220) : 0, y: near ? k((press.y - innerHeight / 2) / z, 160) : 30 }; });
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null, el = box.current!;
    if (!el.contains(document.activeElement)) (el.querySelector<HTMLElement>("[data-autofocus]") || el.querySelector<HTMLElement>("input:not([type=file]),textarea") || el).focus({ preventScroll: true });
    return () => before?.focus?.({ preventScroll: true });
  }, []);
  // The button that had the focus may be gone (pressed, and replaced by its result): Escape still closes the top window.
  const shut = useRef(onClose); shut.current = onClose;
  useEffect(() => { const f = (e: KeyboardEvent) => { if (e.key === "Escape" && document.activeElement === document.body && [...document.querySelectorAll(".sheet, .menu-wrap")].at(-1) === box.current) shut.current(); }; addEventListener("keydown", f); return () => removeEventListener("keydown", f); }, []);
  const key = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { e.stopPropagation(); onClose(); }
    if (e.key !== "Tab") return;
    const f = [...box.current!.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.offsetParent), a = f[0], z = f.at(-1);
    if (e.shiftKey && (document.activeElement === a || document.activeElement === box.current)) { e.preventDefault(); z?.focus(); } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a?.focus(); }
  };
  return (
    <motion.div className="scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.26 }} onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <motion.div ref={box} className={cx("sheet", wide && "wide", className)} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1} onKeyDown={key}
        initial={phone ? { y: "100%" } : { ...from, scale: 0.72, opacity: 0 }} animate={{ x: 0, y: 0, scale: 1, opacity: 1 }} exit={phone ? { y: "100%", transition: { duration: 0.26, ease: [0.4, 0, 0.7, 0.2] } } : { x: from.x * 0.5, y: from.y * 0.5, scale: 0.86, opacity: 0, transition: { duration: 0.2, ease: [0.4, 0, 1, 1] } }} transition={phone ? { type: "spring", stiffness: 260, damping: 30, mass: 0.9 } : { ...OPEN, opacity: { duration: 0.18 } }}>
        <header className="sheet-head"><h2 id={id}>{title}</h2><IconBtn label={t("close")} tip={false} onClick={onClose}><X size={18} /></IconBtn></header>
        <div className="sheet-body">{children}</div>
      </motion.div>
    </motion.div>
  );
}

// A yes/no question from anywhere: if (await confirm("Leave?", "Leave")) …
type Ask = { text: string; yes: string; danger: boolean; done: (v: boolean) => void };
const useAsk = create<{ ask: Ask | null }>(() => ({ ask: null }));
export const confirm = (text: string, yes: string, danger = true) => new Promise<boolean>((ok) => useAsk.setState({ ask: { text, yes, danger, done: (v) => { useAsk.setState({ ask: null }); ok(v); } } }));
export function Confirm() {
  const a = useAsk((s) => s.ask), t = useT(), keep = useRef<Ask | null>(null); if (a) keep.current = a; const x = a || keep.current;
  return <Sheet open={!!a} onClose={() => a?.done(false)} title={x?.text || ""} className="ask"><div className="row end"><button type="button" className="btn ghost" onClick={() => a?.done(false)}>{t("cancel")}</button><button type="button" data-autofocus className={cx("btn", x?.danger ? "danger" : "primary")} onClick={() => a?.done(true)}>{x?.yes}</button></div></Sheet>;
}

// ---------- menus ----------
export type Item = { icon?: ReactNode; label: string; run?: () => void; note?: string; off?: boolean; danger?: boolean; checked?: boolean; radio?: boolean; sub?: Item[] } | { head: string } | "-";
type MenuAt = { doc: Document; x: number; y: number; at?: HTMLElement; items: Item[]; top?: ReactNode; from?: HTMLElement | null };
const useMenu = create<{ m: MenuAt | null }>(() => ({ m: null }));
export function openMenu(e: { clientX: number; clientY: number; currentTarget?: EventTarget | null } | HTMLElement, items: Item[], top?: ReactNode) {
  // Not instanceof: an element of the call's own window has that window's HTMLElement.
  const el = "getBoundingClientRect" in e ? e : null, doc = (el || ((e as { currentTarget?: EventTarget | null }).currentTarget as Node | null))?.ownerDocument || document;
  if (el) { const r = el.getBoundingClientRect(); useMenu.setState({ m: { doc, x: r.right, y: r.bottom, at: el, items, top, from: el } }); }
  else { const p = e as { clientX: number; clientY: number }; useMenu.setState({ m: { doc, x: p.clientX, y: p.clientY, items, top, from: doc.activeElement as HTMLElement } }); }
}
export const closeMenu = () => useMenu.setState({ m: null });
export function MenuHost() { const m = useMenu((s) => s.m); const far = m && m.doc !== document;
  // In the call's own window: no framer, its frames stop with the main window.
  return <>{createPortal(<AnimatePresence>{m && !far && <MenuBox key={`${m.x}.${m.y}`} m={m} />}</AnimatePresence>, document.body)}{far && createPortal(<MenuBox key={`${m.x}.${m.y}`} m={m} still />, m.doc.body)}</>; }
const Close = createContext(closeMenu);
function MenuBox({ m, still }: { m: MenuAt; still?: boolean }) {
  const box = useRef<HTMLDivElement>(null), [pos, setPos] = useState<{ left: number; top: number; o: string } | null>(null), [sub, setSub] = useState<Item[] | null>(null), items = sub || m.items;
  useLayoutEffect(() => {
    // Screen pixels → page pixels: "interface size" is CSS zoom on <html>.
    const win = m.doc.defaultView || window; let raf = 0, last = "";
    const put = () => {
      const el = box.current; if (!el) return;
      const z = zoom(), w = el.offsetWidth, h = el.offsetHeight, W = win.innerWidth / z, H = win.innerHeight / z, fit = (v: number, size: number, a: number, b: number) => Math.max(a + 8, Math.min(v, b - 8 - size));
      let left, top, o;
      if (m.at) {
        if (!m.at.isConnected) return closeMenu();
        // Hangs from its button, inside the button's own pane, and opens upwards when there's no room below.
        const r = m.at.getBoundingClientRect(), p = m.at.closest(".call-panel, .side, .info, .sheet, .main")?.getBoundingClientRect(), roomy = !!p && p.width / z >= w + 16, a = roomy ? p!.left / z : 0, b = roomy ? p!.right / z : W;
        const l = r.left / z, rt = r.right / z, right = rt - l < w && (l + rt) / 2 > (a + b) / 2, up = r.bottom / z + 6 + h > H - 8 && r.top > win.innerHeight - r.bottom;
        left = fit(fit(right ? rt - w : l, w, a, b), w, 0, W); top = fit(up ? r.top / z - 6 - h : r.bottom / z + 6, h, 0, H); o = `${right ? "right" : "left"} ${up ? "bottom" : "top"}`;
      } else {
        const x = m.x / z, y = m.y / z; left = x + w > W - 8 ? Math.max(8, x - w) : x; top = y + h > H - 8 ? Math.max(8, Math.min(y, H - 8) - h) : y; o = `${x > left + w / 2 ? "right" : "left"} ${top < y ? "bottom" : "top"}`;
      }
      const k = [left, top].map(Math.round) + o; if (k !== last) { last = k; setPos({ left, top, o }); }
      if (m.at) raf = win.requestAnimationFrame(put);   // the pane may be resized or moved while the menu is open
    };
    put(); return () => win.cancelAnimationFrame(raf);
  }, [m, sub]);
  useEffect(() => {
    box.current?.querySelector<HTMLElement>("[role^=menuitem]:not(:disabled)")?.focus({ preventScroll: true });
  }, [pos === null, sub]);
  useEffect(() => { const f = m.from, d = m.doc, w = d.defaultView || window; const off = () => closeMenu(); if (!m.at) w.addEventListener("resize", off); addEventListener("popstate", off); return () => { w.removeEventListener("resize", off); removeEventListener("popstate", off); if (d.activeElement === d.body || box.current?.contains(d.activeElement)) f?.focus?.({ preventScroll: true }); }; }, [m]);
  const key = (e: React.KeyboardEvent) => {
    const all = [...box.current!.querySelectorAll<HTMLElement>("[role^=menuitem]:not(:disabled)")], i = all.indexOf(m.doc.activeElement as HTMLElement);
    if (e.key === "Escape") { e.stopPropagation(); sub ? setSub(null) : closeMenu(); } else if (e.key === "ArrowDown") { e.preventDefault(); all[(i + 1) % all.length]?.focus(); } else if (e.key === "ArrowUp") { e.preventDefault(); all[(i - 1 + all.length) % all.length]?.focus(); } else if (e.key === "Tab") { e.preventDefault(); closeMenu(); }
  };
  return (
    <div className="menu-veil" onPointerDown={(e) => { if (e.target === e.currentTarget) closeMenu(); }} onContextMenu={(e) => { e.preventDefault(); closeMenu(); }}>
      <motion.div ref={box} className="menu-wrap" style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, transformOrigin: pos?.o, visibility: pos ? "visible" : "hidden" }} onKeyDown={key}
        initial={still ? false : { opacity: 0, scale: 0.4 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.7, transition: { duration: 0.16, ease: [0.4, 0, 1, 1] } }} transition={{ type: "spring", stiffness: 380, damping: 30, mass: 0.8, opacity: { duration: 0.14 } }}>
        {m.top && !sub && <Close.Provider value={closeMenu}>{m.top}</Close.Provider>}
        <div className="menu" role="menu" key={sub ? "sub" : "top"} data-sub={sub ? "" : undefined}>{!still && <Glide of="button:not(:disabled)" hover />}
          {items.map((it, i) => it === "-" ? <hr key={i} /> : "head" in it ? <p key={i} className="menu-head">{it.head}</p> : (
            <button key={i} type="button" disabled={it.off} role={it.checked === undefined ? "menuitem" : it.radio ? "menuitemradio" : "menuitemcheckbox"} aria-checked={it.checked} className={cx(it.danger && "danger")} onClick={() => { if (it.sub) return setSub(it.sub); closeMenu(); it.run?.(); }}>
              <span className="menu-ic">{it.icon}</span><span>{it.label}{it.note && <small>{it.note}</small>}</span>{it.checked && <i className="menu-dot" />}
            </button>
          ))}
        </div>
      </motion.div>
    </div>
  );
}
export const useCloseMenu = () => useContext(Close);

// Long press on touch = right click with a mouse.
export function useHold(open: (e: { clientX: number; clientY: number }) => void) {
  const timer = useRef(0), at = useRef({ x: 0, y: 0 }), fired = useRef(false);
  const off = () => clearTimeout(timer.current);
  return {
    onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); if (!fired.current) open(e); },
    onPointerDown: (e: React.PointerEvent) => { fired.current = false; if (e.pointerType !== "touch") return; const p = { clientX: e.clientX, clientY: e.clientY }; at.current = { x: e.clientX, y: e.clientY }; off(); timer.current = window.setTimeout(() => { fired.current = true; navigator.vibrate?.(12); open(p); }, 420); },
    onPointerMove: (e: React.PointerEvent) => { if (Math.hypot(e.clientX - at.current.x, e.clientY - at.current.y) > 10) off(); }, onPointerUp: off, onPointerCancel: off, onPointerLeave: off,
    onClickCapture: (e: React.MouseEvent) => { if (fired.current) { e.preventDefault(); e.stopPropagation(); fired.current = false; } },
  };
}
export function useMedia(q: string) { const [m, setM] = useState(() => matchMedia(q).matches); useEffect(() => { const l = matchMedia(q), f = () => setM(l.matches); f(); l.addEventListener("change", f); return () => l.removeEventListener("change", f); }, [q]); return m; }
export const usePhone = () => useMedia(PHONE);
export function useTick(ms: number, run = true) { const [, set] = useState(0); useEffect(() => { if (!run) return; const i = setInterval(() => set((n) => n + 1), ms); return () => clearInterval(i); }, [ms, run]); }

// Window size in page pixels ("interface size" is CSS zoom).
export function useWin() { const get = () => ({ w: innerWidth / zoom(), h: innerHeight / zoom() }), [s, set] = useState(get); useEffect(() => { const f = () => set(get()); f(); addEventListener("resize", f); return () => removeEventListener("resize", f); }, []); return s; }
