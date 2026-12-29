// The "Servers" side of the list: your servers, and the channels of the one you are in. A text channel is a chat; a voice
// channel is walked into with one press, and the call sits in the small bar until you open it.
import { Emo } from "../lib/emoji";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowDown, ArrowLeft, ArrowUp, AtSign, Bell, BellOff, ChevronDown, Compass, EllipsisVertical, FolderPlus, Hash, Headphones, House, Link2, Lock, LogOut, MessageSquare, MicOff, Pencil, Plus, Podcast, Settings as Cog, Trash2, UserPlus, Volume2 } from "lucide-react";
import { act, fail, loadServers, useStore } from "../lib/store";
import { api } from "../lib/api";
import { go, useUnder } from "../lib/router";
import { plural, t, useT, type Key } from "../lib/i18n";
import { can, catName, counts, groupsOf, layoutOf, moveTo, runs, setLast, step, stepCat, type Layout } from "../lib/servers";
import { motionOff, zoom } from "../lib/theme";
import { joinCall } from "../call/engine";
import { useCall } from "../call/state";
import type { Cat, Channel, Server } from "../lib/types";
import { Wave } from "../bencho/Wave";
import { Avatar, confirm, cx, Empty, IconBtn, openMenu, useHold, usePhone, type Item } from "../ui/ui";
import { Glide, OPEN, SOFT } from "../ui/Glide";
import { copy } from "./Message";
import { adultOk } from "./Age";
import { openDialog } from "./Dialogs";

// The list of servers. Pressing one opens it: its row grows into the header of its channels, which come in below.
const KEY = "dialog_server_open", grow: { at: DOMRect | null } = { at: null };
const HOME = (id: string) => "/app/s/" + id;
export function ServerList() {
  const t = useT(), phone = usePhone(), list = useStore((s) => s.servers), r = useUnder(), at = r.view === "chat" ? r.key : "", here = r.view === "server" ? r.id : /^\/app\/s\/(\d+)\//.exec(at)?.[1], [open, setOpen] = useState(() => here || localStorage.getItem(KEY) || ""), put = (id: string) => { localStorage.setItem(KEY, id); setOpen(id); };
  useEffect(() => { if (here) { put(here); if (at) setLast(here, at); } }, [here, at]);   // whichever way you got into a channel, its server is the open one
  const one = list.find((s) => s.id === open);
  // On a computer the server's own page opens beside its channels; on a phone the channels carry it on top.
  const enter = (s: Server, row: HTMLElement) => { grow.at = row.getBoundingClientRect(); put(s.id); if (!phone && here !== s.id) go(HOME(s.id), { replace: r.view === "chat" || r.view === "server" }); };
  const leave = () => { put(""); if (phone && r.view === "server") go("/app", { replace: true }); };
  if (!list.length) return <Empty icon={<Hash size={26} />} title={t("sv_none")} sub={t("sv_none_d")}><button type="button" className="btn primary" onClick={() => openDialog({ kind: "server" })}><Plus size={17} />{t("sv_new")}</button><button type="button" className="btn" onClick={() => go("/app/people/discover")}><Compass size={17} />{t("discover")}</button></Empty>;
  return (
    <div className="sv-slide"><AnimatePresence initial={false} mode="popLayout">
      {one ? <motion.div key={"one" + one.id} className="sv-one" exit={{ opacity: 0, y: 14, transition: { duration: 0.16 } }}><Pane s={one} back={leave} hero={phone} /></motion.div>
        : <motion.div key="all" className="sv-all" initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, transition: { duration: 0.12 } }} transition={OPEN}>{list.map((s) => <One key={s.id} s={s} open={(el) => enter(s, el)} />)}<span className="sv-adds"><button type="button" className="sv-add" onClick={() => openDialog({ kind: "server" })}><Plus size={18} />{t("sv_new")}</button><button type="button" className="sv-add" onClick={() => go("/app/people/discover")}><Compass size={18} />{t("discover")}</button></span></motion.div>}
    </AnimatePresence></div>
  );
}

export function serverMenu(s: Server): Item[] {
  const level = (l: Server["level"]) => act(api(`/api/v2/servers/${s.id}/notify`, { level: l }));
  return [
    ...(can(s, "invite") ? [{ icon: <UserPlus size={17} />, label: t("sv_invite"), run: () => openDialog({ kind: "svinvite", id: s.id }) }] : []),
    ...(can(s, "channels") ? [{ icon: <Plus size={17} />, label: t("sv_new_ch"), run: () => openDialog({ kind: "svset", id: s.id, tab: "channels", edit: "new" }) }, { icon: <FolderPlus size={17} />, label: t("sv_new_cat"), run: () => openDialog({ kind: "svcat", id: s.id }) }] : []),
    ...(runs(s) ? [{ icon: <Cog size={17} />, label: t("sv_settings"), run: () => openDialog({ kind: "svset", id: s.id }) }] : []),
    { icon: <Bell size={17} />, label: t("tab_notifications"), sub: ([["all", "sv_lv_all"], ["mentions", "sv_lv_men"], ["none", "sv_lv_none"]] as [Server["level"], Key][]).map(([l, k]): Item => ({ label: t(k), radio: true, checked: s.level === l, run: () => void level(l) })) },
    ...(s.owner ? [] : ["-", { icon: <LogOut size={17} />, label: t("sv_leave"), danger: true, run: async () => { if (await confirm(t("leave_q", { name: s.name }), t("leave"))) void act(api(`/api/v2/servers/${s.id}/leave`, {})); } }] as Item[]),
  ];
}
export function channelMenu(s: Server, c: Channel): Item[] {
  const set = (muted: number | null) => act(api("/api/v2/chat", { room: c.room, muted }));
  return [
    ...(c.voice ? [{ icon: <MessageSquare size={17} />, label: t("sv_open_chat"), run: () => go(c.link) }] : []),
    c.muted ? { icon: <Volume2 size={17} />, label: t("unmute"), run: () => set(null) } : { icon: <BellOff size={17} />, label: t("mute"), sub: [{ label: t("mute_1h"), run: () => set(Date.now() + 36e5) }, { label: t("mute_8h"), run: () => set(Date.now() + 288e5) }, { label: t("mute_ever"), run: () => set(0) }] },
    { icon: <Link2 size={17} />, label: t("sv_copy_ch"), run: () => copy(location.origin + c.link.replace("/app/", "/go/")) },
    ...(can(s, "channels") ? ["-" as const, { icon: <Pencil size={17} />, label: t("sv_edit_ch"), run: () => openDialog({ kind: "svset", id: s.id, tab: "channels", edit: c.id }) }, ...([true, false] as const).flatMap((up) => { const to = step(orderOf(s), Number(c.id), up); return to ? [{ icon: up ? <ArrowUp size={17} /> : <ArrowDown size={17} />, label: t(up ? "sv_up" : "sv_down"), run: () => void arrange(s, to) }] : []; }),
      { icon: <Trash2 size={17} />, label: t("del"), danger: true, run: async () => { if (await confirm(t("delete_group_q", { name: c.name }), t("del"))) void act(api(`/api/v2/servers/${s.id}/channels/${c.id}`, undefined, "DELETE")); } }] : []),
  ];
}
// ---------- headings, and putting things in order ----------
const orderOf = (s: Server) => layoutOf(s.cats || [], s.channels, (c) => c.in);
// Drawn at once; the server's answer comes after, and if it says no the list goes back.
export async function arrange(s: Server, l: Layout) {
  const ch = new Map(s.channels.map((c) => [Number(c.id), c])), cats = new Map((s.cats || []).map((k) => [k.id, k]));
  useStore.setState((x) => ({ servers: x.servers.map((y) => (y.id === s.id ? { ...y, cats: l.cats.map((id) => cats.get(id)!), channels: l.channels.map((c) => ({ ...ch.get(c.id)!, in: c.cat })) } : y)) }));
  if (!(await act(api(`/api/v2/servers/${s.id}/layout`, l)))) loadServers();
}
export const dropCat = async (id: string, k: Cat) => { if (await confirm(t("sv_cat_del_q", { name: catName(k) }), t("del"))) void act(api(`/api/v2/servers/${id}/cats/${k.id}`, undefined, "DELETE")); };
export function catMenu(s: Server, k: Cat | undefined): Item[] {
  const add = (edit: string) => () => openDialog({ kind: "svset", id: s.id, tab: "channels", edit, cat: k?.id });
  return [
    { icon: <Hash size={17} />, label: t("sv_add_text"), run: add("new") }, { icon: <Volume2 size={17} />, label: t("sv_add_voice"), run: add("voice") }, { icon: <Podcast size={17} />, label: t("sv_add_stage"), run: add("stage") },
    ...(k ? ["-" as const, { icon: <Pencil size={17} />, label: t("sv_cat_name"), run: () => openDialog({ kind: "svcat", id: s.id, cat: k }) }, ...([true, false] as const).flatMap((up) => { const to = stepCat(orderOf(s), k.id, up); return to ? [{ icon: up ? <ArrowUp size={17} /> : <ArrowDown size={17} />, label: t(up ? "sv_up" : "sv_down"), run: () => void arrange(s, to) }] : []; }), { icon: <Trash2 size={17} />, label: t("sv_cat_del"), danger: true, run: () => void dropCat(s.id, k) }] : []),
  ];
}
const FK = "dialog_cats_shut", folded = (): number[] => { try { return JSON.parse(localStorage.getItem(FK) || "[]"); } catch { return []; } };
const Badge = ({ n, at }: { n: number; at?: boolean }) => <i className="badge">{at && <AtSign size={11} strokeWidth={3} />}{n > 99 ? "99+" : n}</i>;

function One({ s, open }: { s: Server; open: (row: HTMLElement) => void }) {
  const t = useT(), hold = useHold((e) => openMenu(e, serverMenu(s))), n = s.channels.reduce((a, c) => a + counts(s, c), 0), news = !n && s.channels.some((c) => c.unread && !c.muted), talk = s.channels.reduce((a, c) => a + c.people.length, 0);
  return (
    <div className="chat-row sv-row" data-banner={s.banner || undefined} {...hold}>
      {s.banner && <Banner id={s.id} still className="row-ban" />}
      <button type="button" className="sv-go" onClick={(e) => open(e.currentTarget.parentElement!)}>
        <Avatar server={s.id} name={s.name} size={46} />
        <span className="row-main"><span className="row-top"><b>{s.name}</b>{s.nsfw && <Adult />}</span><span className="row-sub"><span>{talk ? <em className="live"><Volume2 size={13} /> {t("sv_talking", { n: talk })}</em> : plural(s.members, "members_one", "members_few", "members_many")}</span></span></span>
        {n > 0 ? <Badge n={n} at={s.level !== "all"} /> : news && <i className="sv-dot" />}
      </button>
      <IconBtn label={`${t("more")}: ${s.name}`} tip={false} className="small sv-more" onClick={(e) => openMenu(e.currentTarget, serverMenu(s))}><EllipsisVertical size={17} /></IconBtn>
    </div>
  );
}
export const Adult = () => <i className="adult" aria-label={t("adult_tag")}>18+</i>;
// still: the picture that doesn't move, where many are shown at once.
export function Banner({ id, className = "", still }: { id: string; className?: string; still?: boolean }) { const v = useStore((s) => s.ava["b" + id]); return <img className={"sv-banner " + className} src={`/api/server-banner/${id}?${still ? "still=1&" : ""}${v ? "v=" + v : ""}`} alt="" loading="lazy" decoding="async" draggable={false} />; }
// A channel's own icon (an emoji or a picture); without one: what is given as the children.
export function ChIcon({ c, size = 17, children }: { c: { id?: string; emoji?: string; pic?: boolean | string }; size?: number; children?: ReactNode }) {
  const v = useStore((s) => s.ava["c" + c.id]);
  return c.emoji ? <i className="ch-emo" style={{ fontSize: size }}><Emo e={c.emoji} /></i> : c.pic ? <img className="ch-pic" src={`/api/channel-avatar/${c.id}${v ? "?v=" + v : ""}`} alt="" width={size + 3} height={size + 3} draggable={false} /> : <>{children}</>;
}
type Drag = { id: number } | null;
function Pane({ s, back, hero }: { s: Server; back: () => void; hero: boolean }) {
  const t = useT(), me = useStore((x) => x.me!), [busy, setBusy] = useState(false), boss = can(s, "channels"), groups = groupsOf(s), [shut, setShut] = useState(folded), head = useRef<HTMLElement>(null), body = useRef<HTMLDivElement>(null), r = useUnder(), home = r.view === "server" && r.id === s.id, online = s.online || 1;
  const own = async () => { if (busy) return; setBusy(true); try { const c = await api<{ room: string; name: string }>(`/api/v2/servers/${s.id}/voice`, { name: t("sv_own_name", { name: me.name }) }); loadServers(); void joinCall(c.room, `${c.name} · ${s.name}`, "voice"); } catch (e) { fail(e); } setBusy(false); };
  // The row that was pressed grows into this header.
  useLayoutEffect(() => {
    const a = grow.at, el = head.current!; grow.at = null; if (!a || motionOff()) return; const b = el.getBoundingClientRect(), z = zoom(), how = { duration: 380, easing: `cubic-bezier(${SOFT})` };
    el.animate([{ transform: `translateY(${(a.top - b.top) / z}px)`, height: a.height / z + "px", minHeight: 0 }, { transform: "none", height: b.height / z + "px", minHeight: 0 }], how);
    body.current!.animate([{ opacity: 0, transform: "translateY(26px)" }, { opacity: 1, transform: "none" }], { ...how, delay: 50, fill: "backwards" });
  }, []);
  // ---------- dragging a channel to another place (a mouse; on a phone the menu moves it) ----------
  const [drag, setDrag] = useState<Drag>(null), [over, setOver] = useState<{ cat: number | null; before: number | null; mark: string } | null>(null);
  const hold = (c: Channel) => (boss && !hero ? { draggable: true, onDragStart: (e: React.DragEvent) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", location.origin + c.link.replace("/app/", "/go/")); setDrag({ id: Number(c.id) }); }, onDragEnd: () => { setDrag(null); setOver(null); } } : {});
  const at = (cat: number | null, list: Channel[], c?: Channel) => (drag ? { onDragOver: (e: React.DragEvent<HTMLElement>) => { e.preventDefault(); const q = e.currentTarget.getBoundingClientRect(), low = !!c && e.clientY > q.top + q.height / 2, i = c ? list.indexOf(c) + (low ? 1 : 0) : 0, before = list[i] ? Number(list[i].id) : null; setOver((o) => (o?.mark === (c ? c.id + (low ? "z" : "a") : "h" + cat) ? o : { cat, before, mark: c ? c.id + (low ? "z" : "a") : "h" + cat })); }, onDrop: (e: React.DragEvent) => { e.preventDefault(); if (over) void arrange(s, moveTo(orderOf(s), drag.id, over.cat, over.before)); setDrag(null); setOver(null); } } : {});
  const fold = (id: number) => { const l = shut.includes(id) ? shut.filter((x) => x !== id) : [...shut, id]; localStorage.setItem(FK, JSON.stringify(l)); setShut(l); };
  const voices = groups.find((g) => g.cat?.std === "voice") || groups.find((g) => g.list.some((c) => c.voice)) || groups.at(-1);   // where "my own voice channel" stands
  return (
    <>
      <header className="sv-head" ref={head} data-banner={s.banner || undefined} data-hero={hero || undefined}>{s.banner && <Banner id={s.id} />}<IconBtn label={t("servers")} tip={false} className="small sv-back" onClick={back}><ArrowLeft size={19} /></IconBtn><Avatar server={s.id} name={s.name} size={hero ? 72 : 34} />
        {hero ? <b>{t("sv_welcome", { name: s.name })}{s.nsfw && <Adult />}<small>{plural(s.members, "members_one", "members_few", "members_many")} · {t("online_n", { n: online })}</small></b> : <b>{s.name}{s.nsfw && <Adult />}</b>}
        <IconBtn label={`${t("more")}: ${s.name}`} tip={false} className="small sv-more" onClick={(e) => openMenu(e.currentTarget, serverMenu(s))}><EllipsisVertical size={18} /></IconBtn></header>
      <div className="sv-chs" ref={body} data-drag={!!drag || undefined}><Glide of=".ch-row[data-on]" />
        {!hero && <a href={HOME(s.id)} className="ch-row" data-on={home || undefined} aria-current={home ? "page" : undefined} onClick={(e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); go(HOME(s.id), { replace: true }); }}><House size={17} /><span>{t("sv_home")}</span></a>}
        {hero && s.about && <p className="dim sv-about">{s.about}</p>}
        {groups.map((g) => { const k = g.cat, name = k ? catName(k) : t("sv_channels"), closed = !!k && shut.includes(k.id), list = closed ? g.list.filter((c) => (c.unread && !c.muted) || c.link === (r.view === "chat" ? r.key : "") || c.people.length) : g.list, mine = g === voices && can(s, "join"); return (k || g.list.length > 0 || mine) && (
          <div key={g.key} className="sv-grp" role="group" aria-label={name}>
            {k && <h4 data-drop={over?.mark === "h" + g.id ? "z" : undefined} {...at(g.id, g.list)} onContextMenu={boss ? (e) => { e.preventDefault(); openMenu(e, catMenu(s, k)); } : undefined}><button type="button" className="sv-fold" aria-expanded={!closed} onClick={() => fold(k.id)}><ChevronDown size={13} /><span>{name}</span></button>{boss && <IconBtn label={`${t("more")}: ${name}`} tip={false} className="small" onClick={(e) => openMenu(e.currentTarget, catMenu(s, k))}><Plus size={15} /></IconBtn>}</h4>}
            {list.map((c) => <div key={c.id} className="ch-at" data-drop={over && over.mark.slice(0, -1) === c.id ? over.mark.slice(-1) : undefined} data-gone={drag?.id === Number(c.id) || undefined} {...hold(c)} {...at(g.id, g.list, c)}>{c.voice ? <Voice s={s} c={c} /> : <Text s={s} c={c} />}</div>)}
            {mine && !closed && <button type="button" className="ch-row ch-own" disabled={busy} onClick={own}><Plus size={17} /><span>{t("sv_own")}</span></button>}
          </div>); })}
        {!s.channels.length && <div className="sv-nothing"><p className="dim small">{t("sv_no_ch")}</p>{boss && <button type="button" className="btn small" onClick={(e) => openMenu(e.currentTarget, catMenu(s, undefined))}><Plus size={15} />{t("sv_new_ch")}</button>}</div>}
      </div>
    </>
  );
}
const useHere = (link: string) => { const r = useUnder(); return { on: r.view === "chat" && r.key === link, open: (e: React.MouseEvent) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); go(link, { replace: r.view === "chat" }); } }; };
export function Text({ s, c }: { s: Server; c: Channel }) {
  const { on, open } = useHere(c.link), hold = useHold((e) => openMenu(e, channelMenu(s, c))), n = counts(s, c);
  return <a href={c.link} className="ch-row" data-on={on || undefined} data-new={(c.unread > 0 && !c.muted) || undefined} data-muted={c.muted || undefined} aria-current={on ? "page" : undefined} {...hold} onClick={open}><ChIcon c={c} /><span>{c.name}</span>{c.closed && <Lock size={13} aria-label={t("sv_private")} />}{c.nsfw && !s.nsfw && <Adult />}{c.muted && <BellOff size={13} aria-label={t("mute")} />}{n > 0 && <Badge n={n} at={s.level !== "all"} />}</a>;
}
export const joinVoice = (s: Server, c: Channel) => { const now = useCall.getState(); if (now.phase !== "idle" && now.room === c.room) return useCall.setState({ view: "dock" }); if (c.locked || (c.nsfw && !adultOk(c.room))) return go(c.link); void joinCall(c.room, `${c.name} · ${s.name}`, "voice"); };   // 18+: the question comes first
function Voice({ s, c }: { s: Server; c: Channel }) {
  const t = useT(), { on, open } = useHere(c.link), hold = useHold((e) => openMenu(e, channelMenu(s, c))), inside = useCall((x) => x.phase !== "idle" && x.room === c.room), mic = useCall((x) => x.mic), peers = useCall((x) => x.peers), me = useStore((x) => x.me!.login), n = counts(s, c), seats = c.stage ? 0 : c.seats || 0, full = !inside && seats > 0 && c.people.length >= seats && !can(s, "voice"), up = c.stage ? c.people.filter((p) => p.on) : c.people, hears = c.people.length - up.length, Icon = c.stage ? Podcast : Volume2;
  return (
    <div className="sv-voice" data-in={inside || undefined}>
      <div className="ch-row" data-on={on || undefined} {...hold}>
        <button type="button" className="ch-go" disabled={!c.join || full} aria-label={`${t(inside ? "expand" : "join")}: ${c.name}`} onClick={() => joinVoice(s, c)}><ChIcon c={c}>{c.closed || !c.join ? <Lock size={16} /> : <Icon size={17} />}</ChIcon><span>{c.name}</span>{c.nsfw && !s.nsfw && <Adult />}{seats > 0 && <small>{c.people.length}/{seats}</small>}</button>
        {n > 0 && <Badge n={n} at={s.level !== "all"} />}<a href={c.link} className="ib small" aria-label={`${t("sv_open_chat")}: ${c.name}`} data-new={c.unread > 0 || undefined} onClick={open}><MessageSquare size={15} /></a>
      </div>
      <AnimatePresence initial={false}>{up.map((p) => { const off = inside && (p.login === me ? !mic : peers.find((x) => x.login === p.login)?.mic === false); return (
        <motion.button key={p.login} type="button" className="ch-man" onClick={() => openDialog({ kind: "profile", login: p.login })} initial={{ height: 0, opacity: 0 }} animate={{ height: 32, opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={OPEN}><Avatar login={p.login} name={p.name} size={22} /><span className={cx(p.login === me && "me-in")}>{p.name}</span>{inside && (off ? <MicOff size={13} aria-label={t("mic_off")} /> : <Wave login={p.login} />)}</motion.button>); })}{hears > 0 && <motion.span key="hears" className="ch-man ch-hears" initial={{ height: 0, opacity: 0 }} animate={{ height: 28, opacity: 1 }} exit={{ height: 0, opacity: 0 }}><Headphones size={14} /><span>{t("stage_hears_n", { n: hears })}</span></motion.span>}</AnimatePresence>
    </div>
  );
}
