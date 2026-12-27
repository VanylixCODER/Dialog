// The same themes as the classic app, from the same storage, so both look alike on one device.
// Palettes are in styles/themes.css (copied token for token from public/css/style.css).
export type Tokens = { name?: string; primary: string; secondary: string; bg: string; online: string; dnd: string; offline: string; alpha: number; blur: number; font: string; bgImage: string; border: string; radius: number;
  /* only this client reads these; the classic app ignores them */ text?: string; mine?: string; bubble?: Bubble; pattern?: Pattern; wash?: Wash; glow?: number; dim?: number };
export const BUBBLES = ["soft", "round", "sharp", "outline"] as const, PATTERNS = ["none", "dots", "grid", "lines", "rain"] as const, WASHES = ["none", "corner", "sweep", "aurora"] as const;
export type Bubble = (typeof BUBBLES)[number]; export type Pattern = (typeof PATTERNS)[number]; export type Wash = (typeof WASHES)[number];
export const THEMES = [
  { key: "matrix", name: "th_matrix", swatch: ["#000000", "#00ff5a", "#88ffaa"] },
  { key: "mono", name: "th_mono", swatch: ["#000000", "#ffffff", "#71717a"] },
  { key: "flashbang", name: "th_flashbang", swatch: ["#ffffff", "#16a34a", "#12151b"] },
  { key: "aero", name: "th_aero", swatch: ["#ece9d8", "#245edb", "#3c9a3c"] },
] as const;
export const DEF: Tokens = { primary: "#00ff5a", secondary: "#3df58a", bg: "#000604", online: "#3fb950", dnd: "#ff5252", offline: "#6e7681", alpha: 0.92, blur: 0, font: "", bgImage: "", border: "", radius: 1 };

export function rgb(hex: string): [number, number, number] {
  hex = String(hex || "").trim().replace("#", "");
  if (hex.length === 3) hex = [...hex].map((c) => c + c).join("");
  const n = parseInt(hex, 16);
  return /^[0-9a-f]{6}$/i.test(hex) ? [(n >> 16) & 255, (n >> 8) & 255, n & 255] : [0, 255, 90];
}
export function shade(hex: string, pct: number) {
  const f = pct / 100;
  return `rgb(${rgb(hex).map((c) => Math.max(0, Math.min(255, Math.round(f < 0 ? c * (1 + f) : c + (255 - c) * f)))).join(", ")})`;
}
const color = (c: string, d: string) => (/^#[0-9a-f]{3,8}$/i.test(c || "") ? c : d);
// Other people's themes are data: every value is a checked colour or a number before it is CSS.
function userCss(tk: Partial<Tokens>) {
  const t = { ...DEF, ...tk };
  for (const k of ["primary", "secondary", "bg", "online", "dnd", "offline"] as const) t[k] = color(t[k], DEF[k]);
  const p = rgb(t.primary).join(", "), b = rgb(t.bg), lum = (0.2126 * b[0] + 0.7152 * b[1] + 0.0722 * b[2]) / 255, light = lum > 0.55, d = light ? -1 : 1;
  const bc = rgb(color(t.border, t.primary)).join(", "), rk = Math.max(0, Math.min(2, Number(t.radius ?? 1) || 0));
  const alpha = Math.max(0.25, Math.min(1, Number(t.alpha) || 1)), blur = Math.max(0, Math.min(40, Number(t.blur) || 0));
  const font = String(t.font || "").replace(/[^\w \-]/g, "").trim();
  const img = /^(https:\/\/|data:image\/(png|jpe?g|webp|gif|avif);base64,|\/uploads\/|\/src\/)[^\s"'()\\<>]+$/i.test(String(t.bgImage || "")) ? t.bgImage : "";
  const text = color(t.text || "", ""), mine = color(t.mine || "", ""), ink = (c: string) => (lumOf(rgb(c)) > 0.42 ? "#0a1512" : "#ffffff"), glow = Math.max(0, Math.min(1, Number(t.glow) || 0)), dim = Math.max(0, Math.min(0.95, Number(t.dim ?? 0.55)));
  const s = rgb(t.secondary).join(", "), pat = patternCss(t.pattern, p), wash = washCss(t.wash, p, s);
  const size = [...Array(t.pattern === "grid" ? 2 : 1).fill({ dots: "22px 22px", grid: "34px 34px", rain: "26px 120px" }[t.pattern as "dots"] || "auto"), ...Array(!wash ? 0 : t.wash === "aurora" ? 3 : 1).fill("cover")].join(", ");
  const bub = { soft: "", round: "--bub:calc(26px * var(--rk));--bub-in:calc(14px * var(--rk));", sharp: "--bub:calc(5px * var(--rk));--bub-in:0px;", outline: "" }[t.bubble || "soft"] ?? "";
  return `body[data-theme="user"]{--rk:${rk};--rc:min(1, calc(${rk} * 3));--primary-rgb:${p};
  --accent-100:${light ? shade(t.primary, -55) : shade(t.primary, 72)};--accent-200:${light ? shade(t.primary, -40) : shade(t.primary, 46)};--accent-300:${light ? shade(t.primary, -25) : shade(t.primary, 22)};
  --accent-400:${t.primary};--accent-500:${shade(t.primary, -26)};--accent-600:${shade(t.primary, -46)};
  --text:${text || (light ? "#22262e" : shade(t.primary, 34))};--text-strong:${text ? shade(text, light ? -35 : 45) : light ? "#0f1218" : shade(t.primary, 74)};--text-dim:${text ? `color-mix(in srgb, ${text} 68%, ${t.bg})` : light ? "#6b7280" : shade(t.primary, -18)};
  --secondary-rgb:${rgb(t.secondary).join(", ")};--accent-secondary:${t.secondary};
  --bg-0:${shade(t.bg, light ? -8 : -34)};--bg-1:${t.bg};--bg-2:${shade(t.bg, d * 6)};--bg-3:${light ? shade(t.bg, -12) : `color-mix(in srgb, ${shade(t.bg, 7)} 92%, ${t.primary})`};--bg-4:${light ? shade(t.bg, -20) : `color-mix(in srgb, ${shade(t.bg, 12)} 88%, ${t.primary})`};
  --border-1:rgba(${bc},.22);--border-2:rgba(${bc},.38);--border-3:rgba(${bc},.6);
  --st-online:${t.online};--st-dnd:${t.dnd};--st-offline:${t.offline};
  ${alpha < 1 || blur ? `--panel:rgba(${b.join(",")},${alpha});--panel-blur:${blur ? `blur(${blur}px) saturate(130%)` : "none"};` : ""}
  ${font ? `--font-ui:"${font}", "Noto Sans Armenian", ui-sans-serif, system-ui, sans-serif;` : ""}${img ? `--wallpaper:url("${img}");` : pat || wash ? `--wallpaper:${[pat, wash].filter(Boolean).join(", ")};` : ""}
  --veil:rgba(${b.join(",")},${img ? dim : pat || wash ? 0 : 0.55});${pat ? `--wp-size:${size};--wp-rep:repeat;` : ""}
  ${mine ? `--mine:${mine};--mine-fg:${ink(mine)};--mine-dim:color-mix(in srgb, ${ink(mine)} 66%, transparent);` : ""}${bub}--glow:${glow};
  ${wash ? `background:${wash}, ${t.bg};` : ""}}
  ${t.bubble === "outline" ? `body[data-theme="user"]{--theirs:var(--bg-1);--theirs-b:var(--border-2);${mine ? `--mine-b:${mine};--mine:color-mix(in srgb, ${mine} 14%, ${t.bg});--mine-fg:var(--text-strong);--mine-dim:var(--text-dim);` : "--mine-b:var(--accent-400);--mine:var(--bg-1);"}}` : ""}
  ${glow ? `body[data-theme="user"] :is(.btn.primary,.ib.send,.sw[data-on],.dock-ind,.badge:not(.quiet)){box-shadow:0 0 calc(26px * var(--glow)) rgba(${p}, calc(.75 * var(--glow)))}body[data-theme="user"] :is(h1,h2,.chat-who b){text-shadow:0 0 calc(18px * var(--glow)) rgba(${p}, calc(.6 * var(--glow)))}` : ""}`;
}
export const patternCss = (k: Pattern | undefined, p: string) => ({ dots: `radial-gradient(circle, rgba(${p},.22) 1.4px, transparent 1.6px)`, grid: `linear-gradient(rgba(${p},.1) 1px, transparent 1px), linear-gradient(90deg, rgba(${p},.1) 1px, transparent 1px)`, lines: `repeating-linear-gradient(-45deg, rgba(${p},.075) 0 2px, transparent 2px 14px)`, rain: `linear-gradient(transparent 30%, rgba(${p},.2) 78%, transparent 79%)` } as Record<string, string>)[k || ""] || "";
export const washCss = (k: Wash | undefined, p: string, s: string) => ({ corner: `radial-gradient(120% 90% at 100% 0%, rgba(${p},.3), transparent 60%)`, sweep: `linear-gradient(150deg, rgba(${p},.26), transparent 45%, rgba(${s},.24))`, aurora: `radial-gradient(70% 60% at 15% 10%, rgba(${p},.3), transparent 70%), radial-gradient(60% 60% at 90% 30%, rgba(${s},.28), transparent 70%), radial-gradient(80% 50% at 50% 110%, rgba(${p},.22), transparent 70%)` } as Record<string, string>)[k || ""] || "";
function el<K extends keyof HTMLElementTagNameMap>(tag: K, id: string) {
  let e = document.getElementById(id) as HTMLElementTagNameMap[K] | null;
  if (!e) { e = document.createElement(tag); e.id = id; document.head.appendChild(e); }
  return e;
}
export const lumOf = ([r, g, b]: number[]) => { const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
// Colours that sit ON the accent and the badge, worked out from whatever palette is live.
function derive() {
  const cs = getComputedStyle(document.body), root = document.documentElement.style;
  const nums = (s: string) => (s.trim().startsWith("#") ? rgb(s) : (s.match(/\d+/g) || []).slice(0, 3).map(Number));
  const p = nums(cs.getPropertyValue("--primary-rgb"));
  root.setProperty("--on-accent", lumOf(p) > 0.42 ? "#0a1512" : "#ffffff");
  const b = nums(cs.getPropertyValue("--secondary-rgb") || cs.getPropertyValue("--accent-300"));
  root.setProperty("--badge-bg", `rgb(${b.join(", ")})`);
  root.setProperty("--badge-fg", Math.min(...b) >= 225 ? "var(--danger)" : lumOf(b) > 0.55 ? "#0a1512" : "#ffffff");
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", cs.getPropertyValue("--bg-0").trim() || "#000000");
}
export const currentTheme = () => document.body.dataset.theme || "matrix";
export function userTokens(): Partial<Tokens> | null { try { return JSON.parse(localStorage.getItem("dialog_user_theme") || "null"); } catch { return null; } }

export function applyTheme(key: string, tokens?: Partial<Tokens> | null, animate = false) {
  const swap = () => {
    if (key === "user" && tokens) {
      el("style", "user-theme").textContent = userCss(tokens);
      const font = String(tokens.font || "").replace(/[^\w \-]/g, "").trim();
      if (font) { const l = el("link", "user-theme-font"); l.rel = "stylesheet"; l.href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(font).replace(/%20/g, "+")}:wght@400;500;600;700&display=swap`; }
      localStorage.setItem("dialog_user_theme", JSON.stringify(tokens));
    } else if (!THEMES.some((x) => x.key === key)) key = "matrix";
    document.body.dataset.theme = key; localStorage.setItem("dialog_theme", key); derive();
  };
  if (animate && document.startViewTransition && !motionOff()) document.startViewTransition(swap); else swap();
}
// The sign-in page is always dressed in one of the four built-in themes. Whoever uses one of them sees it
// there too, and changing it there changes it. A theme of one's own stays with the account: signed out,
// the page shows the one picked for it (or Matrix), and the own theme is back after signing in.
const own = () => localStorage.getItem("dialog_theme") || "matrix"; let door = false;
export function doorTheme(pick?: string) {
  door = true; const custom = own() === "user";
  if (pick && !custom) return applyTheme(pick, null, true);
  if (pick) localStorage.setItem("dialog_login_theme", pick);
  const k = custom ? localStorage.getItem("dialog_login_theme") || "" : own(), to = THEMES.some((x) => x.key === k) ? k : "matrix", swap = () => { document.body.dataset.theme = to; derive(); };
  if (pick && document.startViewTransition && !motionOff()) document.startViewTransition(swap); else swap();
}
export function leaveDoor() { door = false; const k = own(); if (currentTheme() !== k) applyTheme(k, k === "user" ? userTokens() : null); }

// Size, avatar shape, motion: per-device preferences shared with the classic app.
export function applyDisplay() {
  const z = parseFloat(localStorage.getItem("dialog_ui_scale") || ""), zf = Number.isFinite(z) ? Math.min(2, Math.max(0.8, z)) : autoScale();
  document.documentElement.style.setProperty("zoom", String(zf)); document.documentElement.style.setProperty("--zf", String(zf));
  const s = localStorage.getItem("dialog_ava_shape") || "theme";
  for (const k of ["circle", "rounded", "square"]) document.body.classList.toggle("ava-" + k, s === k);
  document.body.classList.toggle("still", motionOff()); document.body.classList.toggle("dense", localStorage.getItem("dialog_beta_dense") === "1");
  document.body.style.setProperty("--msg", String(textSize()));
}
export const textSize = () => { const v = parseFloat(localStorage.getItem("dialog_beta_text") || ""); return Number.isFinite(v) ? Math.min(1.5, Math.max(0.85, v)) : 1; };
const reduce = matchMedia("(prefers-reduced-motion: reduce)");
export const motionOff = () => reduce.matches || localStorage.getItem("dialog_beta_motion") === "0";
// Nobody chose a size: big windows (1440p, 4K) get a bigger interface instead of more empty space.
// A phone, also turned on its side: then it is wide, but low. The same rule is in the styles.
export const PHONE = "(max-width: 760px), (max-width: 1000px) and (max-height: 500px) and (pointer: coarse)", isPhone = () => matchMedia(PHONE).matches;
export const autoScale = () => Math.round(Math.max(1, Math.min(2, innerWidth / 1920, innerHeight / 1000)) * 20) / 20;
addEventListener("resize", () => { if (!localStorage.getItem("dialog_ui_scale") && autoScale() !== zoom()) { applyDisplay(); dispatchEvent(new Event("resize")); } });
// Engines before Chrome 128 (older installed Dialog apps) give element positions without the interface
// size in them, newer ones with it. Bring the old ones in line, or everything placed by hand drifts away.
export function alignRects(w: Window & typeof globalThis = window) {
  const d = w.document, el = d.body.appendChild(d.createElement("div")); el.style.cssText = "position:absolute;width:10px;zoom:2";
  const old = el.getBoundingClientRect().width < 15; el.remove(); if (!old) return;
  const raw = w.Element.prototype.getBoundingClientRect;
  w.Element.prototype.getBoundingClientRect = function () { const r = raw.call(this), z = zoom(); return z === 1 ? r : new DOMRect(r.x * z, r.y * z, r.width * z, r.height * z); };
}
alignRects();
export const zoom = () => parseFloat(document.documentElement.style.getPropertyValue("--zf")) || 1;

export function wallpaperFor(room: string): string {
  const ok = (v: unknown): v is string => typeof v === "string" && /^data:image\/[\w.+-]+;base64,/.test(v);
  try { const per = JSON.parse(localStorage.getItem("dialog_bg_per_chat") || "{}")[room]; if (ok(per)) return per; } catch { /* none */ }
  const g = localStorage.getItem("dialog_bg_global"); if (ok(g)) return g;
  const th = currentTheme();
  const u = th === "user" ? userTokens() : null;
  if (u && (u.bgImage || u.pattern || u.wash)) return "";      // the theme brings its own (--wallpaper)
  return th === "aero" ? "" : th === "matrix" || th === "flashbang" ? "" : "/src/DefaultBG.png";
}
{ const k = localStorage.getItem("dialog_theme") || "matrix"; applyTheme(k, k === "user" ? userTokens() : null); applyDisplay(); }
// Changed in the other client or tab → follow along.
addEventListener("storage", (e) => { if (e.key === "dialog_theme" || e.key === "dialog_user_theme") { const k = localStorage.getItem("dialog_theme") || "matrix"; if (door) doorTheme(); else applyTheme(k, k === "user" ? userTokens() : null); } if (/^dialog_(ui_scale|ava_shape|beta_(text|dense|motion))$/.test(e.key || "")) applyDisplay(); });

// ---------- Theme Studio ----------
const hex = (n: number[]) => "#" + n.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("");
export const hsl = (h: number, s: number, l: number) => { const a = s * Math.min(l, 1 - l), f = (n: number) => { const k = (n + h / 30) % 12; return 255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))); }; return hex([f(0), f(8), f(4)]); };
export const contrast = (a: string, b: string) => { const x = lumOf(rgb(a)), y = lumOf(rgb(b)); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const isLight = (c: string) => { const b = rgb(c); return (0.2126 * b[0] + 0.7152 * b[1] + 0.0722 * b[2]) / 255 > 0.55; };
// The text colour a theme really ends up with (see userCss).
export const inkOf = (t: Partial<Tokens>) => { if (t.text) return t.text; const x = { ...DEF, ...t }; return isLight(x.bg) ? "#22262e" : hex((shade(x.primary, 34).match(/\d+/g) || []).map(Number)); };
export const readableInk = (bg: string) => (isLight(bg) ? "#1c2027" : "#e8ebee");
const any = <T,>(l: readonly T[]) => l[Math.floor(Math.random() * l.length)];
export function surprise(): Partial<Tokens> {
  const h = Math.random() * 360, dark = Math.random() < 0.75, h2 = (h + any([28, 40, 150, 180, 210])) % 360, s = 0.55 + Math.random() * 0.4;
  const bg = dark ? hsl(h + any([0, 0, 20]), 0.12 + Math.random() * 0.3, 0.045 + Math.random() * 0.05) : hsl(h, 0.25, 0.95), primary = hsl(h, s, dark ? 0.62 : 0.42);
  return { primary, secondary: hsl(h2, s, dark ? 0.65 : 0.45), bg, border: primary, text: dark ? hsl(h, 0.2, 0.86) : hsl(h, 0.25, 0.16), mine: dark ? hsl(h, s * 0.7, 0.24) : hsl(h, s, 0.45), radius: any([0, 0.6, 1, 1.4, 1.8]), alpha: any([0.8, 0.9, 1]), blur: any([0, 0, 9]), glow: dark ? any([0, 0, 0.3, 0.6]) : 0, bubble: any(BUBBLES), pattern: any(PATTERNS), wash: any(WASHES), font: any(["", "Inter", "Poppins", "Nunito", "Space Grotesk"]), bgImage: "" };
}
// Colours out of a picture: its darkest common tone becomes the background, its liveliest the accents.
export async function fromPicture(f: Blob): Promise<Partial<Tokens>> {
  const b = await createImageBitmap(f), c = document.createElement("canvas"); c.width = c.height = 56; const x = c.getContext("2d", { willReadFrequently: true })!; x.drawImage(b, 0, 0, 56, 56);
  const d = x.getImageData(0, 0, 56, 56).data, bins = new Map<number, { n: number; r: number; g: number; b: number }>(); let lum = 0;
  for (let i = 0; i < d.length; i += 4) { const [r, g, bl] = [d[i], d[i + 1], d[i + 2]], k = ((r >> 5) << 6) | ((g >> 5) << 3) | (bl >> 5), o = bins.get(k) || { n: 0, r: 0, g: 0, b: 0 }; o.n++; o.r += r; o.g += g; o.b += bl; bins.set(k, o); lum += (0.2126 * r + 0.7152 * g + 0.0722 * bl) / 255; }
  const list = [...bins.values()].map((o) => { const v = [o.r / o.n, o.g / o.n, o.b / o.n], mx = Math.max(...v), mn = Math.min(...v), l = (mx + mn) / 510, sat = mx === mn ? 0 : (mx - mn) / 255 / (1 - Math.abs(2 * l - 1) || 1), h = mx === mn ? 0 : (mx === v[0] ? ((v[1] - v[2]) / (mx - mn) + 6) % 6 : mx === v[1] ? (v[2] - v[0]) / (mx - mn) + 2 : (v[0] - v[1]) / (mx - mn) + 4) * 60; return { n: o.n, h, s: Math.min(1, sat), l }; });
  const dark = lum / (56 * 56) < 0.6, live = [...list].sort((a, z) => z.s * Math.sqrt(z.n) * (1 - Math.abs(z.l - 0.55)) - a.s * Math.sqrt(a.n) * (1 - Math.abs(a.l - 0.55))), one = live[0], two = live.find((o) => Math.min(Math.abs(o.h - one.h), 360 - Math.abs(o.h - one.h)) > 35) || { ...one, h: one.h + 40 }, base = [...list].sort((a, z) => z.n - a.n)[0];
  const S = (v: number) => Math.max(0.45, Math.min(0.95, v));
  const primary = hsl(one.h, S(one.s), dark ? 0.62 : 0.42);
  return { primary, secondary: hsl(two.h % 360, S(two.s), dark ? 0.66 : 0.45), bg: dark ? hsl(base.h, Math.min(0.45, base.s), 0.07) : hsl(base.h, Math.min(0.3, base.s), 0.95), border: primary, text: dark ? hsl(one.h, 0.18, 0.88) : hsl(base.h, 0.2, 0.15), mine: hsl(one.h, S(one.s) * 0.7, dark ? 0.26 : 0.42) };
}
const P = (name: string, t: Partial<Tokens>) => ({ name, t });
export const PRESETS = [
  P("Digital rain", { primary: "#00ff5a", secondary: "#3df58a", bg: "#000604", pattern: "rain", glow: 0.4 }), P("Ocean", { primary: "#38bdf8", secondary: "#818cf8", bg: "#0b1220", radius: 1.4, font: "Inter", wash: "aurora", text: "#d5e6f5", mine: "#155e85" }),
  P("Sunset", { primary: "#fb7185", secondary: "#f59e0b", bg: "#1a0f14", radius: 1.2, font: "Poppins", wash: "sweep", text: "#f6dfe0", mine: "#7a2f42" }), P("Paper", { primary: "#2563eb", secondary: "#0ea5e9", bg: "#f7f7f5", radius: 0.8, font: "Inter", mine: "#2563eb", pattern: "dots" }),
  P("Terminal", { primary: "#e5e5e5", secondary: "#a3a3a3", bg: "#0a0a0a", radius: 0, font: "JetBrains Mono", bubble: "outline" }), P("Neon", { primary: "#ff2bd6", secondary: "#22e6ff", bg: "#0a0614", radius: 1.3, font: "Space Grotesk", glow: 0.9, pattern: "grid", wash: "corner", text: "#f1def5", mine: "#7a1470" }),
  P("Forest", { primary: "#86c06c", secondary: "#d9b45b", bg: "#0d1510", radius: 1.1, font: "Nunito", text: "#d9e4d2", mine: "#33552c", wash: "corner" }), P("Coffee", { primary: "#a8662f", secondary: "#c99a5b", bg: "#f5ede1", radius: 1, font: "Nunito", text: "#3b2a1c", mine: "#a8662f", pattern: "lines" }),
  P("Lilac", { primary: "#8b5cf6", secondary: "#ec4899", bg: "#f6f2fd", radius: 1.7, font: "Poppins", bubble: "round", mine: "#8b5cf6", wash: "aurora" }), P("Ember", { primary: "#ff7a1a", secondary: "#ffd166", bg: "#120c08", radius: 0.5, font: "Inter", glow: 0.5, text: "#f2e2d3", mine: "#7a3a10", bubble: "sharp" }),
].map((x) => ({ ...x, t: { ...DEF, ...x.t, border: x.t.primary! } }));
// A theme as text to paste to a friend (without a picture uploaded from a device).
export const themeCode = (t: Partial<Tokens>) => "dialog-theme:" + btoa(unescape(encodeURIComponent(JSON.stringify({ ...t, bgImage: /^https:|^\/uploads\//.test(t.bgImage || "") ? t.bgImage : "" }))));
export function readCode(s: string): Partial<Tokens> | null { try { const t = JSON.parse(decodeURIComponent(escape(atob(s.trim().replace(/^dialog-theme:/, ""))))); return t && typeof t === "object" && rgb(t.primary) && /^#/.test(t.bg) ? t : null; } catch { return null; } }
