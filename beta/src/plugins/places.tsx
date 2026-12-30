// Where the things plugins show stand: fixed places in the app (Slot), small boxes that can be dragged anywhere, windows, spots
// a plugin chose on the page by itself, its own page, and the layer over a game (computer app).
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";
import { FlaskConical, GripHorizontal, Square, X } from "lucide-react";
import { useT } from "../lib/i18n";
import { confirm, IconBtn, Sheet, Spinner } from "../ui/ui";
import { t as t0 } from "../lib/i18n";
import { zoom } from "../lib/theme";
import { Draw } from "./nodes";
import { pressFn, usePlug, type Fn, type Node, type Part } from "./hooks";
import { hostUrl, itemOf, look, panelOpen, panelSaid, stopTry, triedAt } from "./engine";
import { useInstalled } from "./store";
import { go, useRoute } from "../lib/router";

export function PartView({ p }: { p: Part }) {
  const x = itemOf(p.plug); if (!x) return null;
  return <div className="plg" data-plugin={x.id}><Draw node={p.node} act={(f: Fn, ...a) => pressFn.run(p.plug, f, ...a)} hosts={x.perms.includes("net") ? x.hosts : []} link={async (url) => { if (/^https?:\/\//.test(url) && (await confirm(t0("pl_opens", { name: x.name, url: url.slice(0, 200) }), t0("open"), false))) window.open(url, "_blank", "noopener"); }} /></div>;
}
export default function SlotIn({ at }: { at: string }) { const parts = usePlug((s) => s.parts); return <>{parts.filter((p) => p.place === at).map((p) => <PartView key={p.key} p={p} />)}</>; }

export const NotesIn = ({ l }: { l: { plug: string; node: Node }[] }) => <div className="plg-notes">{l.map((n, i) => <PartView key={n.plug + i} p={{ key: n.plug + i, plug: n.plug, name: "", place: "note", node: n.node, opts: {} }} />)}</div>;

// Everything that floats above the app.
export function Layer() {
  const parts = usePlug((s) => s.parts), safe = usePlug((s) => s.safe > 0);
  return <>{!safe && parts.filter((p) => p.place === "float").map((p, i) => <Float key={p.key} p={p} i={i} />)}{parts.filter((p) => p.place === "window").map((p) => <Win key={p.key} p={p} />)}{!safe && <Spots />}<Panel /><Trying /><Over parts={parts.filter((p) => p.place === "overlay")} /></>;
}
const POS = "dialog_plugins_at", saved = (): Record<string, [number, number]> => { try { return JSON.parse(localStorage.getItem(POS) || "{}"); } catch { return {}; } };
function Float({ p, i }: { p: Part; i: number }) {
  const k = p.plug + ":" + (typeof p.opts.id === "string" ? p.opts.id.slice(0, 40) : p.name), box = useRef<HTMLDivElement>(null), [at, setAt] = useState<[number, number] | null>(() => saved()[k] || null);   // from the right and bottom edge, in page pixels
  const fit = ([x, y]: [number, number]): [number, number] => { const el = box.current, z = zoom(); return [Math.max(4, Math.min(x, innerWidth / z - (el?.offsetWidth || 120) - 4)), Math.max(4, Math.min(y, innerHeight / z - (el?.offsetHeight || 60) - 4))]; };
  useEffect(() => { const f = () => setAt((a) => a && fit(a)); f(); addEventListener("resize", f); return () => removeEventListener("resize", f); }, []);
  const [x, y] = at || [18, 90 + i * 90];
  const drag = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button) return; const el = e.currentTarget, x0 = e.clientX, y0 = e.clientY, z = zoom(); el.setPointerCapture(e.pointerId); let now = [x, y] as [number, number];
    const move = (m: PointerEvent) => setAt((now = fit([x - (m.clientX - x0) / z, y - (m.clientY - y0) / z]))), up = () => { el.removeEventListener("pointermove", move); localStorage.setItem(POS, JSON.stringify({ ...saved(), [k]: now })); };
    el.addEventListener("pointermove", move); el.addEventListener("lostpointercapture", up, { once: true });
  };
  return <div ref={box} className="plg-float" style={{ "--x": x + "px", "--y": y + "px" } as CSSProperties} role="group" aria-label={p.name}><span className="plg-grip" onPointerDown={drag} title={p.name}><GripHorizontal size={15} /></span><PartView p={p} /></div>;
}
function Win({ p }: { p: Part }) {
  const [open, setOpen] = useState(true), shut = p.opts.close as Fn | undefined;
  const close = () => { setOpen(false); setTimeout(() => { usePlug.setState((s) => ({ parts: s.parts.filter((y) => y.key !== p.key) })); pressShut(p, shut); }, 260); };
  return <Sheet open={open} onClose={close} title={typeof p.opts.title === "string" ? p.opts.title.slice(0, 100) : p.name} wide={!!p.opts.wide} className="plg-win"><PartView p={p} /></Sheet>;
}
const pressShut = (p: Part, f?: Fn) => { if (f && typeof f.$f === "number") pressFn.run(p.plug, f); };

// Something being tried goes on everywhere in the app until it's stopped here (or the app is closed).
function Trying() {
  const t = useT(), x = useInstalled((s) => s.list.find((y) => y.test && s.state[y.key])), r = useRoute(); if (!x || location.pathname === triedAt || r.view === "auth") return null;
  return <div className="plg-trying plg-safe" role="status"><FlaskConical size={16} /><b>{t("pl_trying", { name: x.name })}</b><button type="button" className="btn small" onClick={() => go(triedAt)}>{t("back")}</button><button type="button" className="btn small" onClick={stopTry}><Square size={13} />{t("pl_stop")}</button></div>;
}

// ---------- spots on the page chosen by a plugin ----------
const useSpots = create<{ l: { key: string; part: string; el: HTMLElement }[] }>(() => ({ l: [] }));
let want = 0, eye: MutationObserver | null = null;
export const paintPages = () => { if (!want) want = window.setTimeout(paint, 60); };
function paint() {
  want = 0; const parts = usePlug.getState().parts.filter((p) => p.place === "page"), had = useSpots.getState().l, next: { key: string; part: string; el: HTMLElement }[] = [];
  for (const p of parts) {
    let hits: Element[] = []; try { hits = [...document.querySelectorAll(String(p.opts.sel))].filter((e) => !e.closest(".plg, .plg-spot, .plg-safe")).slice(0, p.opts.all ? 60 : 1); } catch { /* not a selector */ }
    for (const h of hits) {
      const where = p.opts.at, old = had.find((s) => s.part === p.key && s.el.isConnected && (s.el as any).plgAt === h), el = old?.el || document.createElement("div");
      if (!old) { el.className = "plg-spot"; (el as any).plgAt = h; if (where === "before") h.before(el); else if (where === "after") h.after(el); else if (where === "start") h.prepend(el); else h.append(el); } next.push({ key: old?.key || p.key + ":" + Math.random(), part: p.key, el });
    }
  }
  for (const s of had) if (!next.some((n) => n.el === s.el)) s.el.remove();
  if (had.length !== next.length || had.some((s, i) => s.el !== next[i].el)) useSpots.setState({ l: next });
}
function Spots() {
  const l = useSpots((s) => s.l), parts = usePlug((s) => s.parts), any = parts.some((p) => p.place === "page");
  useEffect(() => { if (!any) return paintPages(); eye = new MutationObserver((m) => { if (m.some((x) => !(x.target as Element).closest?.(".plg, .plg-spot"))) paintPages(); }); eye.observe(document.body, { childList: true, subtree: true }); paintPages(); return () => { eye?.disconnect(); eye = null; }; }, [any]);
  useEffect(() => () => { useSpots.getState().l.forEach((s) => s.el.remove()); useSpots.setState({ l: [] }); }, []);
  return <>{l.map((s) => { const p = parts.find((x) => x.key === s.part); return p ? createPortal(<PartView p={p} />, s.el, s.key) : null; })}</>;
}
let hidden: HTMLStyleElement | null = null, sels: string[] = [];
export function setHides(l: string[]) { sels = l; const off = usePlug.getState().safe > 0; if (!l.length || off) { hidden?.remove(); hidden = null; return; } if (!hidden) { hidden = document.createElement("style"); document.head.append(hidden); } hidden.textContent = l.map((s) => `${s} { display: none !important; }`).join("\n"); }
usePlug.subscribe((s, o) => { if (!!s.safe !== !!o.safe) setHides(sels); });

// ---------- a plugin's own page ----------
export const usePanel = create<{ p: { key: string; title: string; w: number; h: number } | null }>(() => ({ p: null }));
function Panel() { const p = usePanel((s) => s.p), last = useRef(p); if (p) last.current = p; const x = last.current; return <Sheet open={!!p} onClose={() => usePanel.setState({ p: null })} title={x?.title || ""} className="plg-panel">{x && <Page key={x.key} k={x.key} w={x.w} h={x.h} />}</Sheet>; }
function Page({ k, w, h }: { k: string; w: number; h: number }) {
  const ref = useRef<HTMLIFrameElement>(null), [busy, setBusy] = useState(true), x = itemOf(k);
  useEffect(() => {
    if (!x) return; let port: MessagePort | null = null;
    const f = (e: MessageEvent) => { if (e.source !== ref.current?.contentWindow || !e.data?.plgHost || port) return; const ch = new MessageChannel(); port = ch.port1; port.onmessage = (m) => { if (m.data.t === "ready") { setBusy(false); panelOpen(k, port); } else if (m.data.t === "plg") panelSaid(k, m.data.x); else if (m.data.t === "close") usePanel.setState({ p: null }); }; ref.current!.contentWindow!.postMessage({ t: "panel", html: x.files.panel, look: look() }, "*", [ch.port2]); };
    addEventListener("message", f); ref.current!.src = hostUrl(x); return () => { removeEventListener("message", f); port?.close(); panelOpen(k, null); };
  }, []);
  return <div className="plg-page" style={{ width: w ? Math.max(280, Math.min(1600, w)) : undefined, height: h ? Math.max(200, Math.min(1200, h)) : undefined }}>{busy && <span className="mapp-wait"><Spinner /></span>}<iframe ref={ref} title={x?.name || "plugin"} sandbox="allow-scripts" allow="fullscreen; autoplay" referrerPolicy="no-referrer" /></div>;
}

// ---------- over a game: a see-through window that takes no clicks (desktop/src/main.js) ----------
let win: Window | null = null;
function Over({ parts }: { parts: Part[] }) {
  const t = useT(), any = parts.length > 0, [doc, setDoc] = useState<Document | null>(null), real = !!(window.dialogDesktop as any)?.plugins?.overlay;
  useLayoutEffect(() => {
    if (!any || !real) { win?.close(); win = null; setDoc(null); return; } if (win && !win.closed) return;
    win = window.open("about:blank", "dialog-overlay", "popup=yes"); if (!win) return; const d = win.document; for (const n of ["style", "lang", "dir", "data-theme"]) for (const [a, b] of [[document.documentElement, d.documentElement], [document.body, d.body]] as const) { const v = a.getAttribute(n); if (v !== null) b.setAttribute(n, v); }
    for (const x of document.querySelectorAll<HTMLElement>("head link[rel=stylesheet], head style:not([data-plugin])")) { const c = d.importNode(x, true); if (x instanceof HTMLLinkElement) (c as HTMLLinkElement).href = x.href; d.head.append(c); } d.body.className = "plg-over"; d.title = "Dialog"; setDoc(d);
  }, [any, real]);
  useEffect(() => { const f = () => win?.close(); addEventListener("pagehide", f); return () => { removeEventListener("pagehide", f); f(); win = null; }; }, []);
  const boxes = parts.map((p) => { const at = ["tl", "t", "tr", "l", "r", "bl", "b", "br"].includes(p.opts.at as string) ? (p.opts.at as string) : "tl"; return <div key={p.key} className="plg-over-box" data-at={at} data-bare={p.opts.bare ? "" : undefined} style={{ opacity: typeof p.opts.opacity === "number" ? Math.max(0.2, Math.min(1, p.opts.opacity)) : undefined, "--mx": (Number(p.opts.x) || 16) + "px", "--my": (Number(p.opts.y) || 16) + "px" } as CSSProperties}><PartView p={p} /></div>; });
  // Without the computer app (writing one in a browser) it is shown over the page instead.
  return any ? doc ? createPortal(<>{boxes}</>, doc.body) : !real ? <div className="plg-over-try">{boxes}<IconBtn label={t("close")} onClick={() => usePlug.setState((s) => ({ parts: s.parts.filter((p) => p.place !== "overlay") }))}><X size={16} /></IconBtn></div> : null : null;
}
