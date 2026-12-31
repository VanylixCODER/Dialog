// Edits a photo, a film (cut its start and end, words and stickers on top) or makes a sticker. draw.ts knows what the result
// looks like, film.ts writes films; this is the window around them.
import { OneSwitch } from "../views/Once";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowUpRight, Check, Clock3, Crop, Droplets, TrianglesCenterlineDashedVertical, Highlighter, Pause, Pencil, Play, Plus, Redo2, RotateCcw, RotateCw, Scissors, SendHorizontal, SlidersHorizontal, Smile, Trash2, Type, Undo2, Volume2, VolumeX, X } from "lucide-react";
import { fail, toast } from "../lib/store";
import { api } from "../lib/api";
import { useT, type Key } from "../lib/i18n";
import { clock, dur } from "../lib/format";
import { confirm, cx, IconBtn, Spinner } from "../ui/ui";
import { EmojiGrid } from "../views/Emoji";
import { at, boxOf, cropPx, draw, emojiPic, face, FACES, flip, forget, fresh, hit, loadPic, local, PLAIN, toView, touched, turn, turned, upright, view, WHOLE, type Edit, type Face, type Layer, type Look, type Pen, type Pic, type Pt, type Rect, type Shape, type Src, type Stroke, type Text } from "./draw";
import type { Film } from "./film";
import { closeStudio, openStudio, type Job } from "./open";
import { trap } from "./trap";

type Tool = "" | "crop" | "draw" | "look" | "pics" | "cut";
const COLORS = ["#ffffff", "#111111", "#ff3b30", "#ff9500", "#ffd60a", "#34c759", "#30c8f0", "#0a84ff", "#af52de", "#ff4f9a"];
const RATIOS: [string, number][] = [["1:1", 1], ["4:3", 4 / 3], ["3:4", 3 / 4], ["16:9", 16 / 9], ["9:16", 9 / 16]];
const LOOKS: [Key, Look][] = [["ed_orig", PLAIN], ["ed_l_vivid", { light: 0.05, contrast: 0.2, color: 0.4, warm: 0.05 }], ["ed_l_warm", { light: 0.08, contrast: 0.05, color: 0.1, warm: 0.7 }], ["ed_l_cool", { light: 0.05, contrast: 0.08, color: 0, warm: -0.7 }], ["ed_l_fade", { light: 0.25, contrast: -0.4, color: -0.25, warm: 0.1 }], ["ed_l_retro", { light: 0.05, contrast: -0.12, color: -0.45, warm: 1 }], ["ed_l_mono", { light: 0.03, contrast: 0.08, color: -1, warm: 0 }], ["ed_l_noir", { light: -0.1, contrast: 0.7, color: -1, warm: 0 }]];
const PENS: [Pen, Key, typeof Pencil][] = [["pen", "ed_pen", Pencil], ["mark", "ed_mark", Highlighter], ["arrow", "ed_arrow", ArrowUpRight], ["blur", "ed_blur", Droplets]];
const SHAPES: [Shape, Key][] = [["none", "stk_whole"], ["free", "stk_free"], ["round", "stk_round"], ["circle", "stk_circle"], ["heart", "stk_heart"], ["star", "stk_star"]];
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v)), same = (a: Look, b: Look) => (["light", "contrast", "color", "warm"] as const).every((k) => Math.abs(a[k] - b[k]) < 0.001);
let ids = 0;
const films = () => import("./film");   // half a megabyte, only for videos
const old = (x: unknown) => (x as { why?: string })?.why === "browser";

// A photo as a canvas, upright, at most 4096 pixels long and 16 million altogether: what phones can hold.
async function openPhoto(f: File) {
  const b = await createImageBitmap(f, { imageOrientation: "from-image" }), k = Math.min(1, 4096 / Math.max(b.width, b.height), Math.sqrt(16e6 / (b.width * b.height))), c = document.createElement("canvas"); c.width = Math.max(1, Math.round(b.width * k)); c.height = Math.max(1, Math.round(b.height * k));
  const g = c.getContext("2d")!; g.imageSmoothingQuality = "high"; g.drawImage(b, 0, 0, c.width, c.height); b.close(); return c;
}
const blob = (c: HTMLCanvasElement, type: string, q: number) => new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("canvas"))), type, q));

export function Editor({ job }: { job: Job }) {
  const t = useT(), src = job.file!, sticker = job.kind === "sticker", isFilm = job.kind === "video";
  const [photo, setPhoto] = useState<HTMLCanvasElement | null>(null), [film, setFilm] = useState<Film | null>(null), [cut, setCut] = useState({ a: 0, b: 0 }), [mute, setMute] = useState(false), [playing, setPlaying] = useState(false), [time, setTime] = useState(0);
  const [hist, setHist] = useState<{ l: Edit[]; i: number }>(() => ({ l: [fresh()], i: 0 })), [live, setLive] = useState<Edit | null>(null), e = live || hist.l[hist.i], [tool, setTool] = useState<Tool>(sticker ? "cut" : ""), [sel, setSel] = useState(0), [typing, setTyping] = useState<Text | null>(null);
  const [pen, setPen] = useState<Pen>("pen"), [color, setColor] = useState(COLORS[2]), [wide, setWide] = useState(28), [ratio, setRatio] = useState(0), [caption, setCaption] = useState(""), [name, setName] = useState(""), [pack, setPack] = useState(""), [once, setOnce] = useState(false), [busy, setBusy] = useState(-1), [box, setBox] = useState({ w: 0, h: 0 }), [, again] = useState(0);
  const root = useRef<HTMLDivElement>(null), room = useRef<HTMLDivElement>(null), page = useRef<HTMLCanvasElement>(null), video = useRef<HTMLVideoElement>(null), stop = useRef<AbortController | null>(null), now = useRef(e), url = useMemo(() => (isFilm ? URL.createObjectURL(src) : ""), []); now.current = e;
  const W = photo?.width || film?.w || 0, H = photo?.height || film?.h || 0, ready = W > 0;

  const leave = useCallback(() => (job.cam ? openStudio({ ...job, file: null, cam: false }) : closeStudio()), [job]);
  useEffect(() => {
    let gone = false, f: Film | null = null; root.current?.focus();
    const bad = (x: unknown) => { if (gone) return; toast({ kind: "error", title: t(old(x) ? "ed_browser" : "ed_bad") }); closeStudio(); };
    if (isFilm) films().then((m) => m.openFilm(src)).then((x) => { if (gone) return x.input.dispose(); f = x; setFilm(x); setCut({ a: 0, b: x.dur }); }, bad); else openPhoto(src).then((c) => { if (!gone) setPhoto(c); }, bad);
    const letters = () => { forget(); again((n) => n + 1); }; document.fonts.addEventListener("loadingdone", letters);
    return () => { gone = true; stop.current?.abort(); f?.input.dispose(); document.fonts.removeEventListener("loadingdone", letters); if (url) URL.revokeObjectURL(url); };
  }, []);
  useLayoutEffect(() => { const el = room.current!, f = () => setBox({ w: el.clientWidth, h: el.clientHeight }); f(); const o = new ResizeObserver(f); o.observe(el); return () => o.disconnect(); }, []);

  // ---------- history ----------
  const commit = useCallback((x: Edit) => { setLive(null); setHist((h) => ({ l: [...h.l.slice(0, h.i + 1), x].slice(-60), i: Math.min(h.i + 1, 59) })); }, []);
  const step = (d: number) => { setLive(null); setHist((h) => ({ ...h, i: clamp(h.i + d, 0, h.l.length - 1) })); setSel(0); };
  const layers = (f: (l: Layer[]) => Layer[]) => commit({ ...now.current, layers: f(now.current.layers) });
  const chosen = e.layers.find((l): l is Text | Pic => l.id === sel && l.kind !== "draw") || null;

  // ---------- what is shown ----------
  const whole = tool === "crop", all = turned(e, W, H), r: Rect = whole ? { x: 0, y: 0, ...all } : ready ? cropPx(e, W, H) : { x: 0, y: 0, w: 1, h: 1 }, edge = whole ? 32 : 0, s = ready && box.w > 40 && box.h > 40 ? Math.min((box.w - edge) / r.w, (box.h - edge) / r.h) : 0, cw = r.w * s, ch = r.h * s;
  const paint = useCallback(() => {
    const c = page.current; if (!c || !s) return; const from: Src | null = photo || video.current; if (!from || (video.current && video.current.readyState < 2)) return;
    const z = c.getBoundingClientRect().width / (cw || 1) || 1, d = Math.min(3, (devicePixelRatio || 1) * z), q = Math.min(1, Math.sqrt(3.2e6 / (cw * ch * d * d))) * d, w = Math.max(1, Math.round(cw * q)), h = Math.max(1, Math.round(ch * q)); if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    draw(c.getContext("2d")!, from, W, H, e, r, w / r.w, { hide: typing?.id, cut: sticker && !whole && !(tool === "cut" && e.shape === "free" && e.free.length < 3) });
  }, [photo, film, e, s, cw, ch, W, H, typing, whole, tool]);
  const painter = useRef(paint); painter.current = paint; useLayoutEffect(() => { paint(); });
  // Fonts that aren't loaded yet are asked for; when they come, everything is drawn again.
  const words = e.layers.filter((l): l is Text => l.kind === "text").map((l) => l.font + l.text).join(); useEffect(() => { for (const l of e.layers) if (l.kind === "text") void document.fonts.load(face(l.font, 40), l.text || "a").catch(() => {}); }, [words]);

  // ---------- playing ----------
  const seek = (v: number) => { const x = video.current; if (!x) return; x.currentTime = clamp(v, cut.a, Math.max(cut.a, cut.b - 0.03)); setTime(x.currentTime); };
  useEffect(() => {
    const v = video.current; if (!v || !film) return; let id = 0;
    const f = () => { id = requestAnimationFrame(f); if (v.currentTime >= cut.b - 0.02 || v.ended) { v.pause(); v.currentTime = cut.a; } setTime(v.currentTime); painter.current(); };
    const on = () => { setPlaying(true); cancelAnimationFrame(id); f(); }, off = () => { setPlaying(false); cancelAnimationFrame(id); }, still = () => { setTime(v.currentTime); painter.current(); };
    v.addEventListener("play", on); v.addEventListener("pause", off); v.addEventListener("seeked", still); v.addEventListener("loadeddata", still); still(); if (!v.paused) f();
    return () => { cancelAnimationFrame(id); v.removeEventListener("play", on); v.removeEventListener("pause", off); v.removeEventListener("seeked", still); v.removeEventListener("loadeddata", still); };
  }, [film, cut]);
  const toggle = () => { const v = video.current; if (!v) return; if (!v.paused) return v.pause(); if (v.currentTime < cut.a || v.currentTime >= cut.b - 0.05) v.currentTime = cut.a; void v.play().catch(() => {}); };

  // ---------- fingers ----------
  const down = useRef(new Map<number, Pt>()), grab = useRef<{ what: "move" | "pinch" | "stroke" | "lasso" | "size"; id: number; l?: Text | Pic; p: Pt; d: number; a: number; tap: boolean; was: boolean } | null>(null);
  // A place on the screen → parts of what is shown → the base.
  const part = (x: { clientX: number; clientY: number }): Pt => { const b = page.current!.getBoundingClientRect(); return { x: (x.clientX - b.left) / b.width, y: (x.clientY - b.top) / b.height }; };
  const base = (p: Pt): Pt => at(toView(now.current, W, H, r).inverse(), p), unit = Math.min(r.w, r.h), px = (n: number) => n / (s || 1);
  const change = (id: number, f: (l: Text | Pic) => { x?: number; y?: number; size?: number; rot?: number }) => setLive({ ...now.current, layers: now.current.layers.map((l) => (l.id === id && l.kind !== "draw" ? ({ ...l, ...f(l) } as Layer) : l)) });
  const two = () => { const [a, b] = [...down.current.values()]; return { p: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, d: Math.hypot((b.x - a.x) * r.w, (b.y - a.y) * r.h) || 1, a: Math.atan2((b.y - a.y) * r.h, (b.x - a.x) * r.w) }; };
  const spin = (rot: number, d: number) => { const v = rot + (e.flip ? -d : d), q = Math.PI / 2, n = Math.round(v / q) * q; return Math.abs(v - n) < 0.07 ? n : v; };
  const most = Math.max(W, H) * 1.6, least = Math.max(8, unit * 0.03);
  function press(x: React.PointerEvent<HTMLDivElement>) {
    if (!ready || typing || x.button || (x.target as Element).closest("button")) return; const p = part(x), b = base(p); try { x.currentTarget.setPointerCapture(x.pointerId); } catch { /* synthetic */ } down.current.set(x.pointerId, p); (document.activeElement as HTMLElement | null)?.closest("input,textarea") && root.current?.focus();
    if (tool === "crop") return;
    if (down.current.size === 2 && grab.current?.what !== "size") {
      if (grab.current?.what === "stroke" || grab.current?.what === "lasso") setLive(null);
      const l = grab.current?.l || chosen || hit(now.current, base(two().p), unit); const q = two(); grab.current = l && tool !== "draw" ? { what: "pinch", id: l.id, l, p: q.p, d: q.d, a: q.a, tap: false, was: false } : null; if (l && tool !== "draw") setSel(l.id); return;
    }
    if (down.current.size > 1) return;
    if (tool === "draw") { const st: Stroke = { id: ++ids, kind: "draw", pen, color, w: unit * (0.004 + (wide / 100) ** 1.5 * 0.09) * (pen === "blur" || pen === "mark" ? 2.4 : 1), pts: [b] }; setSel(0); grab.current = { what: "stroke", id: st.id, p, d: 0, a: 0, tap: false, was: false }; return setLive({ ...now.current, layers: [...now.current.layers, st] }); }
    const l = hit(now.current, b, px(x.pointerType === "touch" ? 14 : 4));
    if (!l && tool === "cut" && e.shape === "free") { setSel(0); grab.current = { what: "lasso", id: 0, p, d: 0, a: 0, tap: false, was: false }; return setLive({ ...now.current, free: [b] }); }
    if (!l) { if (sel) setSel(0); else if (isFilm && !tool) toggle(); if (tool === "pics") setTool(""); return; }
    grab.current = { what: "move", id: l.id, l, p, d: 0, a: 0, tap: true, was: sel === l.id }; setSel(l.id);
  }
  function drag(x: React.PointerEvent) {
    if (!down.current.has(x.pointerId)) return; const p = part(x); down.current.set(x.pointerId, p); const g = grab.current; if (!g) return;
    if (g.what === "stroke" || g.what === "lasso") {
      const add = ((x.nativeEvent.getCoalescedEvents?.() || []).length ? x.nativeEvent.getCoalescedEvents() : [x.nativeEvent]).map((v) => base(part(v))), far = px(1.5), grow = (l: Pt[]) => { const out = [...l]; for (const q of add) { const z = out.at(-1)!; if (Math.hypot(q.x - z.x, q.y - z.y) >= far) out.push(q); } return out; };
      return setLive(g.what === "lasso" ? { ...now.current, free: grow(now.current.free) } : { ...now.current, layers: now.current.layers.map((l) => (l.id === g.id && l.kind === "draw" ? { ...l, pts: grow(l.pts) } : l)) });
    }
    const o = g.l!; if (g.tap && Math.hypot((p.x - g.p.x) * cw, (p.y - g.p.y) * ch) < 5) return; g.tap = false;
    if (g.what === "pinch" && down.current.size > 1) { const q = two(), a = base(g.p), b = base(q.p), k = q.d / g.d; return change(g.id, () => ({ x: o.x + b.x - a.x, y: o.y + b.y - a.y, size: clamp(o.size * k, least, most), rot: spin(o.rot, q.a - g.a) })); }
    if (g.what === "size") { const c = at(toView(now.current, W, H, r), o), v = { x: (p.x - c.x) * r.w, y: (p.y - c.y) * r.h }; return change(g.id, () => ({ size: clamp((o.size * Math.hypot(v.x, v.y)) / g.d, least, most), rot: spin(o.rot, Math.atan2(v.y, v.x) - g.a) })); }
    if (g.what === "move") { const a = base(g.p), b = base(p), c = at(toView(now.current, W, H, r), { x: o.x + b.x - a.x, y: o.y + b.y - a.y }), near = (v: number, n: number) => (Math.abs(v - 0.5) * n < 6 ? 0.5 : v), n = base({ x: clamp(near(c.x, cw), 0, 1), y: clamp(near(c.y, ch), 0, 1) }); change(g.id, () => n); }
  }
  function release(x: React.PointerEvent) {
    if (!down.current.delete(x.pointerId)) return; const g = grab.current; if (!g) { if (live && !down.current.size) commit(live); return; }
    if (g.what === "pinch" && down.current.size) { const q = now.current.layers.find((l) => l.id === g.id) as Text | Pic | undefined; grab.current = q ? { ...g, what: "move", l: q, p: [...down.current.values()][0] } : null; return; }
    grab.current = null;
    if (g.what === "move" && g.tap) { if (g.was && g.l!.kind === "text") setTyping(g.l as Text); return; }
    if (g.what === "lasso" && now.current.free.length < 8) return commit({ ...now.current, free: [] });
    if (now.current !== hist.l[hist.i]) commit(now.current);
  }
  const hold = (x: React.PointerEvent) => { x.stopPropagation(); const l = chosen; if (!l) return; const p = part(x), c = at(toView(e, W, H, r), l), v = { x: (p.x - c.x) * r.w, y: (p.y - c.y) * r.h }; room.current!.querySelector<HTMLElement>(".ed-page")!.setPointerCapture(x.pointerId); down.current.set(x.pointerId, p); grab.current = { what: "size", id: l.id, l, p, d: Math.hypot(v.x, v.y) || 1, a: Math.atan2(v.y, v.x), tap: false, was: false }; };

  // ---------- adding ----------
  const middle = () => base({ x: 0.5, y: 0.5 });
  const addPic = (img: HTMLCanvasElement, label: string) => { const id = ++ids, m = middle(), n = now.current.layers.filter((l) => l.kind === "pic").length % 5; layers((l) => [...l, { id, kind: "pic", img, name: label, x: m.x + n * unit * 0.03, y: m.y + n * unit * 0.03, size: unit * 0.34, ...upright(e) }]); setSel(id); setTool(""); };
  const write = (text = "", look: Text["look"] = "plain") => { const m = middle(), size = unit * 0.1; return { id: 0, kind: "text", text, font: "sans", color: "#ffffff", look, wrap: Math.max(2, (r.w * 0.84) / size), x: m.x, y: m.y, size, ...upright(e) } as Text; };
  const wrote = (x: Text) => { setTyping(null); const s = x.text.trim(); root.current?.focus(); if (!x.id) { if (s) { const id = ++ids; layers((l) => [...l, { ...x, id, text: s }]); setSel(id); } return; } if (!s) { layers((l) => l.filter((y) => y.id !== x.id)); setSel(0); } else layers((l) => l.map((y) => (y.id === x.id ? { ...x, text: s } : y))); };
  const remove = () => { layers((l) => l.filter((x) => x.id !== sel)); setSel(0); };
  const open = (k: Tool) => { setSel(0); if (k === "crop") setRatio(0); setTool(tool === k ? "" : k); };

  // ---------- ready ----------
  const dirty = touched(hist.l[hist.i]) || mute || (!!film && (cut.a > 0.01 || cut.b < film.dur - 0.01));
  const close = async () => { if (busy >= 0) return stop.current?.abort(); if ((dirty || job.cam) && !(await confirm(t("ed_leave_q"), t("ed_leave")))) return root.current?.focus(); leave(); };
  async function finish() {
    if (busy >= 0 || !ready) return; video.current?.pause(); setSel(0); const x = hist.l[hist.i]; let file = src; setBusy(0);
    try {
      await Promise.all(x.layers.map((l) => (l.kind === "text" ? document.fonts.load(face(l.font, 40), l.text).catch(() => []) : null))); forget();
      // A film straight from the camera may be a WebM, which iPhones don't play.
      if (film) { if (dirty || (job.cam && src.type !== "video/mp4")) { const c = (stop.current = new AbortController()); file = await (await films()).writeFilm(film, x, cut, mute, setBusy, c.signal); } }
      else if (sticker) file = await cutOut(photo!, x, src.name);
      else if (dirty) { const a = cropPx(x, W, H), c = document.createElement("canvas"); c.width = Math.max(1, Math.round(a.w)); c.height = Math.max(1, Math.round(a.h)); draw(c.getContext("2d")!, photo!, W, H, x, a, Math.max(c.width / a.w, c.height / a.h)); const see = /png|webp|avif/.test(src.type) && seeThrough(c), b = await blob(c, see || src.type === "image/png" ? "image/png" : "image/jpeg", 0.93); file = new File([b], src.name.replace(/\.[^.]+$/, "") + (b.type === "image/png" ? ".png" : ".jpg"), { type: b.type }); }
      await job.done({ file, caption: caption.trim(), name: name.trim(), pack: pack.trim(), once }); closeStudio();
    } catch (y) { setBusy(-1); stop.current = null; if ((y as Error).name === "AbortError") return; if ((y as { code?: string }).code) fail(y); else { console.error("[edit]", y); toast({ kind: "error", title: t(old(y) ? "ed_browser" : "ed_failed") }); } }
  }
  const key = (x: React.KeyboardEvent) => {
    trap(x as React.KeyboardEvent<HTMLElement>); const field = (x.target as Element).closest("input,textarea,select"), mod = x.ctrlKey || x.metaKey;
    if (x.key === "Escape") { x.stopPropagation(); if (typing) return wrote(typing); if (sel) return setSel(0); if (tool && busy < 0) return setTool(""); return void close(); }
    if (field || busy >= 0) return; const k = x.key.toLowerCase();
    if (mod && (k === "z" || k === "y")) { x.preventDefault(); step(k === "y" || x.shiftKey ? 1 : -1); }
    else if ((x.key === "Delete" || x.key === "Backspace") && chosen) { x.preventDefault(); remove(); }
    else if (chosen && x.key.startsWith("Arrow")) { x.preventDefault(); const c = at(toView(e, W, H, r), chosen), d = x.shiftKey ? 0.05 : 0.01, n = base({ x: clamp(c.x + (x.key === "ArrowRight" ? d : x.key === "ArrowLeft" ? -d : 0), 0, 1), y: clamp(c.y + (x.key === "ArrowDown" ? d : x.key === "ArrowUp" ? -d : 0), 0, 1) }); layers((l) => l.map((y) => (y.id === sel ? ({ ...y, ...n } as Layer) : y))); }
    else if (x.key === " " && isFilm && x.target === root.current) { x.preventDefault(); toggle(); }
  };

  const setCrop = (c: Rect) => setLive({ ...now.current, crop: c });
  const choose = (v: number) => { setRatio(v); if (!v) return; const q = (v * all.h) / all.w, w = Math.min(1, q), h = w / q, c = e.crop, mx = c.x + c.w / 2, my = c.y + c.h / 2; commit({ ...e, crop: { x: clamp(mx - w / 2, 0, 1 - w), y: clamp(my - h / 2, 0, 1 - h), w, h } }); };
  const T = ({ k, label, icon }: { k: Tool; label: string; icon: ReactNode }) => <IconBtn label={label} aria-pressed={tool === k} disabled={!ready} onClick={() => open(k)}>{icon}</IconBtn>;
  const frame = chosen && !typing && !whole && s ? (() => { const c = at(toView(e, W, H, r), chosen), b = boxOf(chosen), m = view(e, W, H).multiply(local(chosen)); return { left: `${c.x * 100}%`, top: `${c.y * 100}%`, width: b.w * s + 14, height: b.h * s + 14, rotate: `${Math.atan2(m.d, m.c) - Math.PI / 2}rad` }; })() : null;
  return (
    <div ref={root} className="ed" data-kind={job.kind} data-tool={tool || undefined} role="dialog" aria-modal="true" aria-label={t(sticker ? "stk_make" : "edit")} tabIndex={-1} onKeyDown={key} onPaste={(x) => x.stopPropagation()}>
      <header className="ed-top"><IconBtn label={t("close")} tip={false} onClick={() => void close()}><X size={22} /></IconBtn><IconBtn label={t("undo")} disabled={hist.i === 0} onClick={() => step(-1)}><Undo2 size={20} /></IconBtn><IconBtn label={t("redo")} disabled={hist.i >= hist.l.length - 1} onClick={() => step(1)}><Redo2 size={20} /></IconBtn><span className="ed-gap" />
        {film?.sound && <IconBtn label={t(mute ? "ed_unmute" : "ed_mute")} aria-pressed={mute} onClick={() => setMute(!mute)}>{mute ? <VolumeX size={21} /> : <Volume2 size={21} />}</IconBtn>}
        {sticker && <T k="cut" label={t("stk_cut")} icon={<Scissors size={21} />} />}<T k="crop" label={t("ed_crop")} icon={<Crop size={21} />} /><T k="pics" label={t("stickers")} icon={<Smile size={21} />} /><IconBtn label={t("c_text")} disabled={!ready} onClick={() => { setTool(""); setSel(0); setTyping(write()); }}><Type size={21} /></IconBtn><T k="draw" label={t("ed_draw")} icon={<Pencil size={20} />} /><T k="look" label={t("ed_look")} icon={<SlidersHorizontal size={20} />} />
      </header>
      <div className="ed-room" ref={room}>
        {!ready && <Spinner />}{url && <video ref={video} src={url} playsInline muted={mute} preload="auto" className="ed-src" />}
        {ready && <div className="ed-page" style={{ width: cw, height: ch }} onPointerDown={press} onPointerMove={drag} onPointerUp={release} onPointerCancel={release}>
          <canvas ref={page} aria-label={t(isFilm ? "video" : "photo")} role="img" />
          {whole && <Cropper c={e.crop} q={ratio ? (ratio * all.h) / all.w : 0} onMove={setCrop} onEnd={() => { if (now.current !== hist.l[hist.i]) commit(now.current); }} />}
          {tool === "cut" && e.shape === "free" && live && live.free.length > 1 && <svg className="ed-lasso" viewBox="0 0 1 1" preserveAspectRatio="none"><polyline vectorEffect="non-scaling-stroke" points={live.free.map((p) => { const q = at(toView(e, W, H, r), p); return `${q.x},${q.y}`; }).join(" ")} /></svg>}
          {frame && <div className="ed-frame" style={frame}><button type="button" className="ed-x" aria-label={t("remove")} onClick={remove}><Trash2 size={14} /></button><i className="ed-grip" onPointerDown={hold} /></div>}
          {isFilm && !playing && !sel && !tool && !typing && <button type="button" className="ed-play" aria-label={t("play")} onClick={toggle}><Play size={30} fill="currentColor" /></button>}
        </div>}
        {tool === "cut" && e.shape === "free" && !live && e.free.length < 3 && <p className="ed-hint">{t("stk_free_d")}</p>}
        {typing && <Words x={typing} set={setTyping} done={() => wrote(typing)} px={clamp(typing.size * s, 20, 56)} />}
      </div>
      <footer className="ed-foot">
        {film && <Strip hide={tool === "pics"} film={film} cut={cut} time={time} playing={playing} toggle={toggle} set={(c, v) => { video.current?.pause(); setCut(c); const x = video.current; if (x) { x.currentTime = clamp(v, 0, film.dur - 0.03); setTime(v); } }} seek={(v) => { video.current?.pause(); seek(v); }} />}
        <AnimatePresence initial={false} mode="popLayout">
          {tool === "crop" && <Panel key="crop"><div className="ed-row"><IconBtn label={t("ed_turn")} onClick={() => { setRatio(0); commit(turn(e)); }}><RotateCw size={20} /></IconBtn><IconBtn label={t("ed_flip")} onClick={() => commit(flip(e))}><TrianglesCenterlineDashedVertical size={20} /></IconBtn><div className="ed-chips" role="radiogroup" aria-label={t("ed_crop")}><button type="button" role="radio" aria-checked={!ratio} onClick={() => setRatio(0)}>{t("ed_free")}</button>{RATIOS.map(([l, v]) => <button key={l} type="button" role="radio" aria-checked={ratio === v} onClick={() => choose(v)}><bdi dir="ltr">{l}</bdi></button>)}</div><IconBtn label={t("ed_reset")} onClick={() => { setRatio(0); commit({ ...e, turn: 0, flip: false, crop: WHOLE, layers: e.flip ? flip(e).layers : e.layers }); }}><RotateCcw size={19} /></IconBtn></div></Panel>}
          {tool === "draw" && <Panel key="draw"><div className="ed-row"><div className="ed-seg" role="radiogroup" aria-label={t("ed_draw")}>{PENS.map(([k, l, I]) => <button key={k} type="button" role="radio" aria-checked={pen === k} aria-label={t(l)} data-tip={t(l)} onClick={() => setPen(k)}><I size={19} /></button>)}</div><label className="ed-wide"><i style={{ width: 4, height: 4 }} /><input type="range" min={1} max={100} value={wide} aria-label={t("ed_wide")} onChange={(x) => setWide(Number(x.target.value))} /><i style={{ width: 16, height: 16 }} /></label></div>{pen !== "blur" ? <Colors v={color} set={setColor} /> : <p className="ed-note">{t("ed_blur_d")}</p>}</Panel>}
          {tool === "look" && ready && <Panel key="look"><Looks e={e} src={photo || video.current!} W={W} H={H} set={(l) => commit({ ...e, look: l })} live={(l) => setLive({ ...now.current, look: l })} end={() => { if (now.current !== hist.l[hist.i]) commit(now.current); }} /></Panel>}
          {tool === "pics" && <Panel key="pics" tall><Pics add={addPic} time={() => { const x = { ...write(clock(Date.now()), "plate"), id: ++ids }; layers((l) => [...l, x]); setSel(x.id); setTool(""); }} /></Panel>}
          {tool === "cut" && <Panel key="cut"><div className="ed-chips" role="radiogroup" aria-label={t("stk_cut")}>{SHAPES.map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={e.shape === k} onClick={() => commit({ ...e, shape: k, free: [] })}>{t(l)}</button>)}</div><label className="ed-check"><input type="checkbox" checked={e.edge} onChange={(x) => commit({ ...e, edge: x.target.checked })} /> {t("stk_edge")}</label></Panel>}
        </AnimatePresence>
        {sticker ? <div className="ed-end"><input className="plain" value={name} maxLength={40} placeholder={t("group_name")} aria-label={t("group_name")} onChange={(x) => setName(x.target.value)} /><input className="plain" list="ed-packs" value={pack} maxLength={40} placeholder={t("stk_set")} aria-label={t("stk_set")} onChange={(x) => setPack(x.target.value)} /><datalist id="ed-packs">{job.packs?.map((p) => <option key={p} value={p} />)}</datalist><Go icon={<Check size={21} />} label={t("save")} busy={busy >= 0} off={!ready || (e.shape === "free" && e.free.length < 3)} run={() => void finish()} /></div>
          : job.send !== undefined ? <div className="ed-end"><input className="plain" value={caption} maxLength={4000} placeholder={t("caption_ph")} aria-label={t("caption_ph")} onChange={(x) => setCaption(x.target.value)} onKeyDown={(x) => { if (x.key === "Enter" && !x.nativeEvent.isComposing) { x.preventDefault(); void finish(); } }} />{job.one && <OneSwitch on={once} set={setOnce} />}<Go icon={<SendHorizontal size={21} />} label={t("send")} note={job.send} busy={busy >= 0} off={!ready} run={() => void finish()} /></div>
            : <div className="ed-end right"><button type="button" className="btn primary" disabled={!ready || busy >= 0} onClick={() => void finish()}><Check size={18} />{t("done")}</button></div>}
      </footer>
      {busy >= 0 && isFilm && <div className="ed-busy" role="status"><div className="ed-ring" style={{ "--p": busy } as React.CSSProperties}><b>{Math.round(busy * 100)}%</b></div><p>{t("ed_making")}</p><button type="button" className="btn" autoFocus onClick={() => stop.current?.abort()}>{t("cancel")}</button></div>}
    </div>
  );
}
const Go = ({ icon, label, note, busy, off, run }: { icon: ReactNode; label: string; note?: string; busy: boolean; off: boolean; run: () => void }) => <span className="ed-go">{note && <small>{note}</small>}<button type="button" className="ib send" aria-label={label} disabled={off || busy} onClick={run}>{busy ? <Spinner /> : icon}</button></span>;
const Panel = ({ children, tall }: { children: ReactNode; tall?: boolean }) => <motion.div className={cx("ed-panel", tall && "tall")} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8, transition: { duration: 0.09 } }} transition={{ type: "spring", stiffness: 480, damping: 36 }}>{children}</motion.div>;
function Colors({ v, set }: { v: string; set: (c: string) => void }) {
  const t = useT();
  return <div className="ed-colors" role="radiogroup" aria-label={t("colours")}>{COLORS.map((c) => <button key={c} type="button" role="radio" aria-checked={v === c} aria-label={c} style={{ background: c }} onClick={() => set(c)} />)}<label data-on={!COLORS.includes(v) || undefined} style={COLORS.includes(v) ? undefined : { background: v }}><Plus size={15} /><input type="color" value={v} aria-label={t("sv_own_color")} onChange={(e) => set(e.target.value)} /></label></div>;
}

const seeThrough = (c: HTMLCanvasElement) => { const k = document.createElement("canvas"); k.width = k.height = 64; const g = k.getContext("2d", { willReadFrequently: true })!; g.drawImage(c, 0, 0, 64, 64); const d = g.getImageData(0, 0, 64, 64).data; for (let i = 3; i < d.length; i += 4) if (d[i] < 250) return true; return false; };
// A sticker: 512 pixels at most, with nothing empty around it. What sticks out of the picture (a word at its edge, the rim) stays.
async function cutOut(photo: HTMLCanvasElement, e: Edit, name: string) {
  const W = photo.width, H = photo.height, r = cropPx(e, W, H), m = Math.max(r.w, r.h) * 0.25, big: Rect = { x: r.x - m, y: r.y - m, w: r.w + m * 2, h: r.h + m * 2 }, k = Math.min(1400 / Math.max(big.w, big.h), 4), c = document.createElement("canvas"); c.width = Math.round(big.w * k); c.height = Math.round(big.h * k);
  // Beyond the cropped part of the photo nothing may show, so that part is drawn as a picture of its own first.
  const one = document.createElement("canvas"); one.width = Math.max(1, Math.round(r.w * k)); one.height = Math.max(1, Math.round(r.h * k)); draw(one.getContext("2d")!, photo, W, H, { ...e, edge: false, layers: e.layers.filter((l) => l.kind === "draw" && l.pen === "blur"), shape: e.shape }, r, k, { cut: true });
  const g = c.getContext("2d", { willReadFrequently: true })!, x0 = Math.round((r.x - big.x) * k), y0 = Math.round((r.y - big.y) * k);
  if (e.edge) { const w = document.createElement("canvas"); w.width = one.width; w.height = one.height; const wg = w.getContext("2d")!; wg.drawImage(one, 0, 0); wg.globalCompositeOperation = "source-in"; wg.fillStyle = "#fff"; wg.fillRect(0, 0, w.width, w.height); const q = Math.max(3, Math.min(r.w, r.h) * k * 0.028); for (let i = 0; i < 36; i++) g.drawImage(w, x0 + Math.cos((i / 36) * Math.PI * 2) * q, y0 + Math.sin((i / 36) * Math.PI * 2) * q); }
  g.drawImage(one, x0, y0);
  const over = document.createElement("canvas"); over.width = c.width; over.height = c.height; const none = document.createElement("canvas"); none.width = none.height = 1; draw(over.getContext("2d")!, none, W, H, { ...e, look: PLAIN, shape: "none", edge: false, layers: e.layers.filter((l) => !(l.kind === "draw" && l.pen === "blur")) }, big, k); g.drawImage(over, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height).data; let a = c.width, b = c.height, y = -1, z = -1; for (let i = 0; i < c.height; i++) for (let j = 0; j < c.width; j++) if (d[(i * c.width + j) * 4 + 3] > 8) { if (j < a) a = j; if (j > y) y = j; if (i < b) b = i; if (i > z) z = i; } if (y < 0) throw new Error("empty");
  const w = y - a + 1, h = z - b + 1, f = Math.min(1, 512 / Math.max(w, h)), out = document.createElement("canvas"); out.width = Math.max(1, Math.round(w * f)); out.height = Math.max(1, Math.round(h * f)); const o = out.getContext("2d")!; o.imageSmoothingQuality = "high"; o.drawImage(c, a, b, w, h, 0, 0, out.width, out.height);
  const x = await blob(out, "image/webp", 0.92); return new File([x], name.replace(/\.[^.]+$/, "") + (x.type === "image/webp" ? ".webp" : ".png"), { type: x.type });
}

// ---------- cropping ----------
const SIDES = ["n", "s", "w", "e", "nw", "ne", "sw", "se"] as const;
function Cropper({ c, q, onMove, onEnd }: { c: Rect; q: number; onMove: (c: Rect) => void; onEnd: () => void }) {
  const from = useRef<{ x: number; y: number; k: string; c: Rect } | null>(null), box = useRef<HTMLDivElement>(null);
  const start = (e: React.PointerEvent) => { if (from.current) return; const k = (e.target as HTMLElement).dataset.k || "all"; e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); from.current = { x: e.clientX, y: e.clientY, k, c }; };
  const move = (e: React.PointerEvent) => {
    const f = from.current; if (!f) return; const b = box.current!.parentElement!.getBoundingClientRect(), dx = (e.clientX - f.x) / b.width, dy = (e.clientY - f.y) / b.height, o = f.c, m = 0.06;
    if (f.k === "all") return onMove({ ...o, x: clamp(o.x + dx, 0, 1 - o.w), y: clamp(o.y + dy, 0, 1 - o.h) });
    let L = o.x, T = o.y, R = o.x + o.w, B = o.y + o.h;
    if (!q) { if (f.k.includes("w")) L = clamp(L + dx, 0, R - m); if (f.k.includes("e")) R = clamp(R + dx, L + m, 1); if (f.k.includes("n")) T = clamp(T + dy, 0, B - m); if (f.k.includes("s")) B = clamp(B + dy, T + m, 1); return onMove({ x: L, y: T, w: R - L, h: B - T }); }
    // A fixed shape: the opposite corner stays where it is.
    const left = f.k.includes("w"), top = f.k.includes("n"), ax = left ? R : L, ay = top ? B : T, wide = Math.max((left ? -dx : dx) + o.w, ((top ? -dy : dy) + o.h) * q), w = clamp(wide, Math.max(m, m * q), Math.min(left ? ax : 1 - ax, (top ? ay : 1 - ay) * q)), h = w / q;
    onMove({ x: left ? ax - w : ax, y: top ? ay - h : ay, w, h });
  };
  const end = () => { if (from.current) { from.current = null; onEnd(); } };
  return <div ref={box} className="ed-crop" style={{ left: c.x * 100 + "%", top: c.y * 100 + "%", width: c.w * 100 + "%", height: c.h * 100 + "%" }} onPointerDown={start} onPointerMove={move} onPointerUp={end} onPointerCancel={end}><i className="v" /><i className="h" />{SIDES.filter((k) => !q || k.length === 2).map((k) => <b key={k} data-k={k} />)}</div>;
}

// ---------- words ----------
function Words({ x, set, done, px }: { x: Text; set: (x: Text) => void; done: () => void; px: number }) {
  const t = useT(), area = useRef<HTMLTextAreaElement>(null), looks = ["plain", "plate", "line"] as const;
  useEffect(() => { const a = area.current!; a.focus(); a.setSelectionRange(a.value.length, a.value.length); }, []);
  useLayoutEffect(() => { const a = area.current!; a.style.height = "0"; a.style.height = a.scrollHeight + "px"; }, [x.text, x.font, px]);
  const light = parseInt(x.color.slice(1, 3), 16) * 0.299 + parseInt(x.color.slice(3, 5), 16) * 0.587 + parseInt(x.color.slice(5, 7), 16) * 0.114 >= 150;
  return (
    <div className="ed-words" onPointerDown={(e) => { if (e.target === e.currentTarget) { e.preventDefault(); done(); } }}>
      <div className="ed-row"><div className="ed-chips" role="radiogroup" aria-label={t("ed_font")}>{(Object.keys(FACES) as Face[]).map((f) => <button key={f} type="button" role="radio" aria-checked={x.font === f} aria-label={`${t("ed_font")} ${f}`} style={{ font: face(f, 17) }} onPointerDown={(e) => e.preventDefault()} onClick={() => set({ ...x, font: f })}>Aa</button>)}<button type="button" className="ed-lk" data-look={x.look} aria-label={t("ed_back")} data-tip={t("ed_back")} onPointerDown={(e) => e.preventDefault()} onClick={() => set({ ...x, look: looks[(looks.indexOf(x.look) + 1) % 3] })}><span>A</span></button></div><button type="button" className="btn small primary" onClick={done}>{t("done")}</button></div>
      <textarea ref={area} dir="auto" rows={1} maxLength={300} value={x.text} placeholder={t("ed_type")} aria-label={t("c_text")} data-look={x.look} data-light={light || undefined} style={{ font: face(x.font, px), lineHeight: 1.24, width: `min(100%, ${x.wrap + 0.66}em)`, "--c": x.color } as React.CSSProperties} onChange={(e) => set({ ...x, text: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); done(); } }} />
      <Colors v={x.color} set={(c) => set({ ...x, color: c })} />
    </div>
  );
}

// ---------- colours of the picture ----------
function Looks({ e, src, W, H, set, live, end }: { e: Edit; src: Src; W: number; H: number; set: (l: Look) => void; live: (l: Look) => void; end: () => void }) {
  const t = useT(), box = useRef<HTMLDivElement>(null), l = e.look;
  useEffect(() => { const k = 116 / Math.min(W, H), small = document.createElement("canvas"); small.width = Math.round(W * k); small.height = Math.round(H * k); try { small.getContext("2d")!.drawImage(src, 0, 0, small.width, small.height); } catch { return; }
    box.current!.querySelectorAll("canvas").forEach((c, i) => { const x = { ...fresh(), turn: e.turn, flip: e.flip, look: LOOKS[i][1] }, a = turned(x, W, H), m = Math.min(a.w, a.h); c.width = c.height = 116; draw(c.getContext("2d")!, small, W, H, x, { x: (a.w - m) / 2, y: (a.h - m) / 2, w: m, h: m }, 116 / m); }); }, [src, W, H, e.turn, e.flip]);
  return <><div className="ed-looks" ref={box} role="radiogroup" aria-label={t("ed_look")}>{LOOKS.map(([k, v]) => <button key={k} type="button" role="radio" aria-checked={same(l, v)} onClick={() => set(v)}><canvas aria-hidden="true" /><small>{t(k)}</small></button>)}</div>
    <div className="ed-sliders">{([["light", "ed_light"], ["contrast", "ed_contrast"], ["color", "ed_color"], ["warm", "ed_warm"]] as [keyof Look, Key][]).map(([k, n]) => <label key={k}><span>{t(n)}</span><input type="range" min={-100} max={100} value={Math.round(l[k] * 100)} aria-label={t(n)} onChange={(x) => { const v = Number(x.target.value); live({ ...l, [k]: Math.abs(v) < 4 ? 0 : v / 100 }); }} onPointerUp={end} onKeyUp={end} onBlur={end} /></label>)}</div></>;
}

// ---------- things to put on ----------
type Stk = { id?: number; name: string | null; media: string };
function Pics({ add, time }: { add: (c: HTMLCanvasElement, name: string) => void; time: () => void }) {
  const t = useT(), [tab, setTab] = useState<"emoji" | "stickers">("emoji"), [list, setList] = useState<Stk[] | null>(null);
  useEffect(() => { api<{ mine: Stk[]; favs: Stk[] }>("/api/stickers").then((d) => setList([...d.favs, ...d.mine.filter((x) => !d.favs.some((y) => y.media === x.media))]), () => setList([])); }, []);
  const put = (p: Promise<HTMLCanvasElement>, name: string) => p.then((c) => add(c, name), () => toast({ kind: "error", title: t("e_server_error") }));
  return (
    <div className="picker ed-pics"><div className="tabs" role="tablist">{(["emoji", "stickers"] as const).map((k) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{tab === k && <i className="tab-ind" />}<span>{t(k)}</span></button>)}<button type="button" className="ed-time" onClick={time}><Clock3 size={16} /><span>{t("ed_time")}</span></button></div>
      {tab === "emoji" ? <EmojiGrid onPick={(x) => void put(emojiPic(x), x)} /> : !list ? <Spinner /> : list.length ? <div className="stk-box">{list.map((x) => <button key={x.media} type="button" title={x.name || ""} onClick={() => void put(loadPic(x.media), x.name || "")}><img src={x.media} alt={x.name || t("sticker")} loading="lazy" /></button>)}</div> : <p className="dim emo-none">{t("no_stickers")}</p>}</div>
  );
}

// ---------- the film's strip ----------
const THUMBS = 12;
function Strip({ hide, film, cut, time, playing, toggle, set, seek }: { hide: boolean; film: Film; cut: { a: number; b: number }; time: number; playing: boolean; toggle: () => void; set: (c: { a: number; b: number }, at: number) => void; seek: (v: number) => void }) {
  const t = useT(), box = useRef<HTMLDivElement>(null), pics = useRef<HTMLDivElement>(null), held = useRef(""), D = film.dur, least = Math.min(0.5, D);
  useEffect(() => { let on = true; films().then((m) => m.strip(film, THUMBS, 96, (i, c) => { const o = pics.current?.children[i] as HTMLCanvasElement | undefined; if (!on || !o) return false; o.width = c.width; o.height = c.height; o.getContext("2d")!.drawImage(c, 0, 0); return true; })).catch(() => {}); return () => { on = false; }; }, [film]);
  const put = (k: string, v: number) => (k === "a" ? ((v = clamp(v, 0, cut.b - least)), set({ ...cut, a: v }, v)) : k === "b" ? ((v = clamp(v, cut.a + least, D)), set({ ...cut, b: v }, Math.max(cut.a, v - 0.04))) : seek(v)), val = (e: React.PointerEvent) => { const b = box.current!.getBoundingClientRect(); return ((e.clientX - b.left) / b.width) * D; };
  const ptr = { onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => { e.currentTarget.setPointerCapture(e.pointerId); const v = val(e), w = (14 / box.current!.getBoundingClientRect().width) * D; held.current = (e.target as HTMLElement).dataset.k || (Math.abs(v - cut.a) < w ? "a" : Math.abs(v - cut.b) < w ? "b" : "t"); if (held.current === "t") put("t", v); }, onPointerMove: (e: React.PointerEvent) => { if (held.current) put(held.current, val(e)); }, onPointerUp: () => { held.current = ""; }, onPointerCancel: () => { held.current = ""; } };
  const keys = (k: "a" | "b") => (e: React.KeyboardEvent) => { const d = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0; if (d) { e.preventDefault(); e.stopPropagation(); put(k, cut[k] + d * (e.shiftKey ? 1 : 0.1)); } }, pc = (v: number) => (v / D) * 100 + "%", tm = (v: number) => (D < 60 ? v.toFixed(1) : dur(v));
  const H = (k: "a" | "b") => <span data-k={k} className={"ed-h " + k} role="slider" tabIndex={0} aria-label={t(k === "a" ? "cs_from" : "cs_to")} aria-valuemin={0} aria-valuemax={Math.round(D * 10) / 10} aria-valuenow={Math.round(cut[k] * 10) / 10} style={{ left: pc(cut[k]) }} onKeyDown={keys(k)} />;
  return (
    <div className="ed-strip" dir="ltr" style={hide ? { display: "none" } : undefined}><button type="button" className="ib" aria-label={t(playing ? "pause" : "play")} onClick={toggle}>{playing ? <Pause size={20} /> : <Play size={20} />}</button>
      <div className="ed-line" ref={box} {...ptr}><div className="ed-thumbs" ref={pics}>{Array.from({ length: THUMBS }, (_, i) => <canvas key={i} />)}</div><i className="ed-off" style={{ left: 0, width: pc(cut.a) }} /><i className="ed-off" style={{ left: pc(cut.b), right: 0 }} /><i className="ed-keep" style={{ left: pc(cut.a), width: pc(cut.b - cut.a) }} />{H("a")}{H("b")}<i className="ed-head" style={{ left: pc(clamp(time, cut.a, cut.b)) }} /></div><time>{tm(cut.b - cut.a)}</time></div>
  );
}
