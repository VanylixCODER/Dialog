// What an edited picture or film consists of, and how it is drawn. The preview, the finished picture, every frame of a film and
// a sticker all go through draw(), so what you see is what you send.
// Everything lies in the pixels of the original ("base"): turning, mirroring and cropping only change the way it is looked at.
import { useEmoji, emojiSrc } from "../lib/emoji";
import { tint } from "./tint";

export type Pt = { x: number; y: number };
export type Rect = { x: number; y: number; w: number; h: number };
export type Pen = "pen" | "mark" | "arrow" | "blur";
export type Stroke = { id: number; kind: "draw"; pen: Pen; color: string; w: number; pts: Pt[] };
type Placed = { id: number; x: number; y: number; size: number; rot: number; mir: boolean };   // size: letter height, or the picture's longer side
export type Text = Placed & { kind: "text"; text: string; font: Face; color: string; look: "plain" | "plate" | "line"; wrap: number };   // wrap: line width in letter heights
export type Pic = Placed & { kind: "pic"; img: HTMLCanvasElement; name: string };
export type Layer = Stroke | Text | Pic;
export type Look = { light: number; contrast: number; color: number; warm: number };
export type Shape = "none" | "round" | "circle" | "heart" | "star" | "free";
// turn: quarter turns clockwise; crop: in parts of the turned picture; shape + free + edge: stickers only.
export type Edit = { turn: number; flip: boolean; crop: Rect; layers: Layer[]; look: Look; shape: Shape; free: Pt[]; edge: boolean };
export const PLAIN: Look = { light: 0, contrast: 0, color: 0, warm: 0 }, WHOLE: Rect = { x: 0, y: 0, w: 1, h: 1 };
export const fresh = (): Edit => ({ turn: 0, flip: false, crop: WHOLE, layers: [], look: PLAIN, shape: "none", free: [], edge: false });
export const plain = (l: Look) => !l.light && !l.contrast && !l.color && !l.warm;
export const touched = (e: Edit) => e.turn % 4 !== 0 || e.flip || e.crop.w < 0.999 || e.crop.h < 0.999 || e.layers.length > 0 || !plain(e.look) || e.shape !== "none" || e.edge;

export const FACES = { sans: '700 {s}px "Dialog Emoji", Montserrat, system-ui, sans-serif', serif: 'italic 600 {s}px "Dialog Emoji", Georgia, "Times New Roman", serif', mono: '600 {s}px "Dialog Emoji", ui-monospace, Consolas, "Courier New", monospace', loud: '900 {s}px "Dialog Emoji", Impact, "Arial Black", system-ui, sans-serif' } as const;
export type Face = keyof typeof FACES;
export const face = (f: Face, s: number) => FACES[f].replace("{s}", String(s));

// ---------- the way it is looked at ----------
export const turned = (e: Edit, W: number, H: number) => (e.turn % 2 ? { w: H, h: W } : { w: W, h: H });
// Base pixels → pixels of the turned and mirrored picture.
export function view(e: Edit, W: number, H: number): DOMMatrix {
  const m = [[1, 0, 0, 1, 0, 0], [0, 1, -1, 0, H, 0], [-1, 0, 0, -1, W, H], [0, -1, 1, 0, 0, W]][((e.turn % 4) + 4) % 4];
  return e.flip ? new DOMMatrix([-1, 0, 0, 1, turned(e, W, H).w, 0]).multiply(new DOMMatrix(m)) : new DOMMatrix(m);
}
export const cropPx = (e: Edit, W: number, H: number): Rect => { const t = turned(e, W, H); return { x: e.crop.x * t.w, y: e.crop.y * t.h, w: e.crop.w * t.w, h: e.crop.h * t.h }; };
// Base pixels → parts (0…1) of what is shown.
export const toView = (e: Edit, W: number, H: number, r: Rect) => new DOMMatrix([1 / r.w, 0, 0, 1 / r.h, -r.x / r.w, -r.y / r.h]).multiply(view(e, W, H));
export const at = (m: DOMMatrix, p: Pt): Pt => ({ x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f });
// A quarter turn to the right as seen, whichever way it is mirrored.
export function turn(e: Edit): Edit { const c = e.crop; return { ...e, turn: (e.turn + (e.flip ? 3 : 1)) % 4, crop: { x: 1 - c.y - c.h, y: c.x, w: c.h, h: c.w } }; }
// Mirrored: words and stickers go along to their new place, but stay readable.
export function flip(e: Edit): Edit { const c = e.crop; return { ...e, flip: !e.flip, crop: { ...c, x: 1 - c.x - c.w }, layers: e.layers.map((l) => (l.kind === "draw" ? l : { ...l, mir: !l.mir })) }; }
// How something new has to lie in the base to stand upright in the view.
export const upright = (e: Edit) => ({ rot: -e.turn * (Math.PI / 2), mir: e.flip });
export const local = (l: Text | Pic) => { const c = Math.cos(l.rot), s = Math.sin(l.rot), k = l.mir ? -1 : 1; return new DOMMatrix([c * k, s * k, -s, c, l.x, l.y]); };

// ---------- letters ----------
const pen = document.createElement("canvas").getContext("2d")!;
const LINE = 1.24, PAD = 0.32;
type Laid = { lines: { s: string; w: number }[]; w: number; h: number };   // in letter heights
const laid = new Map<string, Laid>();
export function lay(l: Text): Laid {
  const key = [l.font, l.wrap.toFixed(2), l.text].join("|"), had = laid.get(key); if (had) return had;
  pen.font = face(l.font, 100); const wide = (s: string) => pen.measureText(s).width / 100, lines: string[] = [];
  for (const row of l.text.split("\n")) {
    let now = "";
    for (const word of row.split(/(?<=\s)/)) {
      if (!now || wide(now + word.trimEnd()) <= l.wrap) now += word; else { lines.push(now); now = word; }
      while (wide(now.trimEnd()) > l.wrap) { const g = [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(now)].map((x) => x.segment); let n = g.length - 1; while (n > 1 && wide(g.slice(0, n).join("")) > l.wrap) n--; if (n < 1 || g.length < 2) break; lines.push(g.slice(0, n).join("")); now = g.slice(n).join(""); }
    }
    lines.push(now);
  }
  const out = lines.map((s) => ({ s: s.trimEnd(), w: wide(s.trimEnd()) })), r = { lines: out, w: Math.max(0.5, ...out.map((x) => x.w)) + PAD * 2, h: out.length * LINE + PAD };
  if (laid.size > 200) laid.clear(); laid.set(key, r); return r;
}
export const forget = () => laid.clear();   // after a font has come in
export const boxOf = (l: Text | Pic): { w: number; h: number } => { if (l.kind === "text") { const x = lay(l); return { w: x.w * l.size, h: x.h * l.size }; } const k = l.size / Math.max(l.img.width, l.img.height); return { w: l.img.width * k, h: l.img.height * k }; };
const dark = (c: string) => { const n = parseInt(c.slice(1), 16); return (n >> 16) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114 < 150; };
function write(g: Ctx, l: Text) {
  const { lines, h } = lay(l), s = l.size; g.font = face(l.font, s); g.textAlign = "center"; g.textBaseline = "middle"; g.lineJoin = "round";
  lines.forEach((x, i) => {
    const y = (-h / 2 + PAD / 2 + (i + 0.5) * LINE) * s; if (!x.s) return;
    if (l.look === "plate") { g.fillStyle = l.color; g.beginPath(); g.roundRect((-x.w / 2 - PAD) * s, y - (LINE / 2 + 0.04) * s, (x.w + PAD * 2) * s, (LINE + 0.08) * s, 0.28 * s); g.fill(); }
  });
  lines.forEach((x, i) => {
    const y = (-h / 2 + PAD / 2 + (i + 0.5) * LINE) * s; if (!x.s) return; g.direction = /[\u0590-\u08ff\ufb1d-\ufefc]/.test(x.s) ? "rtl" : "ltr";
    if (l.look === "line") { g.strokeStyle = dark(l.color) ? "#fff" : "#000"; g.lineWidth = s * 0.16; g.strokeText(x.s, 0, y); }
    if (l.look === "plain") { g.shadowColor = "rgba(0,0,0,.45)"; g.shadowBlur = s * 0.12 * Math.hypot(g.getTransform().a, g.getTransform().b); }
    g.fillStyle = l.look === "plate" ? (dark(l.color) ? "#fff" : "#111") : l.color; g.fillText(x.s, 0, y); g.shadowBlur = 0; g.shadowColor = "transparent";
  });
}

// ---------- strokes ----------
type Ctx = CanvasRenderingContext2D;
function path(g: Ctx, s: Stroke) {
  const p = s.pts; g.lineWidth = s.w; g.lineCap = "round"; g.lineJoin = "round"; g.beginPath(); if (!p.length) return;
  g.moveTo(p[0].x, p[0].y); if (p.length === 1) g.lineTo(p[0].x + 0.01, p[0].y);
  for (let i = 1; i < p.length - 1; i++) g.quadraticCurveTo(p[i].x, p[i].y, (p[i].x + p[i + 1].x) / 2, (p[i].y + p[i + 1].y) / 2);
  if (p.length > 1) g.lineTo(p.at(-1)!.x, p.at(-1)!.y);
  g.stroke();
}
function stroke(g: Ctx, s: Stroke) {
  g.strokeStyle = g.fillStyle = s.color; g.globalAlpha = s.pen === "mark" ? 0.45 : 1;
  if (s.pen !== "arrow" || s.pts.length < 2) { path(g, s); g.globalAlpha = 1; return; }
  // An arrow is a straight line from the first point to the last.
  const a = s.pts[0], b = s.pts.at(-1)!, d = Math.hypot(b.x - a.x, b.y - a.y) || 1, u = { x: (b.x - a.x) / d, y: (b.y - a.y) / d }, h = Math.min(d * 0.6, s.w * 4.2), e = { x: b.x - u.x * h * 0.8, y: b.y - u.y * h * 0.8 };
  path(g, { ...s, pts: [a, e] }); g.beginPath(); g.moveTo(b.x, b.y); g.lineTo(b.x - u.x * h - u.y * h * 0.62, b.y - u.y * h + u.x * h * 0.62); g.lineTo(b.x - u.x * h + u.y * h * 0.62, b.y - u.y * h - u.x * h * 0.62); g.closePath(); g.lineWidth = s.w * 0.4; g.fill(); g.stroke();
}

// ---------- everything together ----------
export type Src = CanvasImageSource & { width?: number; height?: number };
const spare: Record<string, HTMLCanvasElement> = {};
const sheet = (k: string, w: number, h: number) => { const c = (spare[k] ||= document.createElement("canvas")); if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } const g = c.getContext("2d")!; g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = "source-over"; g.globalAlpha = 1; g.clearRect(0, 0, w, h); return g; };
export const tidy = () => { for (const k in spare) { spare[k].width = spare[k].height = 0; delete spare[k]; } };
const outline = (e: Edit, W: number, H: number, r: Rect): Path2D | null => {
  if (e.shape === "none") return null; const p = new Path2D(), { x, y, w, h } = r, m = Math.min(w, h), cx = x + w / 2, cy = y + h / 2;
  if (e.shape === "free") { const v = view(e, W, H); e.free.forEach((q, i) => { const o = at(v, q); i ? p.lineTo(o.x, o.y) : p.moveTo(o.x, o.y); }); p.closePath(); if (e.free.length < 3) return null; }
  else if (e.shape === "round") p.roundRect(x, y, w, h, m * 0.18);
  else if (e.shape === "circle") p.arc(cx, cy, m / 2, 0, 7);
  else if (e.shape === "heart") { const s = m / 2; p.moveTo(cx, cy + s * 0.95); p.bezierCurveTo(cx - s * 1.5, cy - s * 0.1, cx - s * 0.85, cy - s * 1.15, cx, cy - s * 0.45); p.bezierCurveTo(cx + s * 0.85, cy - s * 1.15, cx + s * 1.5, cy - s * 0.1, cx, cy + s * 0.95); p.closePath(); }
  else { for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5, q = (i % 2 ? 0.24 : 0.5) * m, X = cx + Math.cos(a) * q, Y = cy + Math.sin(a) * q; i ? p.lineTo(X, Y) : p.moveTo(X, Y); } p.closePath(); }
  return p;
};
// src: the picture or a frame, any size; W×H: the size the layers were made for; r: the part to show, in pixels of the turned
// picture; k: canvas pixels per one of those.
export function draw(g: Ctx, src: Src, W: number, H: number, e: Edit, r: Rect, k: number, o: { cut?: boolean; hide?: number } = {}) {
  const w = g.canvas.width, h = g.canvas.height, look = new DOMMatrix([k, 0, 0, k, -r.x * k, -r.y * k]), m = look.multiply(view(e, W, H)), sticker = !!o.cut && (e.shape !== "none" || e.edge);
  const pic = plain(e.look) ? src : tint(src, W, H, Math.min(1, k), e.look);
  const base = sticker ? sheet("cut", w, h) : g; if (!sticker) { g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, w, h); }
  base.setTransform(m); base.imageSmoothingQuality = "high"; base.drawImage(pic, 0, 0, W, H);
  const hidden = e.layers.filter((l): l is Stroke => l.kind === "draw" && l.pen === "blur");
  if (hidden.length) {
    // Squares so coarse that no letter survives them, made from the picture itself.
    const cell = Math.max(W, H) / 46, a = Math.max(1, Math.round(W / cell)), b = Math.max(1, Math.round(H / cell)), half = sheet("half", Math.max(1, Math.min(W, a * 8)), Math.max(1, Math.min(H, b * 8))); half.imageSmoothingQuality = "high"; half.drawImage(pic, 0, 0, half.canvas.width, half.canvas.height);
    const tiny = sheet("tiny", a, b); tiny.imageSmoothingQuality = "high"; tiny.drawImage(half.canvas, 0, 0, a, b);
    const mask = sheet("mask", w, h); mask.setTransform(m); mask.strokeStyle = "#000"; for (const s of hidden) path(mask, s);
    mask.globalCompositeOperation = "source-in"; mask.imageSmoothingEnabled = false; mask.drawImage(tiny.canvas, 0, 0, W, H); mask.imageSmoothingEnabled = true;
    base.setTransform(1, 0, 0, 1, 0, 0); base.drawImage(mask.canvas, 0, 0); base.setTransform(m);
  }
  if (sticker) {
    // Cut out along the shape, with a white rim if wanted: the same silhouette in white, moved a little in every direction.
    const p = outline(e, W, H, cropPx(e, W, H)); if (p) { base.setTransform(look); base.globalCompositeOperation = "destination-in"; base.fill(p); base.globalCompositeOperation = "source-over"; }
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, w, h);
    if (e.edge) { const c = cropPx(e, W, H), q = Math.max(2, Math.min(c.w, c.h) * k * 0.028), white = sheet("white", w, h); white.drawImage(base.canvas, 0, 0); white.globalCompositeOperation = "source-in"; white.fillStyle = "#fff"; white.fillRect(0, 0, w, h); for (let i = 0; i < 28; i++) g.drawImage(white.canvas, Math.cos((i / 28) * Math.PI * 2) * q, Math.sin((i / 28) * Math.PI * 2) * q); }
    g.drawImage(base.canvas, 0, 0);
  }
  for (const l of e.layers) {
    if (l.id === o.hide || (l.kind === "draw" && l.pen === "blur")) continue;
    if (l.kind === "draw") { g.setTransform(m); stroke(g, l); continue; }
    g.setTransform(m.multiply(local(l))); if (l.kind === "text") write(g, l); else { const b = boxOf(l); g.imageSmoothingQuality = "high"; g.drawImage(l.img, -b.w / 2, -b.h / 2, b.w, b.h); }
  }
  g.setTransform(1, 0, 0, 1, 0, 0);
}
// Which word or sticker lies at this place of the base? The topmost; small ones get a little room around them.
export function hit(e: Edit, p: Pt, slack: number): Text | Pic | null {
  for (const l of [...e.layers].reverse()) { if (l.kind === "draw") continue; const q = at(local(l).inverse(), p), b = boxOf(l); if (Math.abs(q.x) <= b.w / 2 + slack && Math.abs(q.y) <= b.h / 2 + slack) return l; }
  return null;
}

// ---------- pictures to put on top ----------
// Kept as a canvas of at most 512 pixels: an SVG would otherwise be drawn anew for every frame of a film.
const pics = new Map<string, Promise<HTMLCanvasElement>>();
export function loadPic(src: string): Promise<HTMLCanvasElement> {
  let p = pics.get(src); if (p) return p;
  p = (async () => {
    const r = await fetch(src); if (!r.ok) throw new Error("picture"); let b = await r.blob();
    // Without a size of their own, Firefox doesn't draw these.
    if (/svg/.test(b.type)) b = new Blob([(await b.text()).replace("<svg", '<svg width="512" height="512"')], { type: "image/svg+xml" });
    const u = URL.createObjectURL(b), i = new Image(); i.src = u; try { await i.decode(); } finally { setTimeout(() => URL.revokeObjectURL(u), 1000); }
    const k = Math.min(1, 512 / Math.max(i.naturalWidth, i.naturalHeight)), c = document.createElement("canvas"); c.width = Math.max(1, Math.round(i.naturalWidth * k)); c.height = Math.max(1, Math.round(i.naturalHeight * k)); c.getContext("2d")!.drawImage(i, 0, 0, c.width, c.height); return c;
  })(); pics.set(src, p); p.catch(() => pics.delete(src)); if (pics.size > 80) pics.delete(pics.keys().next().value!); return p;
}
// An emoji as a picture of the chosen set; with "this device's", its letter.
export async function emojiPic(e: string): Promise<HTMLCanvasElement> {
  const set = useEmoji.getState().set; for (const s of set === "own" ? [] : [set, "flat" as const]) try { return await loadPic(emojiSrc(e, s)); } catch { /* not in this set */ }
  const c = document.createElement("canvas"); c.width = c.height = 320; const g = c.getContext("2d")!; g.font = "240px sans-serif"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(e, 160, 172); return c;
}
