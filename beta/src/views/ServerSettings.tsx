// The settings of a server, laid out like the app's own: the sections on the left, one page at a time beside them.
// On a phone the sections come first. Every section is there only for those whose roles allow it; the server checks again.
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ArrowDown, ArrowLeft, ArrowUp, Ban, Bot, ChartColumn, Check, ChevronRight, Compass, Copy, Crown, FolderPlus, Hash, ImageIcon, ImagePlus, KeyRound, LayoutGrid, Link2, List, Lock, LogOut, MessageCircle, Pencil, Plus, Podcast, Search, Shield, SmilePlus, Trash2, UserMinus, UserPlus, Users, VenetianMask, Volume2 } from "lucide-react";
import { act, fail, loadServers, toast, useStore } from "../lib/store";
import { api, ApiError } from "../lib/api";
import { go } from "../lib/router";
import { getLang, plural, t as tr, useT, type Key } from "../lib/i18n";
import { fullDate } from "../lib/format";
import { can, catName, grouped, hue, layoutOf, PERM, setPersona, step, stepCat, type Layout, type Perm } from "../lib/servers";
import type { Cat, Status } from "../lib/types";
import { Field } from "../bencho/Field";
import { Switch } from "../bencho/Switch";
import { Avatar, confirm, Empty, IconBtn, usePhone } from "../ui/ui";
import { Glide } from "../ui/Glide";
import { SkRows } from "../ui/Skeleton";
import { asUrl, cropped, moves, pickImage } from "../ui/image";
import { openEmoji } from "./Emoji";
import { copy } from "./Message";
import { asAdult, openDialog } from "./Dialogs";
import { Adult, Banner, ChIcon } from "./ServerList";
import { Photo, picture } from "./Servers";
import { Card, Row, Tile } from "./Settings";

type Role = { id: number; name: string; color: string; pos: number; perms: number; everyone: boolean };
type Chan = { id: number; voice: boolean; stage: boolean; seats: number; speaks: number[] | null; name: string; topic: string | null; cat: number | null; sees: number[] | null; writes: number[] | null; emoji: string; pic: boolean; nsfw: boolean; own?: string };
type Member = { login: string; name: string; bot?: boolean; joined: number; status: Status; roles: number[]; top: number };
type Hook = { id: number; channel: number; name: string; about: string | null; uses: number[]; pic: boolean; creator: string; at: number; url: string };
type Data = { id: string; name: string; about: string | null; pic: boolean; banner: boolean; moving: boolean; made: number; listed: boolean; nsfw: boolean; owner: string; perms: number; top: number; forAll: number; cats: Cat[]; roles: Role[]; channels: Chan[]; members: Member[]; hooks: Hook[]; bans: { login: string; name: string; byLogin: string; at: number }[]; invites: { id: number; creator: string; at: number; max: number | null; uses: number; expires: number | null }[] };
type Tab = "general" | "discover" | "stats" | "channels" | "members" | "roles" | "invites" | "bans" | "hooks" | "bots";
export type SetProps = { id: string; tab?: Tab; edit?: string; cat?: number; channel?: string };
type P = { d: Data; base: string; edit: string; setEdit: (e: string) => void; open: (tab: Tab, edit?: string) => void; get: () => Promise<void>; run: (p: string, body: unknown, said?: boolean, method?: string) => Promise<boolean>; opt: SetProps; shut: () => void };

// [section, its name, icon, colour, who sees it (0 = every member), a heading above it]
const TABS: [Tab, Key, typeof Ban, number, number, Key?][] = [
  ["general", "sv_overview", LayoutGrid, 210, 0], ["channels", "sv_channels", List, 235, PERM.channels], ["discover", "discover", Compass, 160, PERM.manage], ["stats", "st_title", ChartColumn, 190, PERM.manage],
  ["members", "members", Users, 130, 0, "people"], ["roles", "sv_roles", Shield, 285, PERM.roles], ["invites", "sv_invites", Link2, 40, PERM.manage], ["bans", "sv_bans", Ban, 4, PERM.ban],
  ["hooks", "sv_hooks", VenetianMask, 330, PERM.hooks, "tab_bots"], ["bots", "sv_bots", Bot, 100, 0]];
const PANES = { general: Overview, channels: Channels, discover: Listing, stats: Stats, members: Members, roles: Roles, invites: Invites, bans: Bans, hooks: Hooks, bots: Bots };

export function ServerSettings({ shut, ...opt }: SetProps & { shut: () => void }) {
  const t = useT(), { id } = opt, phone = usePhone(), [d, setD] = useState<Data | null>(null), [tab, setTab] = useState<Tab | "">(opt.tab || (phone ? "" : "general")), [edit, setEdit] = useState(opt.edit || ""), base = "/api/v2/servers/" + id, me = useStore((s) => s.me!.login), mine = useStore((s) => s.servers.find((x) => x.id === id)), ready = useStore((s) => s.servers.length > 0), main = useRef<HTMLDivElement>(null);
  const get = useCallback(async () => { try { setD(await api<Data>(base)); } catch (e) { if (e instanceof ApiError && e.status === 404) shut(); else fail(e); } }, [base]);
  useEffect(() => { void get(); }, [get, mine]);   // also after a change by somebody else
  useEffect(() => { if (ready && !mine) shut(); }, [mine, ready]);
  useEffect(() => { main.current?.scrollTo(0, 0); }, [tab, edit]);
  const run = async (p: string, body: unknown, said = true, method?: string) => { const ok = await act(api(base + p, body, method), said ? t("saved") : undefined); await get(); return ok; };
  if (!d) return <div className="set-wrap sv-wait"><SkRows n={6} size={40} /></div>;
  const tabs = TABS.filter((x) => !x[4] || d.perms & x[4]), one = tabs.find((x) => x[0] === tab) || (phone ? undefined : tabs[0]), open = (k: Tab, e = "") => { setTab(k); setEdit(e); }, p: P = { d, base, edit, setEdit, open, get, run, opt, shut }, V = one && PANES[one[0]];
  const leave = d.owner === me
    ? <button type="button" className="bad" onClick={async () => { if (await confirm(t("delete_group_q", { name: d.name }), t("sv_delete")) && await act(api(base, undefined, "DELETE"))) { shut(); loadServers(); } }}><Tile h={0}><Trash2 size={16} /></Tile><span>{t("sv_delete")}</span></button>
    : <button type="button" className="bad" onClick={async () => { if (await confirm(t("leave_q", { name: d.name }), t("leave")) && await act(api(base + "/leave", {}))) shut(); }}><Tile h={0}><LogOut size={16} /></Tile><span>{t("sv_leave")}</span></button>;
  const nav = (
    <nav className="set-nav" aria-label={t("sv_settings")}>{!phone && <Glide of="[aria-current]" />}
      <div className="sv-who"><Avatar server={d.id} name={d.name} size={phone ? 56 : 40} /><span><b>{d.name}</b><small>{plural(d.members.length, "members_one", "members_few", "members_many")}</small></span></div>
      {tabs.map(([k, l, Icon, h, , cap]) => [cap && <h4 key={cap}>{t(cap)}</h4>, <button key={k} type="button" aria-current={one?.[0] === k ? "page" : undefined} data-autofocus={one?.[0] === k || undefined} onClick={() => open(k)}><Tile h={h}><Icon size={16} /></Tile><span>{t(l)}</span>{phone && <ChevronRight size={17} />}</button>])}
      {leave}
    </nav>
  );
  const pane = V && <div className="set-main"><header>{(phone || edit) && <IconBtn label={t("back")} tip={false} onClick={() => (edit ? setEdit("") : setTab(""))}><ArrowLeft size={20} /></IconBtn>}<h3>{t(one[1])}</h3></header><div className="set-body sv-pane" key={one[0] + edit} data-pane={one[0]} ref={main}><V {...p} /></div></div>;
  return <div className="set-wrap" data-phone={phone || undefined}>{phone ? pane || nav : <>{nav}{pane}</>}</div>;
}
const Moves = ({ name, up, down, go: move }: { name: string; up: boolean; down: boolean; go: (up: boolean) => void }) => { const t = useT(); return <span className="sv-moves"><button type="button" className="ib small" disabled={!up} aria-label={`${t("sv_up")}: ${name}`} onClick={() => move(true)}><ArrowUp size={15} /></button><button type="button" className="ib small" disabled={!down} aria-label={`${t("sv_down")}: ${name}`} onClick={() => move(false)}><ArrowDown size={15} /></button></span>; };
const Find = ({ q, set }: { q: string; set: (q: string) => void }) => { const t = useT(); return <label className="find-in"><Search size={16} /><input value={q} onChange={(e) => set(e.target.value)} placeholder={t("search")} aria-label={t("search")} /></label>; };
const Lead = ({ children }: { children: ReactNode }) => <p className="dim small sv-lead">{children}</p>;

// ---------- overview ----------
const BAN_CAP = 3.6e6;   // a moving banner goes up as it is; as text it has to stay under the server's 5 MB
function Overview({ d, run }: P) {
  const t = useT(), boss = can(d, "manage"), [name, setName] = useState(d.name), [about, setAbout] = useState(d.about || ""), [film, setFilm] = useState<{ file: File; url: string } | null>(null), [busy, setBusy] = useState(false), owner = d.members.find((m) => m.login === d.owner);
  useEffect(() => () => { if (film) URL.revokeObjectURL(film.url); }, [film]);
  const put = async (f: File, moving: boolean) => {
    setBusy(true);
    try { const still = await cropped(f, 1200, 400); if (await run("", moving ? { banner: await asUrl(f), still } : { banner: still })) setFilm(null); } catch { fail(new ApiError("bad_image", 0, null)); } setBusy(false);
  };
  const pick = async () => { const f = await pickImage(); if (!f) return; if (await moves(f)) setFilm({ file: f, url: URL.createObjectURL(f) }); else void put(f, false); };
  return (
    <>
      <div className="sv-front" style={{ "--h": hue(d.name) } as React.CSSProperties}><span className="sv-front-ban">{d.banner && <Banner id={d.id} />}</span>
        {boss && <span className="sv-front-do"><button type="button" className="btn small" disabled={busy} onClick={() => void pick()}><ImagePlus size={15} />{t(d.banner ? "change_banner" : "sv_banner")}</button>{d.banner && <IconBtn label={t("remove_banner")} onClick={() => void run("", { banner: "" })}><Trash2 size={16} /></IconBtn>}</span>}
        {boss ? <Photo onPick={(avatar) => void run("", { avatar })}><Avatar server={d.id} name={d.name} size={84} /></Photo> : <Avatar server={d.id} name={d.name} size={84} />}
        <span className="sv-front-tx"><b>{d.name}{d.nsfw && <Adult />}</b><small>{plural(d.members.length, "members_one", "members_few", "members_many")}</small></span></div>
      {boss && <Lead>{t("sv_ban_d")}</Lead>}
      {film && <Card title={t("sv_moves")}><img className="sv-film" src={film.url} alt="" />{film.file.size > BAN_CAP && <p className="dim small">{t("sv_moves_big", { n: 3.6 })}</p>}<div className="row"><button type="button" className="btn primary small" disabled={busy || film.file.size > BAN_CAP} onClick={() => void put(film.file, true)}>{t("sv_moves_yes")}</button><button type="button" className="btn small" disabled={busy} onClick={() => void put(film.file, false)}>{t("sv_moves_no")}</button><button type="button" className="btn ghost small" onClick={() => setFilm(null)}>{t("cancel")}</button></div></Card>}
      {boss ? <form className="set sv-form" onSubmit={(e) => { e.preventDefault(); void run("", { name, about }); }}><Field label={t("sv_name")} value={name} maxLength={64} required onChange={(e) => setName(e.target.value)} /><textarea className="plain" rows={3} maxLength={300} value={about} placeholder={t("description")} aria-label={t("description")} onChange={(e) => setAbout(e.target.value)} /><div className="row end"><small className="dim">{about.length}/300</small><button className="btn primary small" disabled={!name.trim() || (name.trim() === d.name && about.trim() === (d.about || ""))}>{t("save")}</button></div></form> : d.about && <Card title={t("description")}><p className="pre">{d.about}</p></Card>}
      <Card>{owner && <div className="set-row"><span><b>{t("owner")}</b></span><button type="button" className="sv-link-who" onClick={() => openDialog({ kind: "profile", login: owner.login })}><Avatar login={owner.login} name={owner.name} size={26} />{owner.name}</button></div>}{d.made > 0 && <Row title={t("sv_made")}><span className="dim">{fullDate(d.made)}</span></Row>}</Card>
    </>
  );
}
function Listing({ d, run }: P) {
  const t = useT();
  return <Card><Row title={t("sv_listed")} sub={t("sv_listed_d")}><Switch on={d.listed} label={t("sv_listed")} onChange={(listed) => void run("", { listed }, false)} /></Row><Row title={t("sv_adult")} sub={t("sv_adult_d")}><Switch on={d.nsfw} label={t("sv_adult")} onChange={(nsfw) => void asAdult(nsfw, async (asked) => { await run("", { nsfw }, false); if (asked) openDialog({ kind: "svset", id: d.id, tab: "discover" }); })} /></Row></Card>;
}
// The server in numbers, for whoever runs it.
type Nums = Record<"people" | "bots" | "text" | "voice" | "messages" | "roles" | "bans", number>;
const NUMS: [keyof Nums, Key][] = [["people", "st_people"], ["messages", "st_messages"], ["text", "st_text"], ["voice", "st_voice"], ["roles", "sv_roles"], ["bots", "st_bots"], ["bans", "sv_bans"]];
function Stats({ base, d }: P) {
  const t = useT(), [n, setN] = useState<Nums | null>(null); useEffect(() => { let on = true; api<Nums>(base + "/stats").then((x) => on && setN(x), () => {}); return () => { on = false; }; }, [base, d]);
  return <dl className="sv-nums">{NUMS.map(([k, l]) => <div key={k}><dt>{t(l)}</dt><dd>{n ? n[k].toLocaleString(getLang()) : "…"}</dd></div>)}</dl>;
}

// ---------- channels and the headings above them ----------
const NEW = ["new", "voice", "stage"], KIND = (c: { voice: boolean; stage?: boolean }) => (c.stage ? "stage" : c.voice ? "voice" : "new"), ICON = { new: Hash, voice: Volume2, stage: Podcast }, KNAME: Record<string, Key> = { new: "sv_add_text", voice: "sv_add_voice", stage: "sv_add_stage" }, KSUB: Record<string, Key> = { new: "sv_text_d", voice: "sv_voice_d", stage: "sv_stage_d" };
const Sign = ({ c, size }: { c: Chan; size: number }) => { const I = ICON[KIND(c) as keyof typeof ICON]; return <ChIcon c={{ ...c, id: String(c.id) }} size={size}><I size={size} /></ChIcon>; };
function Channels({ d, edit, setEdit, run, opt }: P) {
  const t = useT(), one = d.channels.find((c) => String(c.id) === edit), [cat, setCat] = useState<number | null>(opt.cat || null);
  if (one || NEW.includes(edit)) return <Channel key={edit} d={d} c={one} kind={one ? KIND(one) : edit} cat={cat} run={run} back={() => setEdit("")} />;
  const l = layoutOf(d.cats, d.channels, (c) => c.cat), send = (x: Layout | null) => { if (x) void run("/layout", x, false); }, add = (kind: string, k: number | null) => { setCat(k); setEdit(kind); };
  return (
    <>
      <Lead>{t("sv_ch_lead")}</Lead>
      <div className="row sv-new">{NEW.map((k) => { const I = ICON[k as keyof typeof ICON]; return <button key={k} type="button" className="btn small" onClick={() => add(k, null)}><I size={16} />{t(KNAME[k])}</button>; })}<button type="button" className="btn small" onClick={() => openDialog({ kind: "svcat", id: d.id, from: true })}><FolderPlus size={16} />{t("sv_new_cat")}</button></div>
      {grouped(d.cats, d.channels, (c) => c.cat).map((g) => (g.cat || g.list.length > 0) && <div key={g.key} className="set sv-cat">
        {g.cat && <header><b>{catName(g.cat)}</b><IconBtn label={`${t("sv_new_ch")}: ${catName(g.cat)}`} className="small" onClick={() => add("new", g.id)}><Plus size={16} /></IconBtn><IconBtn label={t("edit")} className="small" onClick={() => openDialog({ kind: "svcat", id: d.id, cat: g.cat, from: true })}><Pencil size={15} /></IconBtn><IconBtn label={t("sv_cat_del")} className="small" onClick={async () => { if (await confirm(t("sv_cat_del_q", { name: catName(g.cat!) }), t("del"))) void run("/cats/" + g.id, undefined, false, "DELETE"); }}><Trash2 size={15} /></IconBtn><Moves name={catName(g.cat)} up={!!stepCat(l, g.id!, true)} down={!!stepCat(l, g.id!, false)} go={(up) => send(stepCat(l, g.id!, up))} /></header>}
        {g.list.map((c) => <div key={c.id} className="person"><button type="button" className="person-go" onClick={() => setEdit(String(c.id))}><i className="sv-ic"><Sign c={c} size={18} /></i><span><b>{c.name}{c.nsfw && <Adult />}{c.sees && <Lock size={13} className="dim" />}</b>{(c.topic || c.own) && <small>{[c.own && "\u200e@" + c.own, c.topic].filter(Boolean).join(" · ")}</small>}</span></button><Moves name={c.name} up={!!step(l, c.id, true)} down={!!step(l, c.id, false)} go={(up) => send(step(l, c.id, up))} /></div>)}
        {!g.list.length && <p className="dim small">{t("sv_no_ch")}</p>}</div>)}
      {!d.cats.length && !d.channels.length && <Empty icon={<Hash size={26} />} title={t("sv_no_ch")} />}
    </>
  );
}
// A few roles out of all of them.
function Pick({ d, v, set }: { d: Data; v: number[]; set: (v: number[]) => void }) {
  const t = useT(), roles = d.roles.filter((r) => !r.everyone);
  return roles.length ? <div className="chips">{roles.map((r) => { const on = v.includes(r.id); return <button key={r.id} type="button" className="chip sv-role" role="checkbox" aria-checked={on} style={{ "--rc": r.color || undefined } as React.CSSProperties} onClick={() => set(on ? v.filter((x) => x !== r.id) : [...v, r.id])}><i>{on && <Check size={12} strokeWidth={3} />}</i>{r.name}</button>; })}</div> : <p className="dim small">{t("sv_no_roles")}</p>;
}
// Which roles: null = everyone, a list = only these (and whoever manages the server).
const Which = ({ d, title, sub, v, set }: { d: Data; title: string; sub: string; v: number[] | null; set: (v: number[] | null) => void }) => <><Row title={title} sub={sub}><Switch on={!!v} label={title} onChange={(on) => set(on ? [] : null)} /></Row>{v && <Pick d={d} v={v} set={set} />}</>;
const SEATS = [2, 5, 10, 25, 50, 99];
function Channel({ d, c, kind: k0, cat: cat0, run, back }: { d: Data; c?: Chan; kind: string; cat: number | null; run: P["run"]; back: () => void }) {
  const t = useT(), [kind, setKind] = useState(k0), voice = kind !== "new", stage = kind === "stage", Icon = ICON[kind as keyof typeof ICON];
  const [name, setName] = useState(c?.name || ""), [topic, setTopic] = useState(c?.topic || ""), [cat, setCat] = useState(c ? c.cat || 0 : cat0 || 0), [sees, setSees] = useState(c?.sees || null), [writes, setWrites] = useState(c?.writes || null), [speaks, setSpeaks] = useState(c?.speaks || []), [seats, setSeats] = useState(c?.seats || 0), [nsfw, setNsfw] = useState(!!c?.nsfw), [icon, setIcon] = useState<string | undefined>(), look = icon === undefined ? { id: String(c?.id), emoji: c?.emoji, pic: c?.pic } : /^data:/.test(icon) ? {} : { emoji: icon }, [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => { e.preventDefault(); if (busy) return; setBusy(true); const ok = await run(c ? "/channels/" + c.id : "/channels", { name, topic, cat: cat || null, sees, writes, speaks: stage ? speaks : null, seats: voice ? seats : 0, voice, stage, nsfw, icon }); setBusy(false); if (ok) back(); };
  return (
    <form className="stack" onSubmit={submit}>
      {!c && <div className="sv-kinds" role="radiogroup" aria-label={t("sv_new_ch")}>{NEW.map((k) => { const I = ICON[k as keyof typeof ICON]; return <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)}><I size={20} /><b>{t(KNAME[k])}</b><small>{t(KSUB[k])}</small></button>; })}</div>}
      <Field label={t(stage ? "sv_stage_name" : voice ? "sv_voice_name" : "sv_text_name")} value={name} maxLength={48} required onChange={(e) => setName(e.target.value)} />
      <Field label={t("sv_topic")} value={topic} maxLength={200} onChange={(e) => setTopic(e.target.value)} />
      <Card><Row title={t("sv_in_cat")}><select value={cat} aria-label={t("sv_in_cat")} onChange={(e) => setCat(Number(e.target.value))}><option value={0}>{t("sv_cat_none")}</option>{d.cats.map((k) => <option key={k.id} value={k.id}>{catName(k)}</option>)}</select></Row>
        <div className="ch-look"><i className="sv-ic">{icon?.startsWith("data:") ? <img className="ch-pic" src={icon} alt="" width={30} height={30} /> : <ChIcon c={look} size={24}><Icon size={22} /></ChIcon>}</i><span><b>{t("ch_icon")}</b><small className="dim">{t("ch_icon_d")}</small></span>
          <span className="row"><button type="button" className="btn small" onClick={(e) => openEmoji(e.currentTarget, setIcon)}><SmilePlus size={16} />{t("emoji")}</button><button type="button" className="btn small" onClick={() => void picture(96).then((x) => x && setIcon(x))}><ImageIcon size={16} />{t("photo")}</button>{(icon || (icon === undefined && (c?.emoji || c?.pic))) && <IconBtn label={t("remove")} onClick={() => setIcon("")}><Trash2 size={16} /></IconBtn>}</span></div></Card>
      {stage && <Card title={t("sv_speakers")}><p className="dim small">{t("sv_speakers_d")}</p><Pick d={d} v={speaks} set={setSpeaks} /></Card>}
      {voice && <Card><Row title={t(stage ? "sv_seats_stage" : "sv_seats")} sub={t(stage ? "sv_seats_stage_d" : "sv_seats_d")}><select value={seats} aria-label={t("sv_seats")} onChange={(e) => setSeats(Number(e.target.value))}>{[...new Set([0, seats, ...SEATS])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n || t("sv_nolimit")}</option>)}</select></Row></Card>}
      <Card><Which d={d} title={t("sv_private")} sub={t(voice ? "sv_private_v" : "sv_private_d")} v={sees} set={setSees} />{!voice && <Which d={d} title={t("sv_readonly")} sub={t("sv_readonly_d")} v={writes} set={setWrites} />}{!d.nsfw && <Row title={t("ch_adult")} sub={t("sv_adult_d")}><Switch on={nsfw} label={t("ch_adult")} onChange={(on) => void asAdult(on, (asked) => (asked ? openDialog({ kind: "svset", id: d.id, tab: "channels", edit: c ? String(c.id) : kind }) : setNsfw(on)))} /></Row>}</Card>
      <div className="row end sv-foot">{c && <button type="button" className="btn ghost bad sv-left" onClick={async () => { if (await confirm(t("delete_group_q", { name: c.name }), t("del")) && await run("/channels/" + c.id, undefined, false, "DELETE")) back(); }}><Trash2 size={16} />{t("del")}</button>}<button type="button" className="btn ghost" onClick={back}>{t("cancel")}</button><button className="btn primary" disabled={busy || !name.trim()}>{t(c ? "save" : "create")}</button></div>
    </form>
  );
}

// ---------- roles ----------
type Right = [Perm, Key, Key];
const RIGHTS: [Key, Right[]][] = [
  ["sp_g_all", [["admin", "sp_admin", "sp_admin_d"], ["manage", "sp_manage", "sp_manage_d"], ["channels", "sp_channels", "sp_channels_d"], ["roles", "sp_roles", "sp_roles_d"], ["hooks", "sp_hooks", "sp_hooks_d"]]],
  ["people", [["invite", "sp_invite", "sp_invite_d"], ["kick", "sp_kick", "sp_kick_d"], ["ban", "sp_ban", "sp_ban_d"]]],
  ["sv_text", [["write", "sp_write", "sp_write_d"], ["all", "sp_all", "sp_all_d"], ["messages", "sp_messages", "sp_messages_d"]]],
  ["sv_voice", [["join", "sp_join", "sp_join_d"], ["voice", "sp_voice", "sp_voice_d"]]]];
const COLORS = ["#e5484d", "#f76b15", "#ffb224", "#46a758", "#12a594", "#0090ff", "#6e56cf", "#d6409f"];
function Roles({ d, edit, setEdit, run }: P) {
  const t = useT(), one = d.roles.find((r) => String(r.id) === edit), list = d.roles.filter((r) => !r.everyone), all = d.roles.find((r) => r.everyone);
  if (one || edit === "new") return <RoleEdit key={edit} d={d} r={one} run={run} back={() => setEdit("")} />;
  const row = (r: Role, i: number) => { const n = d.members.filter((m) => m.roles.includes(r.id)).length; return <div key={r.id} className="person"><button type="button" className="person-go" onClick={() => setEdit(String(r.id))}><i className="sv-ic"><Shield size={18} style={r.color ? { color: r.color } : undefined} /></i><span><b>{r.name}</b><small>{r.everyone ? t("sv_everyone_d") : plural(n, "members_one", "members_few", "members_many")}</small></span></button>{!r.everyone && <Moves name={r.name} up={i > 0 && list[i - 1].pos < d.top} down={i < list.length - 1 && r.pos < d.top} go={(up) => void run(`/roles/${r.id}/move`, { up }, false)} />}</div>; };
  return <><Lead>{t("sv_roles_d")}</Lead><div className="row"><button type="button" className="btn primary small" onClick={() => setEdit("new")}><Plus size={17} />{t("sv_new_role")}</button></div>{list.length > 0 && <Card>{list.map(row)}</Card>}{all && <Card>{row(all, 0)}</Card>}</>;
}
function RoleEdit({ d, r, run, back }: { d: Data; r?: Role; run: P["run"]; back: () => void }) {
  const t = useT(), [name, setName] = useState(r?.name || ""), [color, setColor] = useState(r?.color || ""), [perms, setPerms] = useState(r?.perms || 0), [busy, setBusy] = useState(false), high = !!r && r.pos >= d.top;
  const submit = async (e: FormEvent) => { e.preventDefault(); if (busy || high) return; setBusy(true); const ok = await run(r ? "/roles/" + r.id : "/roles", { name, color, perms }); setBusy(false); if (ok) back(); };
  return (
    <form className="stack" onSubmit={submit}>{high && <p className="dim">{t("sv_role_high")}</p>}
      <Field label={t("sv_role_name")} value={name} maxLength={48} required disabled={high} onChange={(e) => setName(e.target.value)} />
      {!r?.everyone && <div className="sv-colors" role="radiogroup" aria-label={t("sv_color")}>{["", ...COLORS].map((c) => <button key={c} type="button" role="radio" aria-checked={color === c} aria-label={c || t("sv_no_color")} disabled={high} style={c ? { background: c } : undefined} onClick={() => setColor(c)}>{color === c ? <Check size={15} /> : !c && <Ban size={15} />}</button>)}<label style={color && !COLORS.includes(color) ? { background: color } : undefined}><input type="color" value={color || "#888888"} disabled={high} aria-label={t("sv_own_color")} onChange={(e) => setColor(e.target.value)} /></label></div>}
      {RIGHTS.map(([cap, l]) => { const some = l.filter(([k]) => !r?.everyone || d.forAll & PERM[k]); return some.length > 0 && <Card key={cap} title={t(cap)}>{some.map(([k, n, s]) => { const mine = !!(d.perms & PERM[k]), over = k !== "admin" && !!(perms & PERM.admin); return <Row key={k} title={t(n)} sub={t(s)}><Switch on={over || !!(perms & PERM[k])} disabled={high || !mine || over} label={t(n)} onChange={(on) => setPerms((p) => (on ? p | PERM[k] : p & ~PERM[k]))} /></Row>; })}</Card>; })}
      {r && !r.everyone && d.hooks.length > 0 && !(perms & (PERM.hooks | PERM.admin)) && <Card title={t("sv_role_hooks")}><p className="dim small">{t("sv_role_hooks_d")}</p>{d.hooks.map((h) => <Row key={h.id} title={<span className="sv-rname"><Avatar hook={h.id} name={h.name} size={26} />{h.name}</span>}><Switch on={h.uses.includes(r.id)} label={h.name} onChange={(on) => void run("/hooks/" + h.id, { uses: on ? [...h.uses, r.id] : h.uses.filter((x) => x !== r.id) }, false)} /></Row>)}</Card>}
      {r && !r.everyone && <Holders d={d} r={r} run={run} high={high} />}
      <div className="row end sv-foot">{r && !r.everyone && !high && <button type="button" className="btn ghost bad sv-left" onClick={async () => { if (await confirm(t("sv_role_del_q", { name: r.name }), t("del")) && await run("/roles/" + r.id, undefined, false, "DELETE")) back(); }}><Trash2 size={16} />{t("del")}</button>}<button type="button" className="btn ghost" onClick={back}>{t("cancel")}</button><button className="btn primary" disabled={busy || high || !name.trim()}>{t(r ? "save" : "create")}</button></div>
    </form>
  );
}
// Who has the role. Pressing somebody gives it or takes it away at once.
function Holders({ d, r, run, high }: { d: Data; r: Role; run: P["run"]; high: boolean }) {
  const t = useT(), [q, setQ] = useState(""), x = q.trim().toLowerCase(), has = (m: Member) => m.roles.includes(r.id), list = d.members.filter((m) => (x ? (m.name + " " + m.login).toLowerCase().includes(x) : has(m) || d.members.length <= 8)).sort((a, b) => Number(has(b)) - Number(has(a)) || a.name.localeCompare(b.name)).slice(0, 40);
  return <Card title={t("sv_role_who")}>{d.members.length > 8 && <Find q={q} set={setQ} />}{list.map((m) => <button key={m.login} type="button" className="person" role="checkbox" aria-checked={has(m)} disabled={high} onClick={() => void run("/members/" + m.login, { roles: has(m) ? m.roles.filter((i) => i !== r.id) : [...m.roles, r.id] }, false)}><Avatar login={m.login} name={m.name} size={34} /><span><b>{m.name}</b><small>&lrm;@{m.login}</small></span><i className="tick">{has(m) && <Check size={14} />}</i></button>)}{!list.length && <p className="dim small">{t(x ? "nothing_found" : "sv_role_nobody")}</p>}</Card>;
}

// ---------- members, bots among them ----------
const colorOf = (d: Data, m: Member) => d.roles.find((r) => r.color && m.roles.includes(r.id))?.color;
const rolesOf = (d: Data, m: Member) => d.roles.filter((r) => !r.everyone && m.roles.includes(r.id));
function People({ d, list, setEdit, me }: { d: Data; list: Member[]; setEdit: P["setEdit"]; me: string }) {
  const t = useT();
  return <Card>{list.map((m) => <button key={m.login} type="button" className="person" onClick={() => setEdit(m.login)}><Avatar login={m.login} name={m.name} size={38} status={m.login === me || m.bot ? undefined : m.status} /><span><b style={{ color: colorOf(d, m) }}>{m.name}{m.login === d.owner && <Crown size={13} aria-label={t("owner")} />}{m.bot && <em className="tag">{t("bot")}</em>}</b><small>&lrm;@{m.login}</small></span><span className="sv-tags">{rolesOf(d, m).slice(0, 3).map((r) => <em key={r.id} style={{ "--rc": r.color || undefined } as React.CSSProperties}>{r.name}</em>)}</span><ChevronRight size={17} /></button>)}{!list.length && <p className="dim">{t("nothing_found")}</p>}</Card>;
}
function Members({ d, edit, setEdit, run, shut }: P) {
  const t = useT(), me = useStore((s) => s.me!.login), [q, setQ] = useState(""), [role, setRole] = useState(0), one = d.members.find((m) => m.login === edit), roles = d.roles.filter((r) => !r.everyone);
  const list = useMemo(() => d.members.filter((m) => (!role || m.roles.includes(role)) && (m.name + " " + m.login).toLowerCase().includes(q.trim().toLowerCase())).sort((a, b) => b.top - a.top || a.name.localeCompare(b.name)), [d.members, q, role]);
  if (one) return <Man key={one.login} {...{ d, one, run, shut, me }} back={() => setEdit("")} />;
  return <><div className="sv-bar"><Find q={q} set={setQ} />{roles.length > 0 && <select value={role} aria-label={t("sv_roles")} onChange={(e) => setRole(Number(e.target.value))}><option value={0}>{t("sv_all_roles")}</option>{roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>}{can(d, "invite") && <button type="button" className="btn primary small" onClick={() => openDialog({ kind: "svinvite", id: d.id })}><UserPlus size={16} />{t("sv_invite")}</button>}</div><People {...{ d, list, setEdit, me }} /></>;
}
function Man({ d, one, run, shut, me, back }: { d: Data; one: Member; run: P["run"]; shut: () => void; me: string; back: () => void }) {
  const t = useT(), roles = d.roles.filter((r) => !r.everyone), below = one.top < d.top && one.login !== me && one.login !== d.owner, set = (id: number, on: boolean) => void run("/members/" + one.login, { roles: on ? [...one.roles, id] : one.roles.filter((x) => x !== id) }, false);
  return (
    <div className="stack">
      <div className="sv-top"><Avatar login={one.login} name={one.name} size={64} /><span><b>{one.name}{one.login === d.owner && <Crown size={15} />}{one.bot && <em className="tag">{t("bot")}</em>}</b><small className="dim">&lrm;@{one.login}{one.joined > 0 && " · " + t("sv_joined", { d: fullDate(one.joined) })}</small></span></div>
      {roles.length > 0 && <Card title={t("sv_roles")}>{roles.map((r) => <Row key={r.id} title={<span className="sv-rname"><i style={{ background: r.color || undefined }} />{r.name}</span>}><Switch on={one.roles.includes(r.id)} disabled={!can(d, "roles") || r.pos >= d.top} label={r.name} onChange={(on) => set(r.id, on)} /></Row>)}</Card>}
      <Card><button type="button" className="set-btn" onClick={() => { shut(); openDialog({ kind: "profile", login: one.login }); }}><MessageCircle size={18} />{t("profile")}</button>
        {d.owner === me && one.login !== me && !one.bot && <button type="button" className="set-btn" onClick={async () => { if (await confirm(t("sv_owner_q", { name: one.name, server: d.name }), t("sv_owner"))) void run("/owner", { login: one.login }); }}><Crown size={18} />{t("sv_owner")}</button>}
        {below && can(d, "kick") && <button type="button" className="set-btn danger" onClick={async () => { if (await confirm(t("kick_q", { name: one.name }), t("remove")) && await run("/members/" + one.login, undefined, false, "DELETE")) back(); }}><UserMinus size={18} />{t("sv_kick")}</button>}
        {below && can(d, "ban") && <button type="button" className="set-btn danger" onClick={async () => { if (await confirm(t("sv_ban_q", { name: one.name }), t("sv_ban")) && await run("/bans", { login: one.login }, false)) back(); }}><Ban size={18} />{t("sv_ban")}</button>}</Card>
    </div>
  );
}
// Ordinary bots: accounts with a program behind them. Administrators let them in; then they get roles like anybody.
function Bots({ d, edit, setEdit, run, shut }: P) {
  const t = useT(), me = useStore((s) => s.me!.login), boss = can(d, "admin"), [who, setWho] = useState(""), [mine, setMine] = useState<{ login: string; name: string }[]>([]), list = d.members.filter((m) => m.bot), one = list.find((m) => m.login === edit), more = mine.filter((b) => !d.members.some((m) => m.login === b.login));
  useEffect(() => { if (boss) api<{ bots: { login: string; name: string }[] }>("/api/dev/bots").then((r) => setMine(r.bots || []), () => {}); }, [boss]);
  const add = async (login: string) => { if (await run("/bots", { login }, false)) { setWho(""); toast({ kind: "ok", title: t("sv_bot_in", { name: login }) }); } };
  if (one) return <Man key={one.login} {...{ d, one, run, shut, me }} back={() => setEdit("")} />;
  return (
    <><Lead>{t("sv_bots_d")}</Lead>
      {boss && <Card title={t("sv_bot_add")}><form className="inline" onSubmit={(e) => { e.preventDefault(); if (who.trim()) void add(who.trim()); }}><input className="plain" value={who} maxLength={33} placeholder={t("sv_bot_name")} aria-label={t("sv_bot_name")} autoCapitalize="none" autoComplete="off" spellCheck={false} onChange={(e) => setWho(e.target.value)} /><button className="btn primary" disabled={!who.trim()}>{t("sv_bot_go")}</button></form>
        {more.length > 0 && <><p className="dim small">{t("sv_bot_mine")}</p>{more.map((b) => <div key={b.login} className="person"><Avatar login={b.login} name={b.name} size={34} /><span><b>{b.name}</b><small>&lrm;@{b.login}</small></span><button type="button" className="btn small" onClick={() => void add(b.login)}>{t("sv_bot_go")}</button></div>)}</>}</Card>}
      {list.length ? <People {...{ d, list, setEdit, me }} /> : <Empty icon={<Bot size={26} />} title={t("sv_bots_none")} sub={boss ? undefined : t("sv_bots_who")} />}</>
  );
}

// ---------- webhook bots ----------
function Hooks({ d, edit, setEdit, run, get, opt, shut }: P) {
  const t = useT(), one = d.hooks.find((h) => String(h.id) === edit), chan = (id: number) => d.channels.find((c) => c.id === id)?.name || "";
  if (one || edit === "new") return <HookEdit key={edit} d={d} h={one} channel={Number(opt.channel) || 0} run={run} get={get} setEdit={setEdit} shut={shut} />;
  return (
    <><Lead>{t("sv_hooks_d")}</Lead><div className="row"><button type="button" className="btn primary small" disabled={!d.channels.length} onClick={() => setEdit("new")}><Plus size={17} />{t("sv_new_hook")}</button></div>
      {d.hooks.length ? <Card>{d.hooks.map((h) => <button key={h.id} type="button" className="person" onClick={() => setEdit(String(h.id))}><Avatar hook={h.id} name={h.name} size={40} /><span><b>{h.name}</b><small># {chan(h.channel)}{h.about && " · " + h.about}</small></span><span className="sv-tags">{d.roles.filter((r) => h.uses.includes(r.id)).slice(0, 3).map((r) => <em key={r.id} style={{ "--rc": r.color || undefined } as React.CSSProperties}>{r.name}</em>)}</span><ChevronRight size={17} /></button>)}</Card> : <Empty icon={<VenetianMask size={26} />} title={t("sv_hooks_none")} />}</>
  );
}
function HookEdit({ d, h, channel: c0, run, get, setEdit, shut }: { d: Data; h?: Hook; channel: number; run: P["run"]; get: P["get"]; setEdit: P["setEdit"]; shut: () => void }) {
  const t = useT(), first = d.channels.find((c) => c.id === c0) || d.channels.find((c) => !c.voice) || d.channels[0], [name, setName] = useState(h?.name || ""), [about, setAbout] = useState(h?.about || ""), [uses, setUses] = useState(h?.uses || []), [channel, setChannel] = useState(h?.channel || first?.id || 0), [pic, setPic] = useState(""), [busy, setBusy] = useState(false), back = () => setEdit("");
  const same = !!h && name.trim() === h.name && channel === h.channel && about.trim() === (h.about || "") && [...uses].sort().join() === [...h.uses].sort().join();
  const submit = async (e: FormEvent) => {
    e.preventDefault(); if (busy) return; setBusy(true); const b = { name, channel, about, uses };
    if (h) await run("/hooks/" + h.id, b); else { try { const r = await api<{ id: number }>(`/api/v2/servers/${d.id}/hooks`, { ...b, avatar: pic || undefined }); await get(); setEdit(String(r.id)); } catch (x) { fail(x); } } setBusy(false);
  };
  // To its channel, already speaking as it.
  const speak = () => { setPersona(`@ch:${d.id}.${h!.channel}`, h!.id); shut(); go(`/app/s/${d.id}/${h!.channel}`); };
  const code = h ? `curl -X POST ${h.url} \\\n  -H "Content-Type: application/json" \\\n  -d '{"text": "Hello"}'` : "";
  return (
    <form className="stack" onSubmit={submit}>
      <div className="sv-top"><Photo src={pic} onPick={(x) => (h ? void run("/hooks/" + h.id, { avatar: x }) : setPic(x))}>{h ? <Avatar hook={h.id} name={h.name} size={72} /> : <Avatar name={name || "+"} size={72} />}</Photo><Field label={t("sv_hook_name")} value={name} maxLength={64} required onChange={(e) => setName(e.target.value)} /></div>
      <Field label={t("sv_hook_about")} value={about} maxLength={200} onChange={(e) => setAbout(e.target.value)} />
      <Card><Row title={t("sv_hook_ch")}><select value={channel} aria-label={t("sv_hook_ch")} onChange={(e) => setChannel(Number(e.target.value))}>{d.channels.map((c) => <option key={c.id} value={c.id}># {c.name}</option>)}</select></Row></Card>
      <Card title={t("sv_hook_who")}><p className="dim small">{t("sv_hook_who_d")}</p><Pick d={d} v={uses} set={setUses} /></Card>
      <div className="row end sv-foot">{h && <button type="button" className="btn ghost bad sv-left" onClick={async () => { if (await confirm(t("bt_del_q", { name: h.name }), t("del")) && await run("/hooks/" + h.id, undefined, false, "DELETE")) back(); }}><Trash2 size={16} />{t("del")}</button>}<button type="button" className="btn ghost" onClick={back}>{t("cancel")}</button><button className="btn primary" disabled={busy || !name.trim() || !channel || same}>{t(h ? "save" : "create")}</button></div>
      {h && <><Card title={t("sv_hand")}><p className="dim small">{t("sv_hand_d")}</p><div className="row"><button type="button" className="btn small" onClick={speak}><VenetianMask size={16} />{t("sv_hand_go", { name: h.name })}</button></div></Card>
        <Card title={t("sv_prog")}><p className="dim small">{t("sv_prog_d")}</p><div className="bt-token"><code>{h.url}</code><IconBtn label={t("copy")} onClick={() => copy(h.url)}><Copy size={17} /></IconBtn></div><pre className="bt-code" tabIndex={0}><code>{code}</code></pre>
          <div className="row"><button type="button" className="btn small" onClick={() => copy(code)}><Copy size={15} />{t("copy")}</button><button type="button" className="btn ghost small" onClick={async () => { if (await confirm(t("sv_renew_q"), t("sv_renew"))) void run("/hooks/" + h.id, { renew: true }); }}><KeyRound size={15} />{t("sv_renew")}</button></div></Card></>}
    </form>
  );
}

// ---------- the way in and out ----------
function Invites({ d, run }: P) {
  const t = useT(), name = (l: string) => d.members.find((m) => m.login === l)?.name || l, now = Date.now(), live = d.invites.filter((i) => (!i.expires || i.expires > now) && (!i.max || i.uses < i.max));
  return <>{can(d, "invite") && <div className="row"><button type="button" className="btn primary small" onClick={() => openDialog({ kind: "svinvite", id: d.id })}><UserPlus size={17} />{t("sv_invite")}</button></div>}{live.length ? <Card>{live.map((i) => <div key={i.id} className="person"><Avatar login={i.creator} name={name(i.creator)} size={34} /><span><b>{name(i.creator)}</b><small>{t("sv_inv_used", { n: i.uses + (i.max ? "/" + i.max : "") })}{" · "}{i.expires ? t("sv_inv_until", { d: fullDate(i.expires) }) : t("sv_forever")}</small></span><IconBtn label={t("remove")} onClick={() => void run("/invites/" + i.id, undefined, false, "DELETE")}><Trash2 size={17} /></IconBtn></div>)}</Card> : <Empty icon={<Link2 size={26} />} title={t("sv_inv_none")} />}</>;
}
function Bans({ d, run }: P) {
  const t = useT(), [who, setWho] = useState("");
  return <><form className="inline" onSubmit={async (e) => { e.preventDefault(); if (who.trim() && await run("/bans", { login: who.trim() }, false)) setWho(""); }}><input className="plain" value={who} maxLength={25} placeholder={t("username")} aria-label={t("username")} autoCapitalize="none" spellCheck={false} onChange={(e) => setWho(e.target.value)} /><button className="btn" disabled={!who.trim()}>{t("sv_ban")}</button></form>
    {d.bans.length ? <Card>{d.bans.map((b) => <div key={b.login} className="person"><Avatar login={b.login} name={b.name || b.login} size={38} /><span><b>{b.name || b.login}</b><small>{fullDate(b.at)}{b.byLogin && " · @" + b.byLogin}</small></span><button type="button" className="btn small" onClick={() => void run("/bans/" + b.login, undefined, false, "DELETE")}>{tr("sv_unban")}</button></div>)}</Card> : <Empty icon={<Ban size={26} />} title={t("sv_bans_none")} />}</>;
}
