// Message text → React nodes. Nothing here builds HTML strings, so message text can't become markup.
// Same syntax as the classic app: **bold**, *italic*, ~~strike~~, ||spoiler||, `code`, ```blocks```, > quotes.
import { useState, type ReactNode } from "react";
import { getLang, t } from "./i18n";

function Spoiler({ children }: { children: ReactNode }) { const [open, set] = useState(false); return <span className="spoiler" data-open={open || undefined} role="button" tabIndex={0} onClick={() => set(true)} onKeyDown={(e) => { if (e.key === "Enter") set(true); }}>{children}</span>; }
const RULES: [RegExp, (m: RegExpExecArray, me: string) => ReactNode][] = [
  [/```\n?([\s\S]*?)```/, (m) => <pre><code>{m[1].replace(/\n$/, "")}</code></pre>],
  [/`([^`\n]+?)`/, (m) => <code>{m[1]}</code>],
  [/https?:\/\/[^\s<>"']+/, (m) => { const u = m[0].replace(/[.,!?;:)\]]+$/, ""); return <><a href={u} target={u.startsWith(location.origin) ? undefined : "_blank"} rel="noopener noreferrer">{u}</a>{m[0].slice(u.length)}</>; }],
  [/\*\*([^\n]+?)\*\*|__([^_\n]+?)__/, (m, me) => <strong>{inline(m[1] || m[2], me)}</strong>],
  [/~~([^\n]+?)~~/, (m, me) => <del>{inline(m[1], me)}</del>],
  [/\|\|([^\n]+?)\|\|/, (m, me) => <Spoiler>{inline(m[1], me)}</Spoiler>],
  [/(?<![*\w])\*([^*\n]+?)\*(?!\*)|(?<![_\w])_([^_\n]+?)_(?![_\w])/, (m, me) => <em>{inline(m[1] || m[2], me)}</em>],
  [/(?<![\w@/])@([a-z0-9_]{3,24})/i, (m, me) => <span className="mention" data-me={/^(all|online|incall|offline|ingame)$/i.test(m[1]) || m[1].toLowerCase() === me || undefined}>{m[0]}</span>],
];
function inline(s: string, me: string): ReactNode[] {
  const out: ReactNode[] = []; let k = 0;
  while (s) {
    let best: RegExpExecArray | null = null, fn = RULES[0][1];
    for (const [re, f] of RULES) { const m = re.exec(s); if (m && (!best || m.index < best.index)) { best = m; fn = f; } }
    if (!best) { out.push(s); break; }
    if (best.index) out.push(s.slice(0, best.index));
    out.push(<span key={k++}>{fn(best, me)}</span>); s = s.slice(best.index + best[0].length);
  }
  return out;
}
export function format(text: string, me: string): ReactNode {
  if (text.includes("```")) return inline(text, me);
  const lines = text.split("\n"), out: ReactNode[] = []; let plain: string[] = [];
  const flush = () => { if (plain.length) { out.push(<span key={out.length}>{inline(plain.join("\n"), me)}</span>); plain = []; } };
  for (const l of lines) { const q = /^> ?(.*)$/.exec(l); if (q) { flush(); out.push(<blockquote key={out.length}>{inline(q[1], me)}</blockquote>); } else plain.push(l); }
  flush(); return out;
}
// One to three emoji on their own are drawn big.
export const bigEmoji = (s: string) => s.length < 24 && /^(?:\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic}|\p{Emoji_Modifier})*\s?){1,3}$/u.test(s.trim());

const loc = () => (getLang() === "en" ? undefined : getLang());
const fmt = new Map<string, Intl.DateTimeFormat>();
const df = (o: Intl.DateTimeFormatOptions) => { const k = getLang() + JSON.stringify(o); let f = fmt.get(k); if (!f) fmt.set(k, (f = new Intl.DateTimeFormat(loc(), o))); return f; };
export const clock = (ts: number) => df({ hour: "numeric", minute: "2-digit" }).format(ts);
export const dayKey = (ts: number) => { const d = new Date(ts); return d.getFullYear() * 400 + d.getMonth() * 32 + d.getDate(); };
export function dayName(ts: number) { const k = dayKey(ts); if (k === dayKey(Date.now())) return t("today"); if (k === dayKey(Date.now() - 864e5)) return t("yesterday"); return df({ day: "numeric", month: "long", ...(new Date(ts).getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) }).format(ts); }
export function when(ts: number) { if (!ts) return ""; if (dayKey(ts) === dayKey(Date.now())) return clock(ts); return Date.now() - ts < 6 * 864e5 ? df({ weekday: "short" }).format(ts) : df({ day: "numeric", month: "short" }).format(ts); }
export const fullDate = (ts: number) => df({ day: "numeric", month: "long", year: "numeric" }).format(ts);
export const exact = (ts: number) => df({ dateStyle: "medium", timeStyle: "short" }).format(ts);
export const dur = (s: number) => { s = Math.max(0, Math.floor(s)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(s % 60).padStart(2, "0"); };
export const size = (n?: number | null) => (!n ? "" : n < 1024 ? n + " B" : n < 1048576 ? (n / 1024).toFixed(0) + " KB" : n < 1073741824 ? (n / 1048576).toFixed(1) + " MB" : (n / 1073741824).toFixed(1) + " GB");
