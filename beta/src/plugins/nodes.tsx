// Draws what a plugin describes: only the building blocks below, with checked values. A plugin never gets to write HTML.
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { Bell, Bookmark, Bot, Calendar, Camera, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, CircleHelp, Clock, Cloud, Code, Copy, Dices, Download, EyeOff, Eye, FileText, Flag, Folder, Gamepad2, Globe, Hash, Heart, House, Image, Info, Keyboard, Languages, Link2, List, Lock, Map, MessageCircle, Mic, MicOff, Minus, Moon, Music, Pause, Pencil, Phone, Pin, Play, Plus, Power, Puzzle, RefreshCw, Search, Send, Settings, Shield, SkipBack, SkipForward, Sparkles, Square, Star, Sun, Target, Timer, Trash2, Trophy, User, Users, Video, Volume2, X, Zap } from "lucide-react";
import { emo } from "../lib/emoji";
import { useT } from "../lib/i18n";
import { cx } from "../ui/ui";
import { Switch } from "../bencho/Switch";
import type { Fn, Node } from "./hooks";

const ICONS = { bell: Bell, bookmark: Bookmark, bot: Bot, calendar: Calendar, camera: Camera, check: Check, down: ChevronDown, left: ChevronLeft, right: ChevronRight, up: ChevronUp, help: CircleHelp, clock: Clock, cloud: Cloud, code: Code, copy: Copy, dice: Dices, download: Download, hide: EyeOff, eye: Eye, file: FileText, flag: Flag, folder: Folder, game: Gamepad2, globe: Globe, hash: Hash, heart: Heart, home: House, image: Image, info: Info, keyboard: Keyboard, language: Languages, link: Link2, list: List, lock: Lock, map: Map, chat: MessageCircle, mic: Mic, "mic-off": MicOff, minus: Minus, moon: Moon, music: Music, pause: Pause, edit: Pencil, phone: Phone, pin: Pin, play: Play, plus: Plus, power: Power, puzzle: Puzzle, refresh: RefreshCw, search: Search, send: Send, settings: Settings, shield: Shield, back: SkipBack, next: SkipForward, sparkles: Sparkles, stop: Square, star: Star, sun: Sun, target: Target, timer: Timer, trash: Trash2, trophy: Trophy, user: User, users: Users, video: Video, sound: Volume2, close: X, zap: Zap };
export function Ic({ name, size = 17 }: { name: unknown; size?: number }): ReactNode { const I = ICONS[name as keyof typeof ICONS]; return I ? <I size={size} /> : typeof name === "string" && name && name.length < 12 && !/^[\w-]+$/.test(name) ? <span className="plg-emo">{emo(name)}</span> : <Puzzle size={size} />; }

const COLOR = /^(#[0-9a-f]{3,8}|(rgb|hsl)a?\([\d\s.,%/deg-]{3,40}\)|[a-z]{3,20}|var\(--[\w-]{2,30}\))$/i, NAMED: Record<string, string> = { accent: "var(--accent-400)", text: "var(--text-strong)", dim: "var(--text-dim)", good: "var(--ok)", bad: "var(--danger)", warn: "var(--warn)", soft: "var(--surface-2)", panel: "var(--surface-1)" };
export const color = (v: unknown) => (typeof v === "string" && COLOR.test(v) ? NAMED[v] || v : undefined);
const num = (v: unknown, a: number, b: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(a, Math.min(b, v)) : undefined), str = (v: unknown, n = 4000) => (v === undefined || v === null ? "" : typeof v === "object" ? "" : String(v)).slice(0, n);
const FLEX: Record<string, string> = { start: "flex-start", center: "center", end: "flex-end", between: "space-between", stretch: "stretch", baseline: "baseline" };
const isFn = (v: unknown): v is Fn => !!v && typeof v === "object" && typeof (v as Fn).$f === "number";
const pic = (v: unknown, hosts: string[]) => { const s = str(v, 3e6); if (/^data:image\/(png|jpeg|webp|gif|avif|svg\+xml)[;,]/.test(s)) return s; try { const u = new URL(s); return u.protocol === "https:" && hosts.includes(u.hostname) ? s : ""; } catch { return ""; } };

function css(n: Exclude<Node, string | number>): CSSProperties {
  const w = (v: unknown) => (typeof v === "string" && /^\d{1,3}%$/.test(v) ? v : num(v, 0, 2000));
  return { color: color(n.color), background: color(n.bg), fontSize: num(n.size, 8, 72), fontWeight: n.bold ? 700 : undefined, fontStyle: n.italic ? "italic" : undefined, textAlign: ["start", "center", "end"].includes(n.align as string) && !n.c ? (n.align as "start") : undefined, width: w(n.width), height: w(n.height), maxWidth: w(n.maxWidth), padding: num(n.pad, 0, 60), borderRadius: num(n.round, 0, 999), opacity: num(n.opacity, 0.15, 1), flex: n.grow ? "1 1 0" : undefined, fontFamily: n.mono ? "ui-monospace, monospace" : undefined };
}
type P = { node: Node; act: (f: Fn, ...a: unknown[]) => void; hosts: string[]; link: (url: string) => void };
// At most 400 blocks, 12 deep: more is cut off instead of freezing the window.
export function Draw(p: P) { const left = { n: 400 }; return <>{one(p.node, p, left, 0, "0")}</>; }
function one(n: Node, p: P, left: { n: number }, d: number, key: string): ReactNode {
  if (n === null || n === undefined || typeof n === "boolean" || --left.n < 0 || d > 12) return null;
  if (typeof n !== "object") return <span key={key} className="plg-text">{emo(str(n))}</span>;
  if (Array.isArray(n)) return (n as Node[]).map((x, i) => one(x, p, left, d + 1, key + "." + i));
  const s = css(n), press = isFn(n.press) ? n.press : null, kids = () => (Array.isArray(n.c) ? n.c : []).map((x, i) => one(x, p, left, d + 1, key + "." + i)), label = str(n.label, 200), k = str(n.key, 40) || key;
  switch (n.k) {
    case "text": return <span key={k} className={cx("plg-text", !!n.dim && "dim")} style={s}>{emo(str(n.text))}</span>;
    case "title": return <b key={k} className="plg-title" style={s}>{emo(str(n.text, 200))}</b>;
    case "badge": return <span key={k} className="plg-badge" style={s}>{emo(str(n.text, 60))}</span>;
    case "code": return <pre key={k} className="plg-code" style={s}>{str(n.text, 20000)}</pre>;
    case "icon": return <span key={k} className="plg-ic" style={s}><Ic name={n.text} size={num(n.size, 8, 72) || 18} /></span>;
    case "line": return <hr key={k} className="plg-line" />;
    case "image": { const src = pic(n.src, p.hosts); return src ? <img key={k} src={src} alt={str(n.alt, 200)} style={{ ...s, objectFit: n.fit === "cover" ? "cover" : "contain" }} referrerPolicy="no-referrer" draggable={false} onClick={press ? () => p.act(press) : undefined} /> : null; }
    case "progress": { const max = num(n.max, 0.0001, 1e12) || 1; return <span key={k} className="plg-bar" role="progressbar" aria-valuenow={Number(n.value) || 0} aria-valuemax={max} aria-label={label || undefined} style={{ width: s.width, height: s.height, flex: s.flex }}><i style={{ width: Math.max(0, Math.min(1, (Number(n.value) || 0) / max)) * 100 + "%", background: s.color }} /></span>; }
    case "button": return <button key={k} type="button" disabled={!!n.off || !press} aria-label={label || undefined} title={str(n.tip, 200) || undefined} className={cx("btn small plg-btn", n.look === "main" && "primary", n.look === "bad" && "danger", n.look === "ghost" && "ghost", !str(n.text) && "only")} style={s} onClick={(e) => { e.stopPropagation(); if (press) p.act(press); }}>{n.icon ? <Ic name={n.icon} size={16} /> : null}{str(n.text, 200) && <span>{emo(str(n.text, 200))}</span>}</button>;
    case "link": return <a key={k} href="#" className="plg-link" style={s} onClick={(e) => { e.preventDefault(); e.stopPropagation(); p.link(str(n.url, 2000)); }}>{emo(str(n.text, 400))}</a>;
    case "input": case "area": return <Text key={k} n={n} p={p} s={s} label={label} />;
    case "switch": case "select": return <Pick key={k} n={n} p={p} s={s} label={label} />;
    case "slider": return <Slide key={k} n={n} p={p} s={s} label={label} />;
    case "row": case "col": case "card": { const st = { ...s, gap: num(n.gap, 0, 60), alignItems: FLEX[str(n.align)] || undefined, justifyContent: FLEX[str(n.justify)] || undefined, flexWrap: n.wrap ? ("wrap" as const) : undefined, maxHeight: num(n.maxHeight, 20, 2000), overflowY: n.maxHeight ? ("auto" as const) : undefined };
      return press ? <button key={k} type="button" className={"plg-" + n.k} style={st} onClick={(e) => { e.stopPropagation(); p.act(press); }}>{kids()}</button> : <div key={k} className={"plg-" + n.k} style={st}>{kids()}</div>; }
    default: return null;
  }
}
type F = { n: Exclude<Node, string | number>; p: P; s: CSSProperties; label: string };
// What is being typed belongs to the field; the plugin's value only comes in when it changes.
function Text({ n, p, s, label }: F) {
  const [v, set] = useState(str(n.value)), send = (f: unknown, x: string) => isFn(f) && p.act(f, x); useEffect(() => set(str(n.value)), [n.value]);
  const a = { className: "plain", value: v, placeholder: str(n.hint, 200), "aria-label": label || str(n.hint, 200), style: { ...s }, maxLength: 20000, onChange: (e: { target: { value: string } }) => { set(e.target.value); send(n.change, e.target.value); }, onKeyDown: (e: React.KeyboardEvent) => { e.stopPropagation(); if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && isFn(n.enter)) { e.preventDefault(); send(n.enter, v); if (n.clear) set(""); } } };
  return <label className="plg-field">{label && <small>{emo(label)}</small>}{n.k === "area" ? <textarea {...a} rows={num(n.rows, 1, 20) || 3} /> : <input {...a} type={n.type === "number" ? "number" : n.type === "password" ? "password" : "text"} />}</label>;
}
function Pick({ n, p, s, label }: F) {
  const sw = n.k === "switch", v0 = sw ? !!n.value : str(n.value), [v, set] = useState<boolean | string>(v0), put = (x: boolean | string) => { set(x); if (isFn(n.change)) p.act(n.change, x); }; useEffect(() => set(v0), [v0]);
  return <label className="plg-row" style={s}>{label && <span>{emo(label)}</span>}{sw ? <Switch label={label} on={!!v} onChange={put} /> : <select value={String(v)} aria-label={label} onChange={(e) => put(e.target.value)}>{(Array.isArray(n.options) ? n.options : []).slice(0, 100).map((o, i) => { const x = o && typeof o === "object" ? str((o as { value?: unknown }).value, 200) : str(o, 200); return <option key={i} value={x}>{o && typeof o === "object" ? str((o as { label?: unknown }).label, 200) || x : x}</option>; })}</select>}</label>;
}
function Slide({ n, p, s, label }: F) {
  const t = useT(), v0 = Number(n.value) || 0, [v, set] = useState(v0); useEffect(() => set(v0), [v0]);
  return <label className="plg-row" style={s}>{label && <span>{emo(label)}</span>}<input type="range" min={num(n.min, -1e9, 1e9) ?? 0} max={num(n.max, -1e9, 1e9) ?? 100} step={num(n.step, 0.0001, 1e9) ?? 1} value={v} aria-label={label || t("plugins")} onChange={(e) => { set(+e.target.value); if (isFn(n.change)) p.act(n.change, +e.target.value); }} /></label>;
}
