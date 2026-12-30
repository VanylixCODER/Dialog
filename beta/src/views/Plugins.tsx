// Plugins: the workshop (what an admin let through), what is installed on this device, and what somebody made themselves.
// While any of this is open, plugins can't change how the app looks (guard): the buttons that remove one must stay what they are.
// Only while writing one it works as everywhere, or its maker couldn't see it.
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { motion } from "framer-motion";
import { ArrowLeft, Bell, Download, Eye, Gamepad2, Globe, Keyboard, Layers, LayoutTemplate, MessageSquareText, Monitor, MonitorSmartphone, Paintbrush, PanelTop, Pencil, Phone, Play, Plus, Puzzle, Search, SendHorizontal, Settings2, ShieldAlert, SquareTerminal, Trash2, UserRound, Volume2, Wrench, X } from "lucide-react";
import { act, fail, toast, useStore } from "../lib/store";
import { api, ApiError } from "../lib/api";
import { back, go } from "../lib/router";
import { android } from "../lib/native";
import { errText, useT, type Key } from "../lib/i18n";
import { fullDate, size } from "../lib/format";
import { DESK_ONLY, PERMS, TAGS, type Perm, type PTag } from "../../../plugin-rules.js";
import { Avatar, confirm, cx, Empty, IconBtn, openMenu, Sheet, Spinner, usePhone } from "../ui/ui";
import { TAB } from "../ui/Glide";
import { Switch } from "../bencho/Switch";
import { catchKey, keyNames } from "../lib/binds";
import { openDialog } from "./Dialogs";
import { guard } from "../plugins/hooks";
import { canInstall, engine, setMaster } from "../plugins/start";
import { loadAll, useInstalled, type Installed } from "../plugins/store";
import type { Pub } from "../plugins/engine";

const Edit = lazy(() => import("./PluginEdit").then((m) => ({ default: m.PluginEdit })));
export type Version = Pub & { vid?: number; status: "pending" | "live" | "declined"; note: string; removed: boolean; live: number | null; decidedAt: number };
const TABS: [string, Key][] = [["", "pl_shop"], ["installed", "pl_inst"], ["mine", "pl_mine"]];

export const PERM_IC: Record<Perm, typeof Eye> = { ui: PanelTop, style: Paintbrush, page: LayoutTemplate, panel: AppWin, read: Eye, show: MessageSquareText, send: SendHorizontal, calls: Phone, me: UserRound, games: Gamepad2, keys: Keyboard, notify: Bell, sound: Volume2, overlay: Layers, net: Globe, local: Monitor } as Record<Perm, typeof Eye>;
function AppWin(p: any) { return <LayoutTemplate {...p} />; }
export function Rights({ perms, hosts, ports, fresh }: { perms: Perm[]; hosts: string[]; ports: number[]; fresh?: (p: Perm) => boolean }) {
  const t = useT(), l = (Object.keys(PERMS) as Perm[]).filter((p) => perms.includes(p)).sort((a, b) => PERMS[b] - PERMS[a]), out = perms.some((p) => p === "net" || p === "local"), eyes = perms.some((p) => p === "read" || p === "show" || p === "send"); if (!l.length) return <p className="dim">{t("pl_only")}</p>;
  return <div className="plr">{out && eyes && <p className="plr-warn"><ShieldAlert size={18} />{t("pl_leak")}</p>}<ul>{l.map((p) => { const I = PERM_IC[p]; return <li key={p} data-lv={PERMS[p]}><I size={18} /><span>{t(("pp_" + p) as Key)}{p === "net" && hosts.length > 0 && <small dir="ltr">{hosts.join(", ")}</small>}{p === "local" && ports.length > 0 && <small dir="ltr">{ports.map((x) => "127.0.0.1:" + x).join(", ")}</small>}</span>{fresh?.(p) ? <em className="tag">{t("pl_fresh")}</em> : DESK_ONLY.includes(p) && <Monitor size={14} className="dim" aria-label={t("pl_pc")} />}</li>; })}</ul></div>;
}
// How heavy: three bars and a word, and the size of its files.
export function Heavy({ level, bytes, big }: { level: number; bytes: number; big?: boolean }) { const t = useT(); return <span className={cx("plw", big && "big")} data-lv={level} title={t("pl_weight")}><i /><i /><i /><b>{t(("pl_w" + level) as Key)}</b>{size(bytes)}</span>; }
export const Tags = ({ tags }: { tags: PTag[] }) => { const t = useT(); return <span className="plt">{tags.map((x) => <em key={x}>{t(("pt_" + x) as Key)}</em>)}</span>; };

export function Plugins({ tab }: { tab: string }) {
  const t = useT(), phone = usePhone(), me = useStore((s) => s.me!.login), id = /^\d+$/.test(tab) ? Number(tab) : 0, edit = tab === "create" ? "new" : /^edit-\d+$/.test(tab) ? tab.slice(5) : "", cur = TABS.some((x) => x[0] === tab) ? tab : "", [q, setQ] = useState(""), [tag, setTag] = useState<PTag | "">(""), [sort, setSort] = useState("");
  useEffect(() => (edit ? undefined : guard()), [!!edit]); useEffect(() => { if (!useInstalled.getState().ready) void loadAll(me).catch(() => useInstalled.setState({ ready: true })); }, [me]);
  if (edit) return <section className="page panel plg-pg"><header className="page-head"><IconBtn label={t("back")} tip={false} onClick={() => back("/app/plugins/mine")}><ArrowLeft size={21} /></IconBtn><h1>{t(edit === "new" ? "pl_make" : "pl_edit")}</h1></header><Suspense fallback={<div className="page-body"><Spinner /></div>}><Edit key={edit} id={edit === "new" ? 0 : Number(edit)} /></Suspense></section>;
  if (id) return <section className="page panel plg-safe plg-pg"><header className="page-head"><IconBtn label={t("back")} tip={false} onClick={() => back("/app/plugins")}><ArrowLeft size={21} /></IconBtn><h1>{t("plugins")}</h1></header><One key={id} id={id} /></section>;
  return (
    <section className="page panel plg-safe plg-pg">
      <header className="page-head">{phone && <IconBtn label={t("back")} tip={false} onClick={() => back("/app")}><ArrowLeft size={21} /></IconBtn>}<h1>{t("plugins")}</h1>{!phone && !cur && <Find q={q} set={setQ} />}<button type="button" className="btn primary small pl-make" onClick={() => go("/app/plugins/create")}><Plus size={17} />{t(phone ? "create" : "pl_make")}</button></header>
      <div className="tabs wide" role="tablist">{TABS.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={cur === k} onClick={() => go("/app/plugins" + (k && "/" + k), { replace: true })}>{cur === k && <motion.i layoutId="pl-tab" className="tab-ind" transition={TAB} />}<span>{t(l)}</span></button>)}</div>
      <div className="page-body">{cur === "installed" ? <Mine /> : cur === "mine" ? <Made /> : <>{phone && <Find q={q} set={setQ} />}<Shop q={q} tag={tag} setTag={setTag} sort={sort} setSort={setSort} /></>}</div>
    </section>
  );
}
function Find({ q, set }: { q: string; set: (s: string) => void }) { const t = useT(); return <label className="find-in"><Search size={17} /><input value={q} onChange={(e) => set(e.target.value)} placeholder={t("pl_find")} aria-label={t("pl_find")} spellCheck={false} />{q && <IconBtn label={t("close")} tip={false} className="small" onClick={() => set("")}><X size={15} /></IconBtn>}</label>; }

// ---------- the workshop ----------
const seen = new Map<string, { items: Pub[]; more: boolean }>();
function Shop({ q, tag, setTag, sort, setSort }: { q: string; tag: PTag | ""; setTag: (t: PTag | "") => void; sort: string; setSort: (s: string) => void }) {
  const t = useT(), have = useInstalled((s) => s.list), url = "/api/v2/plugins?" + new URLSearchParams({ ...(q.trim() && { q: q.trim() }), ...(tag && { tag }), ...(sort && { sort }), ...(android && { mobile: "1" }) }), [, bump] = useState(0), cur = useRef(url), page = seen.get(url); cur.current = url;
  const load = async (more = false) => { const had = seen.get(url); try { const r = await api<{ items: Pub[]; more: boolean }>(url + (more && had ? "&offset=" + had.items.length : "")); seen.set(url, more && had ? { ...r, items: [...had.items, ...r.items.filter((x) => !had.items.some((y) => y.id === x.id))] } : r); } catch (e) { fail(e); if (!had) seen.set(url, { items: [], more: false }); } if (cur.current === url) bump((n) => n + 1); };
  useEffect(() => { const i = setTimeout(() => void load(), q ? 200 : 0); return () => clearTimeout(i); }, [url]);
  return (
    <>
      {!canInstall && <GetApp />}
      <div className="pl-bar"><div className="pills" role="radiogroup" aria-label={t("pl_tags")}>{(["", ...TAGS] as (PTag | "")[]).map((k) => <button key={k} type="button" role="radio" aria-checked={tag === k} onClick={() => setTag(k)}>{t(k ? (("pt_" + k) as Key) : "all")}</button>)}</div><select value={sort} aria-label={t("sort")} onChange={(e) => setSort(e.target.value)}><option value="">{t("sort_popular")}</option><option value="new">{t("sort_new")}</option></select></div>
      {!page ? <div className="pl-grid" aria-hidden="true">{Array.from({ length: 6 }, (_, i) => <i key={i} className="sk" style={{ height: 250 }} />)}</div> : !page.items.length ? <Empty icon={<Puzzle size={28} />} title={t(q || tag ? "nothing_found" : "pl_none")} sub={t("pl_none_d")}><button type="button" className="btn primary" onClick={() => go("/app/plugins/create")}><Plus size={17} />{t("pl_make")}</button></Empty>
        : <div className="pl-grid">{page.items.map((x) => <a key={x.id} href={"/app/plugins/" + x.id} className="pl-card" onClick={(e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); go("/app/plugins/" + x.id); }}><span className="pl-shot"><img src={x.shots[0]} alt="" loading="lazy" decoding="async" />{have.some((y) => y.id === String(x.id)) && <em>{t("pl_inst")}</em>}</span><b>{x.name}</b><small className="pl-by">{t("workshop_by", { name: x.ownerName })}</small><p>{x.about}</p><Tags tags={x.tags} /><span className="pl-foot"><Heavy level={x.level} bytes={x.size} /><span>{x.mobile ? <MonitorSmartphone size={15} aria-label={t("pl_both")} /> : <Monitor size={15} aria-label={t("pl_pc")} />}<Download size={14} aria-hidden="true" />{x.installs}</span></span></a>)}</div>}
      {page?.more && <button type="button" className="btn ghost" onClick={() => void load(true)}>{t("more")}</button>}
    </>
  );
}
const GetApp = () => { const t = useT(); return <div className="pl-app"><MonitorSmartphone size={24} /><span>{t("pl_app")}</span><a className="btn small" href="/downloads" target="_blank" rel="noopener">{t("pl_get_app")}</a></div>; };

function One({ id }: { id: number }) {
  const t = useT(), [x, setX] = useState<(Pub & { removed: boolean }) | null>(null), [err, setErr] = useState(""), [ask, setAsk] = useState(false), [at, setAt] = useState(0), [busy, setBusy] = useState(false), mine = useInstalled((s) => s.list.find((y) => y.id === String(id)));
  useEffect(() => { let on = true; api<{ plugin: Pub & { removed: boolean } }>("/api/v2/plugins/" + id).then((r) => on && setX(r.plugin), (e) => on && setErr(e instanceof ApiError ? e.code : "server_error")); return () => { on = false; }; }, [id]);
  if (err) return <Empty icon={<Puzzle size={28} />} title={t("not_found_title")} sub={errText(err)}><button type="button" className="btn" onClick={() => go("/app/plugins", { replace: true })}>{t("pl_shop")}</button></Empty>; if (!x) return <div className="page-body"><Spinner /></div>;
  const phoneBad = !!android && !x.mobile, get = async () => { setBusy(true); if (await act(engine().then((e) => e.install(id)))) toast({ kind: "ok", title: t("pl_ready", { name: x.name }) }); setBusy(false); setAsk(false); };
  return (
    <div className="page-body pl-one">
      <div className="pl-pics"><button type="button" className="pl-big" onClick={() => setAt((at + 1) % x.shots.length)} aria-label={t("photo")}><img src={x.shots[at]} alt="" /></button><div>{x.shots.map((s, i) => <button key={s} type="button" aria-label={`${t("photo")} ${i + 1}`} aria-pressed={i === at} onClick={() => setAt(i)}><img src={s} alt="" /></button>)}</div></div>
      <div className="pl-main">
        <h2>{x.name}</h2><button type="button" className="pl-who" onClick={() => openDialog({ kind: "profile", login: x.owner })}><Avatar login={x.owner} name={x.ownerName} size={26} />{x.ownerName}</button>
        <Tags tags={x.tags} />
        <div className="row pl-acts">{x.removed ? <p className="note">{t("pl_st_removed")}</p> : !canInstall ? <a className="btn primary" href="/downloads" target="_blank" rel="noopener"><Download size={17} />{t("pl_get_app")}</a> : mine ? <><Switch label={t("pl_use")} on={mine.on} onChange={(v) => void engine().then((e) => e.turn(mine.key, v))} /><span>{t("pl_inst")}</span><More x={mine} /></> : <button type="button" className="btn primary" disabled={phoneBad || busy} onClick={() => setAsk(true)}><Download size={17} />{t("pl_get")}</button>}{x.mine && <button type="button" className="btn" onClick={() => go("/app/plugins/edit-" + x.id)}><Pencil size={16} />{t("edit")}</button>}</div>
        {!canInstall && <p className="dim small">{t("pl_app")}</p>}
        <dl className="pl-facts"><div><dt>{t("pl_weight")}</dt><dd><Heavy level={x.level} bytes={x.size} big /></dd></div><div><dt>{t("pl_where")}</dt><dd>{x.mobile ? <><MonitorSmartphone size={16} />{t("pl_both")}</> : <><Monitor size={16} />{t("pl_pc")}</>}</dd></div><div><dt>{t("pl_installs")}</dt><dd>{x.installs}</dd></div><div><dt>{t("version", { v: x.v })}</dt><dd>{fullDate(x.at)}</dd></div></dl>
        <p className="pre pl-text">{x.about}</p>{x.news && x.v > 1 && <><h4>{t("pl_news")}</h4><p className="pre pl-text">{x.news}</p></>}
        <h4>{t("pl_does")}</h4><Rights perms={x.perms} hosts={x.hosts} ports={x.ports} />
        {!x.mine && <button type="button" className="btn ghost small pl-report" onClick={() => openDialog({ kind: "report", login: x.owner, name: x.name })}>{t("report")}</button>}
      </div>
      <Sheet open={ask} onClose={() => setAsk(false)} title={t("pl_ask", { name: x.name })} className="plg-safe"><p>{t("pl_ask_d")}</p><Rights perms={x.perms} hosts={x.hosts} ports={x.ports} /><div className="row end"><button type="button" className="btn ghost" onClick={() => setAsk(false)}>{t("cancel")}</button><button type="button" className="btn primary" disabled={busy} onClick={get}>{busy ? <Spinner /> : t("pl_get")}</button></div></Sheet>
    </div>
  );
}

// ---------- installed on this device ----------
function More({ x }: { x: Installed }) {
  const t = useT(), [set, setSet] = useState(false), has = Object.keys(x.settings || {}).length > 0;
  return <>{has && <IconBtn label={t("settings")} onClick={() => setSet(true)}><Settings2 size={19} /></IconBtn>}<IconBtn label={t("remove")} onClick={async () => { if (await confirm(t("pl_remove_q", { name: x.name }), t("remove"))) void act(engine().then((e) => e.remove(x.key))); }}><Trash2 size={18} /></IconBtn><Sheet open={set} onClose={() => setSet(false)} title={x.name} className="plg-safe"><SetForm k={x.key} /></Sheet></>;
}
export function SetForm({ k }: { k: string }) {
  const x = useInstalled((s) => s.list.find((y) => y.key === k)); if (!x) return null; const put = (n: string, v: unknown) => void engine().then((e) => e.setSetting(k, n, v));
  return <div className="stack pl-set">{Object.entries(x.settings || {}).map(([n, d]) => { const v = x.saved?.[n] ?? d.value, lab = <span>{d.label}{d.about && <small>{d.about}</small>}</span>; return d.type === "area" ? <label key={n} className="pl-area">{lab}<textarea className="plain" rows={4} maxLength={20000} defaultValue={String(v)} onBlur={(e) => put(n, e.target.value)} /></label> : <div key={n} className="set-row">{lab}{d.type === "switch" ? <Switch label={d.label} on={!!v} onChange={(y) => put(n, y)} /> : d.type === "select" ? <select value={String(v)} aria-label={d.label} onChange={(e) => put(n, e.target.value)}>{d.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select> : d.type === "slider" ? <span className="range"><input type="range" min={d.min} max={d.max} step={d.step} value={Number(v)} aria-label={d.label} onChange={(e) => put(n, +e.target.value)} /><b>{String(v)}</b></span> : d.type === "color" ? <input type="color" value={/^#[0-9a-f]{6}$/i.test(String(v)) ? String(v) : "#00ff88"} aria-label={d.label} onChange={(e) => put(n, e.target.value)} /> : d.type === "key" ? <KeyBox v={String(v || "")} set={(b) => put(n, b)} label={d.label} /> : <input className="plain" type={d.type === "number" ? "number" : "text"} defaultValue={String(v)} aria-label={d.label} maxLength={2000} onBlur={(e) => put(n, d.type === "number" ? Number(e.target.value) || 0 : e.target.value)} />}</div>; })}</div>;
}
function KeyBox({ v, set, label }: { v: string; set: (b: string) => void; label: string }) { const t = useT(), [on, setOn] = useState(false), stop = useRef<(() => void) | null>(null); useEffect(() => () => stop.current?.(), []); return <button type="button" className="btn small" aria-label={label} onClick={() => { if (on) return; setOn(true); stop.current = catchKey((b) => { setOn(false); stop.current = null; if (b) set(b); }, () => {}); }}><Keyboard size={16} />{on ? "…" : keyNames(v, t).join(" + ") || t("pl_no_key")}</button>; }
function Mine() {
  const t = useT(), { list, ready, state, newer, master, log } = useInstalled(), [up, setUp] = useState<{ x: Installed; p: Pub } | null>(null), [busy, setBusy] = useState(false);
  const look = async (x: Installed) => { try { setUp({ x, p: (await api<{ plugin: Pub }>("/api/v2/plugins/" + x.id)).plugin }); } catch (e) { fail(e); } };
  const why = (x: Installed) => (x.off === "removed" ? t("pl_st_removed") : state[x.key]?.run === "stuck" ? t("pl_stuck_d") : state[x.key]?.run === "err" ? state[x.key].err || "" : "");
  if (!ready) return <Spinner />; const real = list.filter((x) => !x.test);
  return (
    <>
      {!canInstall && <GetApp />}
      {real.length > 0 && <div className="set"><div className="set-row"><span><b>{t("pl_master")}</b><small>{t("pl_master_d")}</small></span><Switch label={t("pl_master")} on={master} onChange={setMaster} /></div></div>}
      {real.map((x) => <div key={x.key} className="pl-it" data-off={!x.on || !master || undefined}><a href={"/app/plugins/" + x.id} onClick={(e) => { e.preventDefault(); go("/app/plugins/" + x.id); }}><img src={x.shot} alt="" loading="lazy" /><span><b>{x.name}</b><small>{t("workshop_by", { name: x.ownerName })} · {t("version", { v: x.v })}</small><Heavy level={x.level} bytes={x.size} />{why(x) && <small className="bad">{why(x).split("\n")[0].slice(0, 200)}</small>}</span></a>
        {newer[x.key] && <button type="button" className="btn primary small" onClick={() => void look(x)}>{t("update_now")}</button>}{log.some((l) => l.id === x.key && l.k !== "ready") && <IconBtn label={t("pl_log")} onClick={(e) => openMenu(e.currentTarget, log.filter((l) => l.id === x.key && l.k !== "ready").slice(-12).map((l) => ({ label: l.x.slice(0, 160) })))}><SquareTerminal size={18} /></IconBtn>}
        <More x={x} /><Switch label={`${t("pl_use")}: ${x.name}`} on={x.on} disabled={x.off === "removed"} onChange={(v) => void engine().then((e) => e.turn(x.key, v))} /></div>)}
      {!real.length && <Empty icon={<Puzzle size={28} />} title={t("pl_empty_inst")} sub={t("pl_empty_inst_d")}><button type="button" className="btn primary" onClick={() => go("/app/plugins", { replace: true })}>{t("pl_shop")}</button></Empty>}
      <Sheet open={!!up} onClose={() => setUp(null)} title={up ? `${up.x.name}: ${t("version", { v: up.p.v })}` : ""} className="plg-safe">{up && <><p>{t("pl_up_d")}</p>{up.p.news && <p className="pre note">{up.p.news}</p>}<Rights perms={up.p.perms} hosts={up.p.hosts} ports={up.p.ports} fresh={(p) => !up.x.perms.includes(p)} /><div className="row end"><button type="button" className="btn ghost" onClick={() => setUp(null)}>{t("cancel")}</button><button type="button" className="btn primary" disabled={busy} onClick={async () => { setBusy(true); await act(engine().then((e) => e.install(up.p.id, true))); setBusy(false); setUp(null); }}>{t("update_now")}</button></div></>}</Sheet>
    </>
  );
}

// ---------- made by me ----------
const ST = { pending: "pl_st_pending", live: "pl_st_live", declined: "pl_st_declined" } as const;
function Made() {
  const t = useT(), [l, setL] = useState<{ items: Version[][]; max: number } | null>(null), load = () => api<{ items: Version[][]; max: number }>("/api/v2/plugins/mine").then(setL, fail);
  useEffect(() => { void load(); }, []); if (!l) return <Spinner />;
  return (
    <>
      <div className="pl-app"><Wrench size={24} /><span>{t("pl_mine_d")}</span><a className="btn small" href="/plugins" target="_blank" rel="noopener">{t("pl_guide")}</a></div>
      {l.items.map((vs) => { const top = vs[0], live = vs.find((v) => v.vid === v.live), gone = top.removed; return <div key={top.id} className="pl-it"><a href={live ? "/app/plugins/" + top.id : "/app/plugins/edit-" + top.id} onClick={(e) => { e.preventDefault(); go(live ? "/app/plugins/" + top.id : "/app/plugins/edit-" + top.id); }}><img src={top.shots[0]} alt="" loading="lazy" /><span><b>{top.name}</b>{gone ? <small className="bad">{t("pl_st_removed")}{live?.note ? ": " + live.note : ""}</small> : vs.map((v) => <small key={v.vid} className={v.status === "declined" ? "bad" : v.status === "live" ? "good" : ""}>{t("version", { v: v.v })}: {t(ST[v.status])}{v.status === "declined" && v.note ? ". " + v.note : ""}</small>)}<small>{t("pl_installs")}: {top.installs}</small></span></a>
        {!gone && <IconBtn label={t("edit")} onClick={() => go("/app/plugins/edit-" + top.id)}><Pencil size={18} /></IconBtn>}<IconBtn label={t("del")} onClick={async () => { if (await confirm(t("pl_del_q", { name: top.name }), t("del"))) { await act(api("/api/v2/plugins/" + top.id, undefined, "DELETE")); void load(); } }}><Trash2 size={18} /></IconBtn></div>; })}
      {!l.items.length && <Empty icon={<Puzzle size={28} />} title={t("pl_empty_mine")} sub={t("pl_empty_mine_d")}><button type="button" className="btn primary" onClick={() => go("/app/plugins/create")}><Plus size={17} />{t("pl_make")}</button></Empty>}
    </>
  );
}
// Settings, Plugins: a door to the page, and the switch that turns all of them off.
export function PluginSettings() {
  const t = useT(), me = useStore((s) => s.me!.login), { list, master } = useInstalled(), n = list.filter((x) => !x.test).length; useEffect(guard, []); useEffect(() => { if (!useInstalled.getState().ready) void loadAll(me).catch(() => {}); }, [me]);
  const Row = ({ to, k, d, icon, end }: { to: string; k: Key; d?: ReactNode; icon: ReactNode; end?: ReactNode }) => <button type="button" className="set-btn" onClick={() => go("/app/plugins" + to)}>{icon}<span>{t(k)}{d && <small>{d}</small>}</span>{end}</button>;
  return <div className="plg-safe stack"><div className="set"><Row to="" k="pl_shop" d={t("pl_shop_d")} icon={<Puzzle size={18} />} /><Row to="/installed" k="pl_inst" icon={<Play size={18} />} end={n ? <b className="badge quiet">{n}</b> : null} /><Row to="/create" k="pl_make" d={t("pl_mine_d")} icon={<Wrench size={18} />} /></div><div className="set"><div className="set-row"><span><b>{t("pl_master")}</b><small>{t("pl_master_d")}</small></span><Switch label={t("pl_master")} on={master} onChange={setMaster} /></div></div></div>;
}

