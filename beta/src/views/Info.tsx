// The panel beside a chat: who this is, members, and what you can change here. Every switch asks
// the server; it is hidden when `can` says no, and refused there anyway.
import { useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import { Ban, Camera, Check, Copy, Crown, EllipsisVertical, Flag, Link2, LogOut, MessageCircle, Star, Trash2, UserMinus, UserPlus, X } from "lucide-react";
import { act, fail, reload, toast, useStore } from "../lib/store";
import { api, ApiError } from "../lib/api";
import { go } from "../lib/router";
import { plural, t, useT, type Key } from "../lib/i18n";
import { when } from "../lib/format";
import { isSecret, peerReady, safetyNumber, setSecret } from "../lib/e2e";
import type { Room } from "../lib/types";
import { Switch } from "../bencho/Switch";
import { Avatar, confirm, IconBtn, openMenu, type Item } from "../ui/ui";
import { OPEN } from "../ui/Glide";
import { cropped, pickImage } from "../ui/image";
import { copy } from "./Message";
import { asAdult, openDialog } from "./Dialogs";
import { Profile } from "./Profile";
import { ChIcon } from "./ServerList";

export function Info({ room, onClose }: { room: Room; onClose: () => void }) {
  const t = useT();
  return (
    <motion.aside className="info panel" aria-label={t(room.kind === "dm" ? "profile" : "members")} initial={{ opacity: 0, x: 60 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 40, transition: { duration: 0.2 } }} transition={OPEN} onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
      <header className="info-head"><h2>{room.server ? <><ChIcon c={room} size={18} />{room.name}</> : t(room.kind === "dm" ? "profile" : room.kind === "channel" ? "channel" : "group")}</h2><IconBtn label={t("close")} tip={false} onClick={onClose}><X size={18} /></IconBtn></header>
      <div className="info-body">
        {room.kind === "dm" ? <Dm room={room} /> : room.server ? <Channel room={room} /> : <Group room={room} />}
        {!room.server && <><Favs room={room} /><AutoClear room={room} /><Danger room={room} /></>}
      </div>
    </motion.aside>
  );
}

function Dm({ room }: { room: Room }) {
  const t = useT(), [sec, setSec] = useState(isSecret(room.room)), [num, setNum] = useState(""), [busy, setBusy] = useState(false), me = useStore((s) => s.me!);
  useEffect(() => { if (sec) safetyNumber(me.login, room.login!).then(setNum, () => {}); }, [sec, room.login, me.login]);
  const toggle = async (v: boolean) => {
    setBusy(true);
    try { if (v && !(await peerReady(room.login!))) return toast({ kind: "error", title: t("secret_none", { name: room.name }) }); setSecret(room.room, v); setSec(v); toast({ kind: "ok", title: t(v ? "secret_on" : "secret_off") }); useStore.setState((s) => ({ rooms: { ...s.rooms, [room.room]: { ...s.rooms[room.room] } } })); }
    catch (e) { fail(e); } finally { setBusy(false); }
  };
  return (
    <>
      <Profile login={room.login!} side shut={() => {}} />
      {!room.bot && <div className="set"><div className="set-row"><span><b>{t("secret")}</b><small>{t("secret_text_only")}</small></span><Switch on={sec} disabled={busy} label={t("secret")} onChange={toggle} /></div>{sec && num && <div className="safety"><small>{t("safety")}</small><code>{num}</code><small>{t("safety_d", { name: room.name })}</small></div>}</div>}
    </>
  );
}

// What the panel of a channel leaves out: opened from the chat's menu.
export const ChannelMore = ({ room }: { room: Room }) => <div className="stack"><Favs room={useStore((s) => s.rooms[room.room]) || room} /><AutoClear room={useStore((s) => s.rooms[room.room]) || room} /></div>;
// A channel of a server: who can see it, under their highest role. Nothing else, so it can stay open.
function Channel({ room }: { room: Room }) {
  const t = useT(), me = useStore((s) => s.me!), rank = { online: 0, dnd: 0, invisible: 1, offline: 1 };
  const groups = useMemo(() => { const m = new Map<string, NonNullable<Room["members"]>>(); for (const x of room.members || []) { const y = x.login === me.login ? { ...x, status: me.status } : x, k = y.bot && !y.role ? "\u0001" : rank[y.status] && !y.bot ? "\0" : y.role || ""; m.set(k, [...(m.get(k) || []), y]); } const last = (k: string) => (k === "\0" ? 3 : k === "\u0001" ? 2 : k ? 0 : 1); return [...m].sort(([a], [b]) => last(a) - last(b)).map(([k, l]) => [k, l.sort((a, b) => a.name.localeCompare(b.name))] as const); }, [room.members, me.login, me.status]);
  return (
    <>
      {room.about && <p className="pre dim small">{room.about}</p>}
      {groups.map(([k, l]) => <div key={k} className="mems" data-off={k === "\0" || undefined}><h4>{k === "\0" ? t("offline") : k === "\u0001" ? t("st_bots") : k || t("members")} {l.length}</h4>{l.map((m) => <button key={m.login} type="button" className="person" onClick={() => openDialog({ kind: "profile", login: m.login })}><Avatar login={m.login} name={m.name} size={34} status={m.bot ? undefined : m.status} /><span><b className={m.color ? "rc" : undefined} style={{ "--rc": m.color } as React.CSSProperties}>{m.name}{m.bot && <em className="tag">{t("bot")}</em>}{m.login === room.owner && <Crown size={13} aria-label={t("owner")} />}</b></span></button>)}</div>)}
    </>
  );
}

type Wait = { id: number; login: string; name: string };
function Group({ room }: { room: Room }) {
  const t = useT(), me = useStore((s) => s.me!), own = room.can.manage, [name, setName] = useState(room.name), [about, setAbout] = useState(room.about || ""), [wait, setWait] = useState<Wait[]>([]), [link, setLink] = useState(""), g = `/api/groups/${room.id}`;
  useEffect(() => { setName(room.name); setAbout(room.about || ""); }, [room.name, room.about]);
  const waiting = () => { if (own) api<{ pending: Wait[] }>(g + "/pending").then((r) => setWait(r.pending), () => {}); };
  useEffect(waiting, [room]);
  const photo = async () => { const f = await pickImage(); if (!f) return; let avatar: string; try { avatar = await cropped(f, 384); } catch { return fail(new ApiError("bad_image", 0, null)); } await act(api(g, { avatar }), t("saved")); };
  const mk = async () => { try { const r = await api<{ code: string }>(g + "/invites", {}); setLink(`${location.origin}/invite/${r.code}`); } catch (e) { fail(e); } };
  const order = { online: 0, dnd: 1, invisible: 2, offline: 3 }, list = (room.members || []).map((m) => (m.login === me.login ? { ...m, status: me.status } : m)).sort((a, b) => Number(b.login === room.owner) - Number(a.login === room.owner) || order[a.status] - order[b.status] || a.name.localeCompare(b.name));
  const memberMenu = (m: { login: string; name: string }, e: React.MouseEvent<HTMLElement>) => openMenu(e.currentTarget, [{ icon: <MessageCircle size={17} />, label: t("message"), run: () => go("/app/dm/" + m.login) }, ...(own && m.login !== me.login ? [{ icon: <UserMinus size={17} />, label: t("kick"), danger: true, run: async () => { if (await confirm(t("kick_q", { name: m.name }), t("remove"))) await act(api(g + "/members", { remove: m.login })); } }] as Item[] : [])]);
  return (
    <>
      <div className="info-top">{own ? <button type="button" className="ava-edit" aria-label={t("change_photo")} onClick={photo}><Avatar group={room.id} channel={room.kind === "channel"} name={room.name} size={92} /><i><Camera size={20} /></i></button> : <Avatar group={room.id} channel={room.kind === "channel"} name={room.name} size={92} />}
        {own ? <form className="inline" onSubmit={(e) => { e.preventDefault(); if (name.trim() && name !== room.name) void act(api(g, { name: name.trim() }), t("saved")); }}><input className="plain title-in" value={name} maxLength={64} aria-label={t("group_name")} onChange={(e) => setName(e.target.value)} />{name.trim() && name !== room.name && <button className="ib" aria-label={t("save")}><Check size={18} /></button>}</form> : <h3>{room.name}</h3>}
        <p className="dim">{plural(room.members?.length || 0, "members_one", "members_few", "members_many")}</p>{!own && room.about && <p className="pre">{room.about}</p>}</div>
      {own && <div className="set"><div className="set-row"><span><b>{t("public")}</b><small>{t("public_d")}</small></span><Switch on={!!room.isPublic} label={t("public")} onChange={(on) => act(api(g + "/public", { on, about })).then(() => reload())} /></div>
        <div className="set-row"><span><b>{t("adult_group")}</b><small>{t("adult_group_d")}</small></span><Switch on={!!room.nsfw} label={t("adult_group")} onChange={(nsfw) => void asAdult(nsfw, () => act(api(g, { nsfw })).then(() => reload()))} /></div>
        <form className="inline" onSubmit={(e) => { e.preventDefault(); void act(api(g + "/public", { on: !!room.isPublic, about }), t("saved")).then(() => reload()); }}><input className="plain" value={about} maxLength={200} placeholder={t("description")} aria-label={t("description")} onChange={(e) => setAbout(e.target.value)} />{about !== (room.about || "") && <button className="ib" aria-label={t("save")}><Check size={18} /></button>}</form></div>}
      {wait.length > 0 && <div className="set"><h4>{t("approvals")}</h4>{wait.map((w) => <div key={w.id} className="person"><Avatar login={w.login} name={w.name} size={36} /><span><b>{w.name}</b><small>&lrm;@{w.login}</small></span><IconBtn label={t("approve")} onClick={() => act(api(`${g}/pending/${w.id}`, { action: "approve" })).then(waiting)}><Check size={18} /></IconBtn><IconBtn label={t("decline")} onClick={() => act(api(`${g}/pending/${w.id}`, { action: "decline" })).then(waiting)}><X size={18} /></IconBtn></div>)}</div>}
      <div className="set">
        <button type="button" className="set-btn" onClick={() => openDialog({ kind: "add", room })}><UserPlus size={18} /> {t("add_people")}</button>
        {link ? <div className="link-box"><code>{link}</code><IconBtn label={t("copy")} onClick={() => copy(link)}><Copy size={17} /></IconBtn><small className="dim">{t("link_note")}</small></div> : <button type="button" className="set-btn" onClick={mk}><Link2 size={18} /> {t("invite_link")}</button>}
      </div>
      <div className="set"><h4>{t("members")}</h4>{list.map((m) => <div key={m.login} className="person"><button type="button" className="person-go" onClick={() => openDialog({ kind: "profile", login: m.login })}><Avatar login={m.login} name={m.name} size={36} status={m.bot ? undefined : m.status} /><span><b>{m.name}{m.login === room.owner && <Crown size={13} aria-label={t("owner")} />}</b><small>{m.bot ? t("bot") : t(m.status as Key)}</small></span></button>{m.login !== me.login && <IconBtn label={t("more")} tip={false} onClick={(e) => memberMenu(m, e)}><EllipsisVertical size={17} /></IconBtn>}</div>)}</div>
    </>
  );
}

type Fav = { id: number; name: string; ts: number; type: string; text: string; mediaName: string | null };
function Favs({ room }: { room: Room }) {
  const t = useT(), [list, setList] = useState<Fav[] | null>(null), n = room.favs.length;
  useEffect(() => { let on = true; api<Fav[]>("/api/fav-messages?room=" + encodeURIComponent(room.room)).then((l) => on && setList(l), () => on && setList([])); return () => { on = false; }; }, [room.room, n]);
  return <div className="set"><h4><Star size={14} /> {t("favourites")}</h4>{list?.length ? list.map((f) => <button key={f.id} type="button" className="fav" onClick={() => go(`${room.link}?m=${f.id}`, { replace: true })}><b>{f.name}</b><time>{when(f.ts)}</time><span>{f.type === "e2e" ? t("encrypted") : f.text || f.mediaName || t("file")}</span></button>) : <p className="dim">{t("no_favourites")}</p>}</div>;
}
function AutoClear({ room }: { room: Room }) {
  const t = useT(), D = 864e5, o: [number, Key][] = [[0, "ac_off"], [D, "ac_day"], [7 * D, "ac_week"], [30 * D, "ac_month"]];
  return <div className="set"><label className="set-row"><span><b>{t("auto_clear")}</b><small>{t("auto_clear_d")}</small></span><select value={room.autoClearMs || 0} onChange={(e) => act(api("/api/dm-settings", { room: room.room, autoClearMs: Number(e.target.value) })).then(() => reload())}>{!o.some(([v]) => v === (room.autoClearMs || 0)) && <option value={room.autoClearMs}>{Math.round(room.autoClearMs / D)} d</option>}{o.map(([v, k]) => <option key={v} value={v}>{t(k)}</option>)}</select></label></div>;
}
function Danger({ room }: { room: Room }) {
  const tt = useT(), name = room.name, g = `/api/groups/${room.id}`;
  if (room.kind === "dm") return <div className="set">{room.can.why === "blocked" ? null : <button type="button" className="set-btn bad" onClick={() => block(room.login!, name)}><Ban size={18} /> {tt("block")}</button>}{!room.bot && <button type="button" className="set-btn bad" onClick={() => openDialog({ kind: "report", login: room.login!, name })}><Flag size={18} /> {tt("report")}</button>}</div>;
  return <div className="set">{room.can.manage ? <button type="button" className="set-btn bad" onClick={async () => { if (await confirm(tt("delete_group_q", { name }), tt("del"))) await act(api(g, undefined, "DELETE")); }}><Trash2 size={18} /> {tt("delete_group")}</button>
    : <button type="button" className="set-btn bad" onClick={async () => { if (await confirm(tt("leave_q", { name }), tt("leave")) && await act(api(g + "/leave", {}))) go("/app", { replace: true }); }}><LogOut size={18} /> {tt("leave")}</button>}</div>;
}
export async function block(login: string, name: string) { if (await confirm(t("block_q", { name }), t("block")) && await act(api("/api/relations", { target: login, action: "block" }))) reload(); }
