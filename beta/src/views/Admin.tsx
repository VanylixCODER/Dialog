// The admin panel: what needs a decision first, everything else one click away. Lists keep every page
// they've already seen, so a filter or a search shows something at once and the server's answer
// replaces it a moment later. Who is an administrator is the server's call; every route checks again.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { motion } from "framer-motion";
import { Activity, ArrowLeft, Ban, Check, Clock, Cpu, Flag, Gauge, HardDrive, Hourglass, Inbox, KeyRound, LogOut, Mail, Medal, MemoryStick, MessageCircle, MessageSquareHeart, MessagesSquare, Pencil, Puzzle, Search, Server, ShieldCheck, ShieldOff, Unplug, Users, UsersRound, X } from "lucide-react";
import { act, refresh, toast, useStore } from "../lib/store";
import { api } from "../lib/api";
import { back, go } from "../lib/router";
import { getLang, t, useT, type Key } from "../lib/i18n";
import { exact, fullDate, size, when } from "../lib/format";
import { Field } from "../bencho/Field";
import { Avatar, confirm, cx, Empty, IconBtn, Sheet, usePhone, useWin } from "../ui/ui";
import { TAB } from "../ui/Glide";
import { SkCards, SkRows } from "../ui/Skeleton";
import { REASONS } from "./Dialogs";
import { openDialog } from "./Dialogs";
import { AdminMedals } from "./AdminMedals";
import { AdminPlugins } from "./AdminPlugins";
import { a, type AK } from "./admin-text";
import "../styles/admin.css";

type Counts = Record<string, number>;
type Report = { id: number; reporter: string; reporterName: string | null; target: string; targetName: string | null; targetBanned: boolean; total: number; room: string | null; messageId: number; preview: string; reason: string; text: string; status: string; resolution: string | null; by: string | null; at: number; resolvedAt: number; msgType?: string; media?: string; mediaInline?: boolean };
type Fb = { id: number; login: string; name: string | null; kind: string; text: string; media: string | null; client: string; status: string; reply: string | null; handledBy: string | null; at: number; updatedAt: number };
type User = { login: string; name: string; email: string; verified: boolean; banned: boolean; ip: string; unstable: string; since: number; seen: number; reports: number; admin: boolean; online: boolean; devices: number };
type Sys = { mem: { total: number; free: number; rss: number }; disk: { total: number; free: number } | null; load: number[]; cores?: number; uptime: number; procUptime: number; push: boolean; fcm: boolean; mail: boolean };
type Over = { stats: Record<string, number>; days: { from: number; users: number[]; messages: number[]; reports: number[] }; reports: Page<Report>; feedback: Page<Fb>; plugins?: number; sys: Sys };
type Page<T> = { items: T[]; more: boolean; counts?: Counts; reasons?: Counts };

const TABS = [["", "overview", Gauge], ["reports", "reports", Flag], ["feedback", "feedback", MessageSquareHeart], ["users", "users", Users], ["plugins", "plugins", Puzzle], ["medals", "medals", Medal], ["system", "system", Server]] as const;
const num = (n: number) => new Intl.NumberFormat(getLang() === "en" ? undefined : getLang()).format(n);
const short = (n: number) => new Intl.NumberFormat(getLang() === "en" ? undefined : getLang(), { notation: "compact", maximumFractionDigits: 1 }).format(n);
const open = (tab: string) => go("/app/admin" + (tab ? "/" + tab : ""), { replace: true });
const useNews = (f: () => void) => { const r = useRef(f); r.current = f; useEffect(() => { const h = () => r.current(); addEventListener("dialog-admin-news", h); return () => removeEventListener("dialog-admin-news", h); }, []); };

export function Admin({ tab }: { tab: string }) {
  const tr = useT(), phone = usePhone(), ok = useStore((s) => s.me!.admin), todo = useStore((s) => s.todo), at = TABS.some((x) => x[0] === tab) ? tab : "";
  if (!ok) return <section className="page panel"><Empty icon={<ShieldOff size={28} />} title={tr("not_found_title")} sub={tr("e_not_found")} /></section>;
  return (
    <section className="page panel adm">
      <header className="page-head"><IconBtn label={tr("back")} tip={false} onClick={() => back("/app")}><ArrowLeft size={21} /></IconBtn><h1>{tr("admin")}</h1></header>
      <div className="tabs wide" role="tablist">{TABS.map(([k, l, Icon]) => <button key={k} type="button" role="tab" aria-selected={at === k} aria-label={a(l)} onClick={() => open(k)}>{at === k && <motion.i layoutId="adm-tab" className="tab-ind" transition={TAB} />}<span><Icon size={16} />{(!phone || at === k) && a(l)}{!k && todo > 0 && <b className="badge">{todo}</b>}</span></button>)}</div>
      {at === "reports" ? <Reports /> : at === "feedback" ? <FeedbackList /> : at === "users" ? <People /> : at === "plugins" ? <AdminPlugins /> : at === "medals" ? <AdminMedals /> : at === "system" ? <System /> : <Overview />}
    </section>
  );
}

// ---------- lists ----------
const seen = new Map<string, Page<any>>();   // address → last answer
export function useList<T extends { id?: number; login?: string }>(path: string, args: Record<string, string>, match: (x: T, q: string) => boolean) {
  const q = args.q || "", url = path + "?" + new URLSearchParams(Object.entries(args).filter(([, v]) => v)), base = path + "?" + new URLSearchParams(Object.entries(args).filter(([k, v]) => v && k !== "q"));
  const [, bump] = useState(0), [busy, setBusy] = useState(false), cur = useRef(url); cur.current = url;
  const load = useCallback(async (more = false) => {
    const have = seen.get(url); setBusy(true);
    try { const r = await api<Page<T>>(url + (more && have ? (url.endsWith("?") ? "" : "&") + "offset=" + have.items.length : "")); seen.set(url, more && have ? { ...r, items: [...have.items, ...r.items.filter((x) => !have.items.some((y) => (y.id ?? y.login) === (x.id ?? x.login)))] } : r); }
    catch (e) { if (!have) seen.set(url, { items: [], more: false }); void act(Promise.reject(e)); }
    if (cur.current === url) { setBusy(false); bump((n) => n + 1); }
  }, [url]);
  useEffect(() => { const i = setTimeout(() => load(), q ? 140 : 0); return () => clearTimeout(i); }, [url]);
  useNews(() => void load());
  const got = seen.get(url) as Page<T> | undefined, rough = seen.get(base) as Page<T> | undefined;
  // Until the server answers a new search, what's already here is searched on the spot.
  const page = got || (q && rough ? { ...rough, items: rough.items.filter((x) => match(x, q.toLowerCase())), more: false } : undefined);
  return { page, busy, load, patch: (id: number | string, p: Partial<T> | null) => { for (const [k, v] of seen) if (k.startsWith(path)) seen.set(k, { ...v, items: p ? v.items.map((x) => ((x.id ?? x.login) === id ? { ...x, ...p } : x)) : v.items.filter((x) => (x.id ?? x.login) !== id) }); bump((n) => n + 1); void load(); refresh(); } };
}
type Tab = { key: string; label: string; n?: number };
export function Seg({ tabs, at, set, label }: { tabs: Tab[]; at: string; set: (k: string) => void; label: string }) { return <div className="pills" role="radiogroup" aria-label={label}>{tabs.map((x) => <button key={x.key} type="button" role="radio" aria-checked={at === x.key} onClick={() => set(x.key)}>{x.label}{x.n !== undefined && x.n > 0 && <b>{num(x.n)}</b>}</button>)}</div>; }
export function Find({ q, set, ph, busy }: { q: string; set: (s: string) => void; ph: string; busy?: boolean }) {
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => { const f = (e: KeyboardEvent) => { if (e.key === "/" && !(e.target as HTMLElement).matches?.("input, textarea, [contenteditable]")) { e.preventDefault(); box.current?.focus(); } }; addEventListener("keydown", f); return () => removeEventListener("keydown", f); }, []);
  return <label className="find-in" data-busy={busy || undefined}><Search size={16} /><input ref={box} value={q} placeholder={ph} aria-label={ph} autoCapitalize="none" spellCheck={false} onChange={(e) => set(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") { set(""); e.currentTarget.blur(); } }} />{q ? <IconBtn label={t("close")} tip={false} className="small" onClick={() => set("")}><X size={15} /></IconBtn> : <kbd>/</kbd>}</label>;
}
// The list on the left, the chosen one on the right; on a narrow window it opens as a sheet.
export function Split<T extends { id?: number; login?: string }>({ page, busy, more, row, detail, title }: { page?: Page<T>; busy: boolean; more: () => void; row: (x: T) => ReactNode; detail: (x: T, done: () => void) => ReactNode; title: (x: T) => string }) {
  const win = useWin(), wide = win.w > 1180, [id, setId] = useState<number | string | null>(null), list = page?.items || [], key = (x: T) => (x.id ?? x.login)!, x = list.find((y) => key(y) === id), last = useRef<T | null>(null); if (x) last.current = x;
  const step = (e: React.KeyboardEvent) => { if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return; e.preventDefault(); const all = [...e.currentTarget.querySelectorAll<HTMLElement>(".adm-row")], i = all.indexOf(document.activeElement as HTMLElement), n = all[Math.max(0, Math.min(all.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))]; n?.focus(); if (wide) n?.click(); };
  const shut = () => setId(null), shown = x || last.current;
  return (
    <div className={cx("adm-split", wide && "wide")}>
      <div className="adm-list" onKeyDown={step}>
        {!page ? <SkRows n={9} size={40} /> : !list.length ? <Empty icon={<Inbox size={28} />} title={a("none")} sub={a("none_d")} /> : list.map((y) => <button key={key(y)} type="button" className="adm-row" aria-pressed={key(y) === id} onClick={() => setId(key(y))}>{row(y)}</button>)}
        {page?.more && <button type="button" className="btn ghost" disabled={busy} onClick={more}>{a("load_more")}</button>}
      </div>
      {wide ? <div className="adm-one">{x ? <motion.div key={key(x)} initial={{ opacity: 0, x: 10 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.16 }}>{detail(x, shut)}</motion.div> : <Empty icon={<Inbox size={28} />} title={a("pick")} />}</div>
        : <Sheet open={!!x} onClose={shut} title={shown ? title(shown) : ""} className="adm-sheet">{shown && detail(shown, shut)}</Sheet>}
    </div>
  );
}
export const Pill = ({ s, children }: { s: string; children: ReactNode }) => <i className="pill" data-s={s}>{children}</i>;
const reason = (r: string) => (REASONS.includes(r) ? t(("r_" + r) as Key) : r);
const Facts = ({ rows }: { rows: [string, ReactNode][] }) => <dl className="facts">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;

// ---------- reports ----------
const outcome = (r: Report) => (r.resolution === "warned" ? a("r_warned") : r.resolution === "ipban_life" ? a("r_life") : r.resolution?.startsWith("ipban_") ? a("r_days", { n: parseInt(r.resolution.slice(6)) }) : a("r_false"));
const ReportRow = ({ r }: { r: Report }) => <><Avatar login={r.target} name={r.targetName || r.target} size={40} /><span className="adm-tx"><span><b>{r.targetName || r.target}</b><time>{when(r.at)}</time></span><span><Pill s={"r-" + r.status}>{reason(r.reason)}</Pill>{r.total > 1 && <small className="hot">×{r.total}</small>}<small>{r.text || r.preview || "@" + r.target}</small></span></span></>;
function Reports() {
  const [status, setStatus] = useState("pending"), [why, setWhy] = useState(""), [sort, setSort] = useState("new"), [q, setQ] = useState("");
  const l = useList<Report>("/api/v2/admin/reports", { status, reason: why, sort: sort === "new" ? "" : sort, q: q.trim() }, (r, s) => [r.target, r.targetName, r.reporter, r.text, r.preview, String(r.id)].some((x) => x?.toLowerCase().includes(s))), c = l.page?.counts || {}, all = Object.values(c).reduce((x, y) => x + y, 0);
  return (
    <div className="adm-body">
      <div className="adm-bar"><Find q={q} set={setQ} ph={a("find_reports")} busy={l.busy} /><Seg label={a("status")} at={status} set={setStatus} tabs={[{ key: "pending", label: a("pending"), n: c.pending }, { key: "actioned", label: a("actioned"), n: c.actioned }, { key: "false", label: a("false"), n: c.false }, { key: "", label: a("all"), n: all }]} />
        <select value={why} aria-label={a("any_reason")} onChange={(e) => setWhy(e.target.value)}><option value="">{a("any_reason")}</option>{REASONS.map((r) => <option key={r} value={r}>{reason(r)}{l.page?.reasons?.[r] ? ` (${l.page.reasons[r]})` : ""}</option>)}</select><select value={sort} aria-label={a("sort")} onChange={(e) => setSort(e.target.value)}><option value="new">{a("newest")}</option><option value="old">{a("oldest")}</option><option value="most">{a("most")}</option></select></div>
      <Split page={l.page} busy={l.busy} more={() => l.load(true)} title={(r) => r.targetName || r.target} row={(r) => <ReportRow r={r} />} detail={(r, done) => <ReportView r={r} done={() => { l.patch(r.id, status === "pending" ? null : {}); done(); }} />} />
    </div>
  );
}
function ReportView({ r, done }: { r: Report; done: () => void }) {
  const [text, setText] = useState(""), [warn, setWarn] = useState(false), [media, setMedia] = useState(r.media || ""), [busy, setBusy] = useState(false), kind = r.msgType || "";
  const decide = async (body: object, ask?: string) => { if (ask && !(await confirm(ask, a("suspend")))) return; setBusy(true); if (await act(api(`/api/admin/reports/${r.id}/resolve`, body), t("saved"))) done(); setBusy(false); };
  const show = async () => { try { setMedia((await api<{ media: string }>(`/api/admin/reports/${r.id}/media`)).media); } catch { toast({ kind: "error", title: a("no_media") }); } };
  return (
    <div className="adm-view">
      <button type="button" className="adm-who" onClick={() => openDialog({ kind: "profile", login: r.target })}><Avatar login={r.target} name={r.targetName || r.target} size={56} /><span><b>{r.targetName || r.target}</b><small>&lrm;@{r.target}{r.targetBanned ? " · " + a("s_banned") : ""}</small></span></button>
      <div className="row"><Pill s={"r-" + r.status}>{reason(r.reason)}</Pill><Pill s={r.total > 2 ? "hot" : ""}>{r.total > 1 ? a("times", { n: r.total }) : a("first")}</Pill></div>
      {(r.preview || kind || r.messageId > 0) && <section><h4>{a("msg")}</h4>{r.preview && <blockquote className="pre">{r.preview}</blockquote>}{media ? (kind === "image" || kind === "sticker" ? <img className="adm-pic" src={media} alt="" /> : kind === "video" ? <video className="adm-pic" src={media} controls /> : kind === "audio" ? <audio src={media} controls /> : <a className="btn small" href={media} download>{t("download")}</a>) : r.mediaInline && <button type="button" className="btn small" onClick={show}>{a("show_media")}</button>}</section>}
      <section><h4>{a("note")}</h4><p className={cx("pre", !r.text && "dim")}>{r.text || a("no_note")}</p><p className="dim small">{a("by", { name: r.reporterName || r.reporter })} · {exact(r.at)} · #{r.id}</p></section>
      {r.status !== "pending" ? <p className="note">{a("resolved", { what: outcome(r), name: r.by || "", t: exact(r.resolvedAt) })}</p> : <section><h4>{a("decide")}</h4>
        {warn ? <div className="stack"><textarea className="plain" rows={4} autoFocus maxLength={2000} value={text} placeholder={a("warn_ph")} aria-label={a("warn")} onChange={(e) => setText(e.target.value)} /><div className="row"><button type="button" className="btn primary small" disabled={!text.trim() || busy} onClick={() => decide({ action: "warn", text })}>{a("send_warn")}</button><button type="button" className="btn ghost small" onClick={() => setWarn(false)}>{t("cancel")}</button></div></div>
          : <div className="stack"><div className="row"><button type="button" className="btn" disabled={busy} onClick={() => decide({ action: "false" })}><Check size={16} />{a("dismiss")}</button><button type="button" className="btn" disabled={busy} onClick={() => setWarn(true)}><Mail size={16} />{a("warn")}</button></div>
            <div className="row adm-ban"><span><Hourglass size={15} />{a("suspend")}</span>{([[1, "d1"], [7, "d7"], [30, "d30"], [0, "forever"]] as [number, AK][]).map(([d, k]) => <button key={k} type="button" className="btn small bad" disabled={busy} onClick={() => decide(d ? { action: "ipban", days: d } : { action: "ipban", life: true }, a("suspend_q", { name: r.target, d: a(k).toLowerCase() }))}>{a(k)}</button>)}</div></div>}</section>}
    </div>
  );
}

// ---------- feedback ----------
const FB_ST = ["new", "progress", "done", "closed"] as const;
const FbRow = ({ f }: { f: Fb }) => <><Avatar login={f.login} name={f.name || f.login} size={40} /><span className="adm-tx"><span><b>{f.name || f.login}</b><time>{when(f.at)}</time></span><span><Pill s={f.kind}>{t(("fb_" + f.kind) as Key)}</Pill>{f.status !== "new" && <Pill s={f.status}>{a(f.status as AK)}</Pill>}<small>{f.text}</small></span></span></>;
function FeedbackList() {
  const [status, setStatus] = useState("new"), [kind, setKind] = useState(""), [sort, setSort] = useState(""), [q, setQ] = useState("");
  const l = useList<Fb>("/api/v2/admin/feedback", { status, kind, sort, q: q.trim() }, (f, s) => [f.text, f.login, f.name, String(f.id)].some((x) => x?.toLowerCase().includes(s))), c = l.page?.counts || {};
  return (
    <div className="adm-body">
      <div className="adm-bar"><Find q={q} set={setQ} ph={a("find_feedback")} busy={l.busy} /><Seg label={a("status")} at={status} set={setStatus} tabs={[...FB_ST.map((k) => ({ key: k, label: a(k), n: c[k] })), { key: "", label: a("all"), n: Object.values(c).reduce((x, y) => x + y, 0) }]} />
        <select value={kind} aria-label={a("any_kind")} onChange={(e) => setKind(e.target.value)}><option value="">{a("any_kind")}</option>{(["idea", "problem", "question"] as const).map((k) => <option key={k} value={k}>{a(k)}</option>)}</select><select value={sort} aria-label={a("sort")} onChange={(e) => setSort(e.target.value)}><option value="">{a("newest")}</option><option value="old">{a("oldest")}</option></select></div>
      <Split page={l.page} busy={l.busy} more={() => l.load(true)} title={(f) => f.name || f.login} row={(f) => <FbRow f={f} />} detail={(f) => <FbView key={f.id} f={f} put={(p) => l.patch(f.id, status && p.status !== status ? null : p)} />} />
    </div>
  );
}
function FbView({ f, put }: { f: Fb; put: (f: Fb) => void }) {
  const [reply, setReply] = useState(f.reply || ""), [busy, setBusy] = useState(false);
  const save = async (body: object) => { setBusy(true); let r: { item: Fb } | null = null; if (await act(api<{ item: Fb }>("/api/v2/admin/feedback/" + f.id, body).then((x) => { r = x; }), t("saved")) && r) put({ ...f, ...(r as { item: Fb }).item }); setBusy(false); };
  return (
    <div className="adm-view">
      <button type="button" className="adm-who" onClick={() => openDialog({ kind: "profile", login: f.login })}><Avatar login={f.login} name={f.name || f.login} size={56} /><span><b>{f.name || f.login}</b><small>&lrm;@{f.login}</small></span></button>
      <div className="row"><Pill s={f.kind}>{t(("fb_" + f.kind) as Key)}</Pill><span className="dim small">{exact(f.at)} · #{f.id}</span></div>
      <p className="pre adm-text">{f.text}</p>{f.media && <a href={f.media} target="_blank" rel="noopener"><img className="adm-pic" src={f.media} alt="" /></a>}
      {f.client && <p className="dim small">{a("where")}: {f.client}</p>}
      <section><h4>{a("status")}</h4><Seg label={a("status")} at={f.status} set={(status) => status !== f.status && !busy && void save({ status })} tabs={FB_ST.map((k) => ({ key: k, label: a(k) }))} /></section>
      <section><h4>{a("answer")}</h4><textarea className="plain" rows={4} maxLength={2000} value={reply} placeholder={a("answer_ph")} aria-label={a("answer")} onChange={(e) => setReply(e.target.value)} /><div className="row end"><button type="button" className="btn primary small" disabled={busy || !reply.trim() || reply.trim() === f.reply} onClick={() => save({ reply, ...(f.status === "new" ? { status: "progress" } : {}) })}>{a("save_answer")}</button></div></section>
    </div>
  );
}

// ---------- people ----------
const UF = ["online", "banned", "unstable", "unverified", "admins", "bots"] as const;
function People() {
  const [filter, setFilter] = useState(""), [q, setQ] = useState(""), l = useList<User>("/api/v2/admin/users", { filter, q: q.trim() }, (u, s) => [u.login, u.name, u.email, u.ip].some((x) => x.toLowerCase().includes(s)));
  return (
    <div className="adm-body">
      <div className="adm-bar"><Find q={q} set={setQ} ph={a("find_users")} busy={l.busy} /><Seg label={a("users")} at={filter} set={setFilter} tabs={[{ key: "", label: a("all") }, ...UF.map((k) => ({ key: k, label: a(("f_" + k) as AK) }))]} /></div>
      <Split page={l.page} busy={l.busy} more={() => l.load(true)} title={(u) => u.name} row={(u) => <><Avatar login={u.login} name={u.name} size={40} status={u.online ? "online" : undefined} /><span className="adm-tx"><span><b>{u.name}</b><time>{u.online ? t("online") : when(u.seen)}</time></span><span><small>&lrm;@{u.login}</small>{u.admin && <Pill s="done">{a("f_admins")}</Pill>}{u.banned && <Pill s="r-pending">{a("s_banned")}</Pill>}{u.unstable && !u.banned && <Pill s="progress">{a("f_unstable")}</Pill>}{u.reports > 0 && <small className="hot"><Flag size={11} /> {u.reports}</small>}</span></span></>} detail={(u) => <UserView key={u.login} u={u} put={(p) => l.patch(u.login, p)} />} />
    </div>
  );
}
type Dev = { id: string; ip: string | null; room: string | null }; type Warn = { id: number; text: string; by: string; createdAt: number; ackAt: number | null };
function UserView({ u, put }: { u: User; put: (p: Partial<User>) => void }) {
  const [dev, setDev] = useState<Dev[]>([]), [warns, setWarns] = useState<Warn[]>([]), [ask, setAsk] = useState<"" | "name" | "email">(""), [val, setVal] = useState("");
  const devs = () => void api<Dev[]>("/api/admin/devices?login=" + u.login).then(setDev, () => {});
  useEffect(() => { devs(); void api<Warn[]>("/api/admin/warnings/" + u.login).then(setWarns, () => {}); }, [u.login]);
  const run = async (path: string, body: object, p: Partial<User>, q?: string, yes = "", ok = t("saved")) => { if (q && !(await confirm(q, yes))) return; if (await act(api("/api/admin/" + path, { login: u.login, ...body }), ok)) put(p); };
  return (
    <div className="adm-view">
      <button type="button" className="adm-who" onClick={() => openDialog({ kind: "profile", login: u.login })}><Avatar login={u.login} name={u.name} size={56} status={u.online ? "online" : "offline"} /><span><b>{u.name}</b><small>&lrm;@{u.login}</small></span></button>
      <Facts rows={[[a("email"), u.email ? <>{u.email} <small>{a(u.verified ? "confirmed" : "unconfirmed")}</small></> : "—"], [a("ip"), u.ip || "—"], [a("joined"), u.since ? fullDate(u.since) : "—"], [a("seen"), u.online ? t("online") : u.seen ? exact(u.seen) : "—"], [a("reports_n"), num(u.reports)], ...(u.unstable ? [[a("f_unstable"), reason(u.unstable)] as [string, ReactNode]] : [])]} />
      <div className="adm-acts"><button type="button" className="btn small" onClick={() => go("/app/dm/" + u.login)}><MessageCircle size={15} />{a("open_chat")}</button><button type="button" className="btn small" onClick={() => { setVal(u.name); setAsk("name"); }}><Pencil size={15} />{a("rename")}</button><button type="button" className="btn small" onClick={() => { setVal(u.email); setAsk("email"); }}><Mail size={15} />{a("set_email")}</button>{u.email && <button type="button" className="btn small" onClick={() => run("send-reset", {}, {}, undefined, "", a("reset_ok"))}><KeyRound size={15} />{a("reset")}</button>}
        {u.online && <button type="button" className="btn small" onClick={() => run("kick", {}, { online: false, devices: 0 }, a("kick_q", { name: u.login }), a("kick"))}><LogOut size={15} />{a("kick")}</button>}{u.unstable && <button type="button" className="btn small" onClick={() => run("clear-unstable", {}, { unstable: "" })}><ShieldCheck size={15} />{a("clear")}</button>}
        {!u.admin && (u.banned ? <button type="button" className="btn small" onClick={() => run("ban", { banned: false }, { banned: false })}><ShieldCheck size={15} />{a("unban")}</button> : <button type="button" className="btn small bad" onClick={() => run("ban", { banned: true }, { banned: true, online: false }, a("ban_q", { name: u.login }), a("ban"))}><Ban size={15} />{a("ban")}</button>)}{!u.admin && u.ip && <button type="button" className="btn small bad" onClick={() => run("ban-ip", { login: "", ip: u.ip }, {}, a("ban_ip_q", { name: u.ip }), a("ban"))}><ShieldOff size={15} />{a("ban_ip")}</button>}</div>
      {dev.length > 0 && <section><h4>{a("devices")}</h4>{dev.map((d) => <div key={d.id} className="set-row"><span><b>{d.ip || "—"}</b></span><IconBtn label={a("drop")} className="small" onClick={async () => { if (await act(api("/api/admin/kick-device", { socketId: d.id }))) setTimeout(devs, 300); }}><Unplug size={15} /></IconBtn></div>)}</section>}
      {warns.length > 0 && <section><h4>{a("warnings")}</h4>{warns.map((w) => <blockquote key={w.id} className="pre">{w.text}<small>{exact(w.createdAt)} · {w.by}{w.ackAt ? "" : " · " + a("unack")}</small></blockquote>)}</section>}
      <Sheet open={!!ask} onClose={() => setAsk("")} title={a(ask === "email" ? "set_email" : "rename")}><form onSubmit={(e) => { e.preventDefault(); const v = val.trim(); void run(ask === "email" ? "set-email" : "rename", { [ask]: v }, ask === "email" ? { email: v } : { name: v }); setAsk(""); }}><Field label={ask === "email" ? a("email") : t("display_name")} type={ask === "email" ? "email" : "text"} value={val} maxLength={ask === "email" ? 190 : 64} required onChange={(e) => setVal(e.target.value)} /><div className="row end"><button type="button" className="btn ghost" onClick={() => setAsk("")}>{t("cancel")}</button><button className="btn primary">{t("save")}</button></div></form></Sheet>
    </div>
  );
}

// ---------- overview ----------
// One series per chart, so the title names it; each bar tells its day and number on hover or focus.
function Bars({ title, from, data }: { title: string; from: number; data: number[] }) {
  const [at, setAt] = useState<number | null>(null), max = Math.max(1, ...data), sum = data.reduce((x, y) => x + y, 0), i = at ?? data.length - 1;
  const day = (n: number) => new Intl.DateTimeFormat(getLang() === "en" ? undefined : getLang(), { day: "numeric", month: "short", timeZone: "UTC" }).format(from + n * 864e5);
  return (
    <figure className="chart"><figcaption><b>{title}</b><strong>{at === null ? num(sum) : num(data[i])}</strong><small>{at === null ? a("c_14") : day(i)}</small></figcaption>
      <div className="bars" onPointerLeave={() => setAt(null)}>{data.map((n, k) => <button key={k} type="button" aria-label={`${day(k)}: ${num(n)}`} data-at={at === k || undefined} data-dim={(at !== null && at !== k) || undefined} onPointerEnter={() => setAt(k)} onPointerDown={() => setAt(k)} onFocus={() => setAt(k)} onBlur={() => setAt(null)}><motion.i initial={{ height: 0 }} animate={{ height: n ? Math.max(3, (n / max) * 100) + "%" : "2px" }} transition={{ delay: k * 0.015, type: "spring", stiffness: 260, damping: 30 }} data-none={!n || undefined} /></button>)}</div>
      <div className="bars-x"><small>{day(0)}</small><small>{a("c_today", { n: num(data.at(-1) || 0) })}</small></div></figure>
  );
}
function Overview() {
  const [d, setD] = useState<Over | null>(() => (seen.get("overview") as unknown as Over) || null);
  const load = () => void api<Over>("/api/v2/admin/overview").then((r) => { seen.set("overview", r as any); setD(r); }, () => {}); useEffect(() => { load(); const i = setInterval(load, 30000); return () => clearInterval(i); }, []); useNews(load);
  if (!d) return <div className="page-body"><SkCards n={6} h={92} /><SkCards n={3} h={190} /><SkRows n={4} /></div>;
  const s = d.stats, tiles: [ReactNode, string, number, string, string][] = [[<Activity size={18} />, a("s_online"), s.online, "", "users"], [<Users size={18} />, a("s_users"), s.users, a("s_verified", { n: Math.round((s.verified / Math.max(1, s.users)) * 100) }), "users"], [<MessagesSquare size={18} />, a("s_messages"), s.messages, a("s_sessions", { n: num(s.sessions) }), ""], [<UsersRound size={18} />, a("s_groups"), s.groups, `${a("s_bots")}: ${num(s.bots)}`, ""], [<Ban size={18} />, a("s_banned"), s.banned, `IP: ${num(s.banned_ips)}`, "users"]];
  const pend = d.reports.counts?.pending || 0, fresh = d.feedback.counts?.new || 0, plug = d.plugins || 0;
  return (
    <div className="page-body adm-over">
      <div className="stats">{tiles.map(([ic, l, n, sub, to]) => <button key={l} type="button" disabled={!to} onClick={() => open(to)}><span>{ic}{l}</span><b title={num(n)}>{n > 99999 ? short(n) : num(n)}</b>{sub && <small>{sub}</small>}</button>)}</div>
      <h4>{a("need")}</h4>
      {!pend && !fresh && !plug ? <p className="note adm-ok"><Check size={17} />{a("need_none")}</p> : <div className="adm-need">
        {pend > 0 && <section><header><Flag size={17} /><b>{a("reports")}</b><i className="badge">{pend}</i><button type="button" className="btn ghost small" onClick={() => open("reports")}>{a("see_all")}</button></header>{d.reports.items.map((r) => <button key={r.id} type="button" className="adm-row" onClick={() => open("reports")}><ReportRow r={r} /></button>)}</section>}
        {plug > 0 && <section><header><Puzzle size={17} /><b>{a("plugins")}</b><i className="badge">{plug}</i><button type="button" className="btn ghost small" onClick={() => open("plugins")}>{a("see_all")}</button></header></section>}
        {fresh > 0 && <section><header><MessageSquareHeart size={17} /><b>{a("feedback")}</b><i className="badge">{fresh}</i><button type="button" className="btn ghost small" onClick={() => open("feedback")}>{a("see_all")}</button></header>{d.feedback.items.map((f) => <button key={f.id} type="button" className="adm-row" onClick={() => open("feedback")}><FbRow f={f} /></button>)}</section>}</div>}
      <div className="charts"><Bars title={a("c_messages")} from={d.days.from} data={d.days.messages} /><Bars title={a("c_users")} from={d.days.from} data={d.days.users} /><Bars title={a("c_reports")} from={d.days.from} data={d.days.reports} /></div>
      <Meters s={d.sys} />
    </div>
  );
}

// ---------- system ----------
function Meters({ s }: { s: Sys }) {
  const M = ({ icon, label, v, sub }: { icon: ReactNode; label: string; v: number; sub: string }) => <div className="meter" data-hot={v > 0.9 ? "bad" : v > 0.75 ? "warn" : undefined}><span>{icon}{label}<b>{Math.round(v * 100)}%</b></span><i role="meter" aria-label={label} aria-valuenow={Math.round(v * 100)} aria-valuemin={0} aria-valuemax={100}><u style={{ width: Math.min(100, v * 100) + "%" }} /></i><small>{sub}</small></div>;
  const up = (n: number) => a("days", { d: Math.floor(n / 86400), h: Math.floor((n % 86400) / 3600) });
  return <div className="meters"><M icon={<MemoryStick size={16} />} label={a("ram")} v={1 - s.mem.free / s.mem.total} sub={a("app_ram", { n: size(s.mem.rss) })} />{s.disk && <M icon={<HardDrive size={16} />} label={a("disk")} v={1 - s.disk.free / s.disk.total} sub={a("free", { n: size(s.disk.free) })} />}<M icon={<Cpu size={16} />} label={a("load")} v={s.load[0] / (s.cores || 1)} sub={s.load.map((x) => x.toFixed(2)).join(" · ")} /><div className="meter"><span><Clock size={16} />{a("up")}<b>{up(s.uptime)}</b></span><small>{a("up_app")}: {up(s.procUptime)}</small></div></div>;
}
type Log = { t: number; level: string; line: string }; type Ip = { ip: string; reason: string | null; created_at: string; expires: number | null };
function System() {
  const [s, setS] = useState<Sys | null>(null), [logs, setLogs] = useState<Log[] | null>(null), [ips, setIps] = useState<Ip[]>([]), [q, setQ] = useState(""), [err, setErr] = useState(false);
  const load = () => { void api<Sys>("/api/v2/admin/system").then(setS, () => {}); void api<Log[]>("/api/admin/logs").then((l) => setLogs(l.reverse()), () => setLogs([])); }, loadIps = () => void api<Ip[]>("/api/admin/banned-ips").then(setIps, () => {});
  useEffect(() => { load(); loadIps(); const i = setInterval(load, 10000); return () => clearInterval(i); }, []);
  const x = q.trim().toLowerCase(), shown = useMemo(() => (logs || []).filter((l) => (!err || l.level !== "log" && l.level !== "info") && (!x || l.line.toLowerCase().includes(x))), [logs, x, err]);
  if (!s) return <div className="page-body"><SkCards n={4} h={92} /><SkRows n={6} /></div>;
  return (
    <div className="page-body adm-over">
      <Meters s={s} />
      <h4>{a("svc")}</h4><div className="svc">{([["svc_push", s.push], ["svc_fcm", s.fcm], ["svc_mail", s.mail]] as [AK, boolean][]).map(([k, on]) => <span key={k} data-on={on || undefined}>{on ? <Check size={15} /> : <X size={15} />}<b>{a(k)}</b><small>{a(on ? "works" : "off")}</small></span>)}</div>
      {ips.length > 0 && <><h4>{a("ips")}</h4><div className="set">{ips.map((i) => <div key={i.ip} className="set-row"><span><b>{i.ip}</b><small>{[i.reason, a(i.expires ? "until" : "forever", { t: i.expires ? exact(i.expires) : "" })].filter(Boolean).join(" · ")}</small></span><button type="button" className="btn small" onClick={async () => { if (await act(api("/api/admin/unban-ip", { ip: i.ip }), t("saved"))) loadIps(); }}>{a("unban")}</button></div>)}</div></>}
      <h4>{a("logs")}</h4><div className="adm-bar"><Find q={q} set={setQ} ph={a("find_logs")} /><Seg label={a("logs")} at={err ? "err" : ""} set={(k) => setErr(!!k)} tabs={[{ key: "", label: a("all") }, { key: "err", label: a("only_err") }]} /></div>
      <div className="logs" role="log" tabIndex={0}>{shown.length ? shown.map((l, i) => <p key={l.t + "." + i} data-level={l.level}><time>{new Date(l.t).toLocaleTimeString()}</time>{l.line}</p>) : <p className="dim">{a("none")}</p>}</div>
    </div>
  );
}
