// The same themes as the classic app, from the same storage, so both look alike on one device.
// Palettes are in styles/themes.css (copied token for token from public/css/style.css).
export type Tokens = { name?: string; primary: string; secondary: string; bg: string; online: string; dnd: string; offline: string; alpha: number; blur: number; font: string; bgImage: string; border: string; radius: number };
export const THEMES = [
  { key: "matrix", name: "th_matrix", swatch: ["#000000", "#00ff5a", "#88ffaa"] },
  { key: "mono", name: "th_mono", swatch: ["#000000", "#ffffff", "#71717a"] },
  { key: "flashbang", name: "th_flashbang", swatch: ["#ffffff", "#16a34a", "#12151b"] },
  { key: "aero", name: "th_aero", swatch: ["#e9efdf", "#4e9128", "#1f8a82"] },
] as const;
const DEF: Tokens = { primary: "#00ff5a", secondary: "#3df58a", bg: "#000604", online: "#3fb950", dnd: "#ff5252", offline: "#6e7681", alpha: 0.92, blur: 0, font: "", bgImage: "", border: "", radius: 1 };

function rgb(hex: string): [number, number, number] {
  hex = String(hex || "").trim().replace("#", "");
  if (hex.length === 3) hex = [...hex].map((c) => c + c).join("");
  const n = parseInt(hex, 16);
  return /^[0-9a-f]{6}$/i.test(hex) ? [(n >> 16) & 255, (n >> 8) & 255, n & 255] : [0, 255, 90];
}
function shade(hex: string, pct: number) {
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
  return `body[data-theme="user"]{--rk:${rk};--rc:min(1, calc(${rk} * 3));--primary-rgb:${p};
  --accent-100:${light ? shade(t.primary, -55) : shade(t.primary, 72)};--accent-200:${light ? shade(t.primary, -40) : shade(t.primary, 46)};--accent-300:${light ? shade(t.primary, -25) : shade(t.primary, 22)};
  --accent-400:${t.primary};--accent-500:${shade(t.primary, -26)};--accent-600:${shade(t.primary, -46)};
  --text:${light ? "#22262e" : shade(t.primary, 34)};--text-strong:${light ? "#0f1218" : shade(t.primary, 74)};--text-dim:${light ? "#6b7280" : shade(t.primary, -18)};
  --secondary-rgb:${rgb(t.secondary).join(", ")};--accent-secondary:${t.secondary};
  --bg-0:${shade(t.bg, light ? -8 : -34)};--bg-1:${t.bg};--bg-2:${shade(t.bg, d * 6)};--bg-3:${shade(t.bg, d * 12)};--bg-4:${shade(t.bg, d * 20)};
  --border-1:rgba(${bc},.22);--border-2:rgba(${bc},.38);--border-3:rgba(${bc},.6);
  --st-online:${t.online};--st-dnd:${t.dnd};--st-offline:${t.offline};
  ${alpha < 1 || blur ? `--panel:rgba(${b.join(",")},${alpha});--panel-blur:${blur ? `blur(${blur}px) saturate(130%)` : "none"};` : ""}
  ${font ? `--font-ui:"${font}", ui-sans-serif, system-ui, sans-serif;` : ""}${img ? `--wallpaper:url("${img}");` : ""}}`;
}
function el<K extends keyof HTMLElementTagNameMap>(tag: K, id: string) {
  let e = document.getElementById(id) as HTMLElementTagNameMap[K] | null;
  if (!e) { e = document.createElement(tag); e.id = id; document.head.appendChild(e); }
  return e;
}
const lumOf = ([r, g, b]: number[]) => { const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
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
// Size, avatar shape, motion: per-device preferences shared with the classic app.
export function applyDisplay() {
  const z = parseFloat(localStorage.getItem("dialog_ui_scale") || ""), zf = Number.isFinite(z) ? Math.min(2, Math.max(0.8, z)) : autoScale();
  document.documentElement.style.setProperty("zoom", String(zf)); document.documentElement.style.setProperty("--zf", String(zf));
  const s = localStorage.getItem("dialog_ava_shape") || "theme";
  for (const k of ["circle", "rounded", "square"]) document.body.classList.toggle("ava-" + k, s === k);
  document.body.classList.toggle("still", motionOff());
}
const reduce = matchMedia("(prefers-reduced-motion: reduce)");
export const motionOff = () => reduce.matches || localStorage.getItem("dialog_beta_motion") === "0";
// Nobody chose a size: big windows (1440p, 4K) get a bigger interface instead of more empty space.
export const autoScale = () => Math.round(Math.max(1, Math.min(2, innerWidth / 1920, innerHeight / 1000)) * 20) / 20;
addEventListener("resize", () => { if (!localStorage.getItem("dialog_ui_scale") && autoScale() !== zoom()) { applyDisplay(); dispatchEvent(new Event("resize")); } });
export const zoom = () => parseFloat(document.documentElement.style.getPropertyValue("--zf")) || 1;

export function wallpaperFor(room: string): string {
  const ok = (v: unknown): v is string => typeof v === "string" && /^data:image\/[\w.+-]+;base64,/.test(v);
  try { const per = JSON.parse(localStorage.getItem("dialog_bg_per_chat") || "{}")[room]; if (ok(per)) return per; } catch { /* none */ }
  const g = localStorage.getItem("dialog_bg_global"); if (ok(g)) return g;
  const th = currentTheme();
  if (th === "user" && userTokens()?.bgImage) return "";      // the theme brings its own (--wallpaper)
  return th === "aero" ? "/src/aerobg.png" : th === "matrix" || th === "flashbang" ? "" : "/src/DefaultBG.png";
}
{ const k = localStorage.getItem("dialog_theme") || "matrix"; applyTheme(k, k === "user" ? userTokens() : null); applyDisplay(); }
// Changed in the other client or tab → follow along.
addEventListener("storage", (e) => { if (e.key === "dialog_theme" || e.key === "dialog_user_theme") { const k = localStorage.getItem("dialog_theme") || "matrix"; applyTheme(k, k === "user" ? userTokens() : null); } if (e.key === "dialog_ui_scale" || e.key === "dialog_ava_shape") applyDisplay(); });
