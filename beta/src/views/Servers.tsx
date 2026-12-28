// Everything about a server that opens as a window: making one, inviting, the card of a webhook bot, and the settings
// (channels, roles, members, webhook bots, invites, bans). What you may not change isn't shown, and the server checks again.
import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { motion } from "framer-motion";
import { ArrowDown, ArrowLeft, ArrowUp, Ban, Camera, Check, ChevronRight, Copy, Crown, Hash, ImageIcon, KeyRound, Lock, LogOut, MessageCircle, Plus, Search, Shield, SmilePlus, Trash2, UserMinus, VenetianMask, Volume2, Webhook } from "lucide-react";
import { act, fail, loadServers, useStore } from "../lib/store";
import { api, ApiError } from "../lib/api";
import { go } from "../lib/router";
import { getLang, plural, t as tr, useT, type Key } from "../lib/i18n";
import { fullDate } from "../lib/format";
import { can, PERM, setPersona, type Perm } from "../lib/servers";
import type { Status } from "../lib/types";
import { Switch } from "../bencho/Switch";
import { Field } from "../bencho/Field";
import { Avatar, confirm, cx, Empty, IconBtn } from "../ui/ui";
import { SkRows } from "../ui/Skeleton";
import { cropped, pickImage } from "../ui/image";
import { copy } from "./Message";
import { asAdult, openDialog } from "./Dialogs";
import { openEmoji } from "./Emoji";
import { Adult, Banner, ChIcon } from "./ServerList";
import { Card, Row } from "./Settings";

const picture = async (w = 384, h = w) => { const f = await pickImage(); if (!f) return null; try { return await cropped(f, w, h); } catch { fail(new ApiError("bad_image", 0, null)); return null; } };
function Photo({ src, children, onPick }: { src?: string; children: ReactNode; onPick: (x: string) => void }) { const t = useT(); return <button type="button" className="ava-edit" aria-label={t("change_photo")} onClick={() => void picture().then((x) => x && onPick(x))}>{src ? <span className="ava" style={{ "--s": "72px" } as React.CSSProperties}><img src={src} alt="" /></span> : children}<i><Camera size={20} /></i></button>; }

// ---------- a new server ----------
export function NewServer({ shut }: { shut: () => void }) {
  const t = useT(), [name, setName] = useState(""), [pic, setPic] = useState(""), [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); if (busy || !name.trim()) return; setBusy(true);
    try { const r = await api<{ id: string; link: string }>("/api/v2/servers", { name: name.trim(), avatar: pic || undefined, text: t("sv_def_text"), voice: t("sv_def_voice"), everyone: t("sv_everyone") }); loadServers(); shut(); go(r.link); } catch (x) { fail(x); } setBusy(false);
  };
  return <form className="stack" onSubmit={submit}><p className="dim">{t("sv_new_d")}</p><div className="sv-top"><Photo src={pic} onPick={setPic}><Avatar name={name || "+"} size={72} /></Photo><Field label={t("sv_name")} value={name} maxLength={64} required onChange={(e) => setName(e.target.value)} /></div><div className="row end"><button type="button" className="btn ghost" onClick={shut}>{t("cancel")}</button><button className="btn primary" disabled={busy || !name.trim()}>{t("create")}</button></div></form>;
}

// ---------- an invite link ----------
export function ServerInvite({ id }: { id: string }) {
  const t = useT(), name = useStore((s) => s.servers.find((x) => x.id === id)?.name || ""), [days, setDays] = useState(7), [max, setMax] = useState(0), [link, setLink] = useState(""), [busy, setBusy] = useState(false);
  const make = async () => { setBusy(true); try { setLink((await api<{ link: string }>(`/api/v2/servers/${id}/invites`, { days, max })).link); } catch (e) { fail(e); } setBusy(false); };
  return (
    <div className="stack"><p className="dim">{t("sv_inv_d", { name })}</p>
      <label className="set-row"><span><b>{t("sv_inv_days")}</b></span><select value={days} onChange={(e) => { setDays(Number(e.target.value)); setLink(""); }}>{[1, 7, 30, 0].map((n) => <option key={n} value={n}>{n ? plural(n, "days_one", "days_few", "days_many") : t("sv_forever")}</option>)}</select></label>
      <label className="set-row"><span><b>{t("sv_inv_max")}</b></span><select value={max} onChange={(e) => { setMax(Number(e.target.value)); setLink(""); }}>{[0, 1, 5, 10, 50, 100].map((n) => <option key={n} value={n}>{n || t("sv_nolimit")}</option>)}</select></label>
      {link ? <div className="link-box"><code>{link}</code><IconBtn label={t("copy")} onClick={() => copy(link)}><Copy size={17} /></IconBtn><small className="dim">{t("link_note")}</small></div> : <div className="row end"><button type="button" className="btn primary" disabled={busy} onClick={make}>{t("new_link")}</button></div>}
    </div>
  );
}

// ---------- the card of a webhook bot ----------
// Instead of a profile: there is nobody behind it to add, message or report.
type CardT = { id: number; name: string; server: string; gone: boolean; boss?: boolean; by?: { login: string; name: string } | null };
export function HookCard({ msg, hook, name, shut }: { msg: number; hook: number; name: string; shut: () => void }) {
  const t = useT(), [c, setC] = useState<CardT | null>(null), id = useStore((s) => s.rooms[s.room]?.server?.id);
  useEffect(() => { let on = true; api<CardT>("/api/v2/hook-card?m=" + msg).then((x) => on && setC(x), () => {}); return () => { on = false; }; }, [msg]);
  return (
    <div className="hook-card"><Avatar hook={hook} name={name} size={104} /><h3>{name}</h3><em className="tag big"><VenetianMask size={14} />{t("sv_tag")}</em>
      <p className="dim">{t("sv_card_d")}</p>{c?.gone && <p className="dim">{t("sv_card_gone")}</p>}
      {c?.boss && <div className="set"><div className="set-row"><span><b>{t("sv_card_by")}</b><small>{t("sv_card_by_d")}</small></span>{c.by ? <button type="button" className="chip" onClick={() => openDialog({ kind: "profile", login: c.by!.login })}><Avatar login={c.by.login} name={c.by.name} size={24} />{c.by.name}</button> : <span className="dim"><Webhook size={15} /> {t("sv_card_prog")}</span>}</div>
        {!c.gone && id && <button type="button" className="set-btn" onClick={() => { shut(); openDialog({ kind: "svset", id, tab: "hooks", edit: String(hook) }); }}><VenetianMask size={18} />{t("sv_card_edit")}</button>}</div>}
    </div>
  );
}

// ---------- settings ----------
type Role = { id: number; name: string; color: string; pos: number; perms: number; everyone: boolean };
type Chan = { id: number; voice: boolean; name: string; topic: string | null; cat: string | null; sees: number[] | null; writes: number[] | null; emoji: string; pic: boolean; nsfw: boolean; own?: string };
type Member = { login: string; name: string; status: Status; roles: number[]; top: number };
type Hook = { id: number; channel: number; name: string; pic: boolean; creator: string; url: string };
type Data = { id: string; name: string; about: string | null; pic: boolean; banner: boolean; listed: boolean; nsfw: boolean; owner: string; perms: number; top: number; forAll: number; roles: Role[]; channels: Chan[]; members: Member[]; hooks: Hook[]; bans: { login: string; name: string; byLogin: string; at: number }[]; invites: { id: number; creator: string; at: number; max: number | null; uses: number; expires: number | null }[] };
type Tab = "general" | "channels" | "roles" | "members" | "hooks" | "invites" | "bans";
export type SetProps = { id: string; tab?: Tab; edit?: string; cat?: string; channel?: string };
type P = { d: Data; base: string; edit: string; setEdit: (e: string) => void; get: () => Promise<void>; run: (p: string, body: unknown, said?: boolean, method?: string) => Promise<boolean>; opt: SetProps; shut: () => void };

export function ServerSettings({ shut, ...opt }: SetProps & { shut: () => void }) {
  const t = useT(), { id } = opt, [d, setD] = useState<Data | null>(null), [tab, setTab] = useState<Tab>(opt.tab || "general"), [edit, setEdit] = useState(opt.edit || ""), base = "/api/v2/servers/" + id, mine = useStore((s) => s.servers.find((x) => x.id === id)), ready = useStore((s) => s.servers.length > 0);
  const get = useCallback(async () => { try { setD(await api<Data>(base)); } catch (e) { if (e instanceof ApiError && e.status === 404) shut(); else fail(e); } }, [base]);
  useEffect(() => { void get(); }, [get, mine]);   // also after a change by somebody else
  useEffect(() => { if (ready && !mine) shut(); }, [mine, ready]);
  const run = async (p: string, body: unknown, said = true, method?: string) => { const ok = await act(api(base + p, body, method), said ? t("saved") : undefined); await get(); return ok; };
  if (!d) return <SkRows n={5} size={44} />;
  const tabs = ([["general", "tab_general", 1], ["channels", "sv_channels", can(d, "channels")], ["roles", "sv_roles", can(d, "roles")], ["members", "members", 1], ["hooks", "sv_hooks", can(d, "hooks")], ["invites", "sv_invites", can(d, "manage")], ["bans", "sv_bans", can(d, "ban")]] as [Tab, Key, unknown][]).filter((x) => x[2]), at = tabs.some(([k]) => k === tab) ? tab : "general", p: P = { d, base, edit, setEdit, get, run, opt, shut };
  return (
    <div className="sv-set">
      <div className="tabs" role="tablist">{tabs.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={at === k} ref={(e) => { if (at === k) e?.scrollIntoView({ block: "nearest", inline: "nearest" }); }} onClick={() => { setTab(k); setEdit(""); }}>{at === k && <motion.i layoutId="sv-tab" className="tab-ind" transition={{ type: "spring", stiffness: 500, damping: 38 }} />}<span>{t(l)}</span></button>)}</div>
      <div className="sv-pane" key={at + edit}>{at === "general" ? <General {...p} /> : at === "channels" ? <Channels {...p} /> : at === "roles" ? <Roles {...p} /> : at === "members" ? <Members {...p} /> : at === "hooks" ? <Hooks {...p} /> : at === "invites" ? <Invites {...p} /> : <Bans {...p} />}</div>
    </div>
  );
}
const Back = ({ to, onClick }: { to: string; onClick: () => void }) => <button type="button" className="btn ghost small bt-back" onClick={onClick}><ArrowLeft size={16} />{to}</button>;
const Moves = ({ name, up, down, go: move }: { name: string; up: boolean; down: boolean; go: (up: boolean) => void }) => { const t = useT(); return <span className="sv-moves"><button type="button" className="ib small" disabled={!up} aria-label={`${t("sv_up")}: ${name}`} onClick={() => move(true)}><ArrowUp size={15} /></button><button type="button" className="ib small" disabled={!down} aria-label={`${t("sv_down")}: ${name}`} onClick={() => move(false)}><ArrowDown size={15} /></button></span>; };

function General({ d, base, run, shut }: P) {
  const t = useT(), boss = can(d, "manage"), me = useStore((s) => s.me!.login), [name, setName] = useState(d.name), [about, setAbout] = useState(d.about || ""), own = d.owner === me;
  return (
    <>
      {(boss || d.banner) && <button type="button" className="sv-ban" disabled={!boss} aria-label={t("change_banner")} onClick={() => void picture(1200, 400).then((banner) => void (banner && run("", { banner })))}>{d.banner ? <Banner id={d.id} /> : <span>{t("sv_banner")}</span>}{boss && <i><ImageIcon size={18} /></i>}</button>}
      <Card><div className="sv-top">{boss ? <Photo onPick={(avatar) => void run("", { avatar })}><Avatar server={d.id} name={d.name} size={72} /></Photo> : <Avatar server={d.id} name={d.name} size={72} />}<span><b>{d.name}{d.nsfw && <Adult />}</b><small className="dim">{plural(d.members.length, "members_one", "members_few", "members_many")}</small></span></div>
        {boss ? <form className="stack" onSubmit={(e) => { e.preventDefault(); void run("", { name, about }); }}><Field label={t("sv_name")} value={name} maxLength={64} required onChange={(e) => setName(e.target.value)} /><textarea className="plain" rows={2} maxLength={300} value={about} placeholder={t("description")} aria-label={t("description")} onChange={(e) => setAbout(e.target.value)} /><div className="row end"><button className="btn primary small" disabled={!name.trim() || (name.trim() === d.name && about.trim() === (d.about || ""))}>{t("save")}</button></div></form> : d.about && <p className="pre">{d.about}</p>}{boss && d.banner && <button type="button" className="btn ghost small" onClick={() => void run("", { banner: "" })}><Trash2 size={14} /> {t("remove_banner")}</button>}</Card>
      {boss && <Card><Row title={t("sv_listed")} sub={t("sv_listed_d")}><Switch on={d.listed} label={t("sv_listed")} onChange={(listed) => void run("", { listed }, false)} /></Row><Row title={t("sv_adult")} sub={t("sv_adult_d")}><Switch on={d.nsfw} label={t("sv_adult")} onChange={(nsfw) => void asAdult(nsfw, async (asked) => { await run("", { nsfw }, false); if (asked) openDialog({ kind: "svset", id: d.id }); })} /></Row></Card>}
      {boss && <Stats base={base} d={d} />}
      <Card>{own ? <button type="button" className="set-btn danger" onClick={async () => { if (await confirm(t("delete_group_q", { name: d.name }), t("sv_delete")) && await act(api(base, undefined, "DELETE"))) { shut(); loadServers(); } }}><Trash2 size={18} />{t("sv_delete")}</button>
        : <button type="button" className="set-btn danger" onClick={async () => { if (await confirm(t("leave_q", { name: d.name }), t("leave")) && await act(api(base + "/leave", {}))) shut(); }}><LogOut size={18} />{t("sv_leave")}</button>}</Card>
    </>
  );
}

// The server in numbers, for whoever runs it.
type Nums = Record<"people" | "bots" | "text" | "voice" | "messages" | "roles" | "bans", number>;
const NUMS: [keyof Nums, Key][] = [["people", "st_people"], ["bots", "st_bots"], ["text", "st_text"], ["voice", "st_voice"], ["messages", "st_messages"], ["roles", "sv_roles"], ["bans", "sv_bans"]];
function Stats({ base, d }: { base: string; d: Data }) {
  const t = useT(), [n, setN] = useState<Nums | null>(null); useEffect(() => { let on = true; api<Nums>(base + "/stats").then((x) => on && setN(x), () => {}); return () => { on = false; }; }, [base, d]);
  return <Card title={t("st_title")}><dl className="sv-nums">{NUMS.map(([k, l]) => <div key={k}><dd>{n ? n[k].toLocaleString(getLang()) : "…"}</dd><dt>{t(l)}</dt></div>)}</dl></Card>;
}

const NEW = (e: string) => e === "new" || e === "voice";
function Channels({ d, edit, setEdit, run, opt }: P) {
  const t = useT(), one = d.channels.find((c) => String(c.id) === edit);
  if (one || NEW(edit)) return <Channel key={edit} d={d} c={one} voice={one ? one.voice : edit === "voice"} cat={opt.cat} run={run} back={() => setEdit("")} />;
  const move = (i: number, up: boolean) => { const l = d.channels.map((c) => c.id), j = i + (up ? -1 : 1); [l[i], l[j]] = [l[j], l[i]]; void run("/order", { ids: l }, false); };
  return (
    <>
      <Card>{d.channels.map((c, i) => <div key={c.id} className="person"><button type="button" className="person-go" onClick={() => setEdit(String(c.id))}><i className="sv-ic"><ChIcon c={{ ...c, id: String(c.id) }} size={18}>{c.voice ? <Volume2 size={18} /> : <Hash size={18} />}</ChIcon></i><span><b>{c.name}{c.nsfw && <Adult />}{c.sees && <Lock size={13} className="dim" />}</b>{(c.cat || c.topic || c.own) && <small>{[c.own && "\u200e@" + c.own, c.cat, c.topic].filter(Boolean).join(" · ")}</small>}</span></button><Moves name={c.name} up={i > 0} down={i < d.channels.length - 1} go={(up) => move(i, up)} /></div>)}{!d.channels.length && <p className="dim">{t("sv_no_ch")}</p>}</Card>
      <div className="row"><button type="button" className="btn primary" onClick={() => setEdit("new")}><Hash size={17} />{t("sv_add_text")}</button><button type="button" className="btn" onClick={() => setEdit("voice")}><Volume2 size={17} />{t("sv_add_voice")}</button></div>
    </>
  );
}
// Which roles: null = everyone, a list = only these (and whoever manages the server).
function Which({ d, title, sub, v, set }: { d: Data; title: string; sub: string; v: number[] | null; set: (v: number[] | null) => void }) {
  const t = useT(), roles = d.roles.filter((r) => !r.everyone);
  return <><Row title={title} sub={sub}><Switch on={!!v} label={title} onChange={(on) => set(on ? [] : null)} /></Row>{v && (roles.length ? <div className="chips">{roles.map((r) => { const on = v.includes(r.id); return <button key={r.id} type="button" className="chip sv-role" role="checkbox" aria-checked={on} style={{ "--rc": r.color || undefined } as React.CSSProperties} onClick={() => set(on ? v.filter((x) => x !== r.id) : [...v, r.id])}><i>{on && <Check size={12} strokeWidth={3} />}</i>{r.name}</button>; })}</div> : <p className="dim small">{t("sv_no_roles")}</p>)}</>;
}
function Channel({ d, c, voice, cat: cat0, run, back }: { d: Data; c?: Chan; voice: boolean; cat?: string; run: P["run"]; back: () => void }) {
  const t = useT(), [name, setName] = useState(c?.name || ""), [topic, setTopic] = useState(c?.topic || ""), [cat, setCat] = useState(c ? c.cat || "" : cat0 || ""), [sees, setSees] = useState(c?.sees || null), [writes, setWrites] = useState(c?.writes || null), [nsfw, setNsfw] = useState(!!c?.nsfw), [icon, setIcon] = useState<string | undefined>(), look = icon === undefined ? { id: String(c?.id), emoji: c?.emoji, pic: c?.pic } : /^data:/.test(icon) ? {} : { emoji: icon }, [busy, setBusy] = useState(false), cats = [...new Set(d.channels.map((x) => x.cat).filter(Boolean))] as string[];
  const submit = async (e: FormEvent) => { e.preventDefault(); if (busy) return; setBusy(true); const ok = await run(c ? "/channels/" + c.id : "/channels", { name, topic, cat, sees, writes, voice, nsfw, icon }); setBusy(false); if (ok) back(); };
  return (
    <form className="stack" onSubmit={submit}><Back to={t("sv_channels")} onClick={back} />
      <div className="ch-look"><i className="sv-ic">{icon?.startsWith("data:") ? <img className="ch-pic" src={icon} alt="" width={30} height={30} /> : <ChIcon c={look} size={24}>{voice ? <Volume2 size={22} /> : <Hash size={22} />}</ChIcon>}</i><span><b>{t("ch_icon")}</b><small className="dim">{t("ch_icon_d")}</small></span>
        <span className="row"><button type="button" className="btn small" onClick={(e) => openEmoji(e.currentTarget, setIcon)}><SmilePlus size={16} />{t("emoji")}</button><button type="button" className="btn small" onClick={() => void picture(96).then((x) => x && setIcon(x))}><ImageIcon size={16} />{t("photo")}</button>{(icon || (icon === undefined && (c?.emoji || c?.pic))) && <IconBtn label={t("remove")} onClick={() => setIcon("")}><Trash2 size={16} /></IconBtn>}</span></div>
      <Field label={t(voice ? "sv_voice_name" : "sv_text_name")} value={name} maxLength={48} required onChange={(e) => setName(e.target.value)} />
      <Field label={t("sv_topic")} value={topic} maxLength={200} onChange={(e) => setTopic(e.target.value)} />
      <Field label={t("sv_cat")} value={cat} maxLength={48} list="sv-cats" onChange={(e) => setCat(e.target.value)} /><datalist id="sv-cats">{cats.map((x) => <option key={x} value={x} />)}</datalist>
      <Card><Which d={d} title={t("sv_private")} sub={t(voice ? "sv_private_v" : "sv_private_d")} v={sees} set={setSees} />{!voice && <Which d={d} title={t("sv_readonly")} sub={t("sv_readonly_d")} v={writes} set={setWrites} />}{!d.nsfw && <Row title={t("ch_adult")} sub={t("sv_adult_d")}><Switch on={nsfw} label={t("ch_adult")} onChange={(on) => void asAdult(on, (asked) => (asked ? openDialog({ kind: "svset", id: d.id, tab: "channels", edit: c ? String(c.id) : voice ? "voice" : "new" }) : setNsfw(on)))} /></Row>}</Card>
      <div className="row end">{c && <button type="button" className="btn ghost bad sv-left" onClick={async () => { if (await confirm(t("delete_group_q", { name: c.name }), t("del")) && await run("/channels/" + c.id, undefined, false, "DELETE")) back(); }}><Trash2 size={16} />{t("del")}</button>}<button className="btn primary" disabled={busy || !name.trim()}>{t(c ? "save" : "create")}</button></div>
    </form>
  );
}

const SHOWN: [Perm, Key, Key][] = [["admin", "sp_admin", "sp_admin_d"], ["manage", "sp_manage", "sp_manage_d"], ["channels", "sp_channels", "sp_channels_d"], ["roles", "sp_roles", "sp_roles_d"], ["hooks", "sp_hooks", "sp_hooks_d"], ["messages", "sp_messages", "sp_messages_d"], ["kick", "sp_kick", "sp_kick_d"], ["ban", "sp_ban", "sp_ban_d"], ["voice", "sp_voice", "sp_voice_d"], ["invite", "sp_invite", "sp_invite_d"], ["write", "sp_write", "sp_write_d"], ["join", "sp_join", "sp_join_d"], ["all", "sp_all", "sp_all_d"]];
const COLORS = ["#e5484d", "#f76b15", "#ffb224", "#46a758", "#12a594", "#0090ff", "#6e56cf", "#d6409f"];
function Roles({ d, edit, setEdit, run }: P) {
  const t = useT(), one = d.roles.find((r) => String(r.id) === edit), list = d.roles.filter((r) => !r.everyone), all = d.roles.find((r) => r.everyone);
  if (one || edit === "new") return <RoleEdit key={edit} d={d} r={one} run={run} back={() => setEdit("")} />;
  const row = (r: Role, i: number) => { const n = d.members.filter((m) => m.roles.includes(r.id)).length; return <div key={r.id} className="person"><button type="button" className="person-go" onClick={() => setEdit(String(r.id))}><i className="sv-ic"><Shield size={18} style={r.color ? { color: r.color } : undefined} /></i><span><b>{r.name}</b><small>{r.everyone ? t("sv_everyone_d") : plural(n, "members_one", "members_few", "members_many")}</small></span></button>{!r.everyone && <Moves name={r.name} up={i > 0 && list[i - 1].pos < d.top} down={i < list.length - 1 && r.pos < d.top} go={(up) => void run(`/roles/${r.id}/move`, { up }, false)} />}</div>; };
  return <><p className="dim small">{t("sv_roles_d")}</p><Card>{list.map(row)}{all && row(all, 0)}</Card><div className="row"><button type="button" className="btn primary" onClick={() => setEdit("new")}><Plus size={17} />{t("sv_new_role")}</button></div></>;
}
function RoleEdit({ d, r, run, back }: { d: Data; r?: Role; run: P["run"]; back: () => void }) {
  const t = useT(), [name, setName] = useState(r?.name || ""), [color, setColor] = useState(r?.color || ""), [perms, setPerms] = useState(r?.perms || 0), [busy, setBusy] = useState(false), high = !!r && r.pos >= d.top;
  const submit = async (e: FormEvent) => { e.preventDefault(); if (busy || high) return; setBusy(true); const ok = await run(r ? "/roles/" + r.id : "/roles", { name, color, perms }); setBusy(false); if (ok) back(); };
  return (
    <form className="stack" onSubmit={submit}><Back to={t("sv_roles")} onClick={back} />{high && <p className="dim">{t("sv_role_high")}</p>}
      <Field label={t("sv_role_name")} value={name} maxLength={48} required disabled={high} onChange={(e) => setName(e.target.value)} />
      {!r?.everyone && <div className="sv-colors" role="radiogroup" aria-label={t("sv_color")}>{["", ...COLORS].map((c) => <button key={c} type="button" role="radio" aria-checked={color === c} aria-label={c || t("sv_no_color")} disabled={high} style={c ? { background: c } : undefined} onClick={() => setColor(c)}>{color === c ? <Check size={15} /> : !c && <Ban size={15} />}</button>)}<label style={color && !COLORS.includes(color) ? { background: color } : undefined}><input type="color" value={color || "#888888"} disabled={high} aria-label={t("sv_own_color")} onChange={(e) => setColor(e.target.value)} /></label></div>}
      <Card title={t("sv_rights")}>{SHOWN.filter(([k]) => !r?.everyone || d.forAll & PERM[k]).map(([k, l, s]) => { const mine = !!(d.perms & PERM[k]), over = k !== "admin" && !!(perms & PERM.admin); return <Row key={k} title={t(l)} sub={t(s)}><Switch on={over || !!(perms & PERM[k])} disabled={high || !mine || over} label={t(l)} onChange={(on) => setPerms((p) => (on ? p | PERM[k] : p & ~PERM[k]))} /></Row>; })}</Card>
      <div className="row end">{r && !r.everyone && !high && <button type="button" className="btn ghost bad sv-left" onClick={async () => { if (await confirm(t("sv_role_del_q", { name: r.name }), t("del")) && await run("/roles/" + r.id, undefined, false, "DELETE")) back(); }}><Trash2 size={16} />{t("del")}</button>}<button className="btn primary" disabled={busy || high || !name.trim()}>{t(r ? "save" : "create")}</button></div>
    </form>
  );
}

const colorOf = (d: Data, m: Member) => d.roles.find((r) => r.color && m.roles.includes(r.id))?.color;
function Members({ d, edit, setEdit, run, shut }: P) {
  const t = useT(), me = useStore((s) => s.me!.login), [q, setQ] = useState(""), one = d.members.find((m) => m.login === edit), roles = d.roles.filter((r) => !r.everyone);
  const list = useMemo(() => d.members.filter((m) => (m.name + " " + m.login).toLowerCase().includes(q.trim().toLowerCase())).sort((a, b) => b.top - a.top || a.name.localeCompare(b.name)), [d.members, q]);
  if (!one) return <>{d.members.length > 6 && <label className="find-in"><Search size={16} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("search")} aria-label={t("search")} /></label>}<Card>{list.map((m) => <button key={m.login} type="button" className="person" onClick={() => setEdit(m.login)}><Avatar login={m.login} name={m.name} size={38} status={m.login === me ? undefined : m.status} /><span><b style={{ color: colorOf(d, m) }}>{m.name}{m.login === d.owner && <Crown size={13} aria-label={t("owner")} />}</b><small>{roles.filter((r) => m.roles.includes(r.id)).map((r) => r.name).join(", ") || "\u200e@" + m.login}</small></span><ChevronRight size={17} /></button>)}{!list.length && <p className="dim">{t("nothing_found")}</p>}</Card></>;
  const below = one.top < d.top && one.login !== me && one.login !== d.owner, set = (id: number, on: boolean) => void run("/members/" + one.login, { roles: on ? [...one.roles, id] : one.roles.filter((x) => x !== id) }, false);
  return (
    <div className="stack"><Back to={t("members")} onClick={() => setEdit("")} />
      <div className="sv-top"><Avatar login={one.login} name={one.name} size={64} /><span><b>{one.name}{one.login === d.owner && <Crown size={15} />}</b><small className="dim">&lrm;@{one.login}</small></span></div>
      {roles.length > 0 && <Card title={t("sv_roles")}>{roles.map((r) => <Row key={r.id} title={<span className="sv-rname"><i style={{ background: r.color || undefined }} />{r.name}</span>}><Switch on={one.roles.includes(r.id)} disabled={!can(d, "roles") || r.pos >= d.top} label={r.name} onChange={(on) => set(r.id, on)} /></Row>)}</Card>}
      <Card><button type="button" className="set-btn" onClick={() => { shut(); openDialog({ kind: "profile", login: one.login }); }}><MessageCircle size={18} />{t("profile")}</button>
        {d.owner === me && one.login !== me && <button type="button" className="set-btn" onClick={async () => { if (await confirm(t("sv_owner_q", { name: one.name, server: d.name }), t("sv_owner"))) void run("/owner", { login: one.login }); }}><Crown size={18} />{t("sv_owner")}</button>}
        {below && can(d, "kick") && <button type="button" className="set-btn danger" onClick={async () => { if (await confirm(t("kick_q", { name: one.name }), t("remove")) && await run("/members/" + one.login, undefined, false, "DELETE")) setEdit(""); }}><UserMinus size={18} />{t("sv_kick")}</button>}
        {below && can(d, "ban") && <button type="button" className="set-btn danger" onClick={async () => { if (await confirm(t("sv_ban_q", { name: one.name }), t("sv_ban")) && await run("/bans", { login: one.login }, false)) setEdit(""); }}><Ban size={18} />{t("sv_ban")}</button>}</Card>
    </div>
  );
}

function Hooks({ d, edit, setEdit, run, get, opt, shut }: P) {
  const t = useT(), one = d.hooks.find((h) => String(h.id) === edit), chan = (id: number) => d.channels.find((c) => c.id === id)?.name || "";
  if (one || edit === "new") return <HookEdit key={edit} d={d} h={one} channel={Number(opt.channel) || 0} run={run} get={get} setEdit={setEdit} shut={shut} />;
  return (
    <><p className="dim small">{t("sv_hooks_d")}</p>
      {d.hooks.length ? <Card>{d.hooks.map((h) => <button key={h.id} type="button" className="person" onClick={() => setEdit(String(h.id))}><Avatar hook={h.id} name={h.name} size={40} /><span><b>{h.name}</b><small># {chan(h.channel)}</small></span><ChevronRight size={17} /></button>)}</Card> : <Empty icon={<VenetianMask size={26} />} title={t("sv_hooks_none")} />}
      <div className="row"><button type="button" className="btn primary" disabled={!d.channels.length} onClick={() => setEdit("new")}><Plus size={17} />{t("sv_new_hook")}</button></div></>
  );
}
function HookEdit({ d, h, channel: c0, run, get, setEdit, shut }: { d: Data; h?: Hook; channel: number; run: P["run"]; get: P["get"]; setEdit: P["setEdit"]; shut: () => void }) {
  const t = useT(), first = d.channels.find((c) => c.id === c0) || d.channels.find((c) => !c.voice) || d.channels[0], [name, setName] = useState(h?.name || ""), [channel, setChannel] = useState(h?.channel || first.id), [pic, setPic] = useState(""), [busy, setBusy] = useState(false), back = () => setEdit("");
  const submit = async (e: FormEvent) => {
    e.preventDefault(); if (busy) return; setBusy(true);
    if (h) await run("/hooks/" + h.id, { name, channel }); else { try { const r = await api<{ id: number }>(`/api/v2/servers/${d.id}/hooks`, { name, channel, avatar: pic || undefined }); await get(); setEdit(String(r.id)); } catch (x) { fail(x); } } setBusy(false);
  };
  // To its channel, already speaking as it.
  const speak = () => { setPersona(`@ch:${d.id}.${h!.channel}`, h!.id); shut(); go(`/app/s/${d.id}/${h!.channel}`); };
  const code = h ? `curl -X POST ${h.url} \\\n  -H "Content-Type: application/json" \\\n  -d '{"text": "Hello"}'` : "";
  return (
    <form className="stack" onSubmit={submit}><Back to={t("sv_hooks")} onClick={back} />
      <div className="sv-top"><Photo src={pic} onPick={(x) => (h ? void run("/hooks/" + h.id, { avatar: x }) : setPic(x))}>{h ? <Avatar hook={h.id} name={h.name} size={72} /> : <Avatar name={name || "+"} size={72} />}</Photo><Field label={t("sv_hook_name")} value={name} maxLength={64} required onChange={(e) => setName(e.target.value)} /></div>
      <label className="set-row"><span><b>{t("sv_hook_ch")}</b></span><select value={channel} onChange={(e) => setChannel(Number(e.target.value))}>{d.channels.map((c) => <option key={c.id} value={c.id}># {c.name}</option>)}</select></label>
      <div className="row end">{h && <button type="button" className="btn ghost bad sv-left" onClick={async () => { if (await confirm(t("bt_del_q", { name: h.name }), t("del")) && await run("/hooks/" + h.id, undefined, false, "DELETE")) back(); }}><Trash2 size={16} />{t("del")}</button>}<button className="btn primary" disabled={busy || !name.trim() || (!!h && name.trim() === h.name && channel === h.channel)}>{t(h ? "save" : "create")}</button></div>
      {h && <><Card title={t("sv_hand")}><p className="dim small">{t("sv_hand_d")}</p><div className="row"><button type="button" className="btn primary small" onClick={speak}><VenetianMask size={16} />{t("sv_hand_go", { name: h.name })}</button></div></Card>
        <Card title={t("sv_prog")}><p className="dim small">{t("sv_prog_d")}</p><div className="bt-token"><code>{h.url}</code><IconBtn label={t("copy")} onClick={() => copy(h.url)}><Copy size={17} /></IconBtn></div><pre className="bt-code" tabIndex={0}><code>{code}</code></pre>
          <div className="row"><button type="button" className="btn small" onClick={() => copy(code)}><Copy size={15} />{t("copy")}</button><button type="button" className="btn ghost small" onClick={async () => { if (await confirm(t("sv_renew_q"), t("sv_renew"))) void run("/hooks/" + h.id, { renew: true }); }}><KeyRound size={15} />{t("sv_renew")}</button></div></Card></>}
    </form>
  );
}

function Invites({ d, run }: P) {
  const t = useT(), name = (l: string) => d.members.find((m) => m.login === l)?.name || l, now = Date.now(), live = d.invites.filter((i) => (!i.expires || i.expires > now) && (!i.max || i.uses < i.max));
  return <>{live.length ? <Card>{live.map((i) => <div key={i.id} className="person"><span><b>{name(i.creator)}</b><small>{t("sv_inv_used", { n: i.uses + (i.max ? "/" + i.max : "") })}{" · "}{i.expires ? t("sv_inv_until", { d: fullDate(i.expires) }) : t("sv_forever")}</small></span><IconBtn label={t("remove")} onClick={() => void run("/invites/" + i.id, undefined, false, "DELETE")}><Trash2 size={17} /></IconBtn></div>)}</Card> : <Empty title={t("sv_inv_none")} />}{can(d, "invite") && <div className="row"><button type="button" className="btn primary" onClick={() => openDialog({ kind: "svinvite", id: d.id })}><Plus size={17} />{t("new_link")}</button></div>}</>;
}
function Bans({ d, run }: P) {
  const t = useT(), [who, setWho] = useState("");
  return <><form className="inline" onSubmit={async (e) => { e.preventDefault(); if (who.trim() && await run("/bans", { login: who.trim() }, false)) setWho(""); }}><input className="plain" value={who} maxLength={25} placeholder={t("username")} aria-label={t("username")} autoCapitalize="none" spellCheck={false} onChange={(e) => setWho(e.target.value)} /><button className="btn" disabled={!who.trim()}>{t("sv_ban")}</button></form>
    {d.bans.length ? <Card>{d.bans.map((b) => <div key={b.login} className={cx("person")}><Avatar login={b.login} name={b.name || b.login} size={38} /><span><b>{b.name || b.login}</b><small>{fullDate(b.at)}{b.byLogin && " · @" + b.byLogin}</small></span><button type="button" className="btn small" onClick={() => void run("/bans/" + b.login, undefined, false, "DELETE")}>{tr("sv_unban")}</button></div>)}</Card> : <Empty title={t("sv_bans_none")} />}</>;
}
