// The "Servers" side of the list: your servers, and the channels of the one you are in. A text channel is a chat; a voice
// channel is walked into with one press, and the call sits in the small bar until you open it.
import { useEffect, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowLeft, AtSign, Bell, BellOff, Compass, EllipsisVertical, Hash, Link2, Lock, LogOut, MessageSquare, MicOff, Pencil, Plus, Settings as Cog, UserPlus, Volume2 } from "lucide-react";
import { act, fail, loadServers, useStore } from "../lib/store";
import { api } from "../lib/api";
import { go, useUnder } from "../lib/router";
import { mirrored, plural, t, useT, type Key } from "../lib/i18n";
import { can, counts, groupsOf, lastOf, runs, setLast, VOICE_MAX } from "../lib/servers";
import { joinCall } from "../call/engine";
import { useCall } from "../call/state";
import type { Channel, Server } from "../lib/types";
import { Wave } from "../bencho/Wave";
import { Avatar, confirm, cx, Empty, IconBtn, openMenu, useHold, usePhone, type Item } from "../ui/ui";
import { copy } from "./Message";
import { adultOk } from "./Age";
import { openDialog } from "./Dialogs";

// The list of servers; pressing one slides it away to the left and its channels come in from the right.
const KEY = "dialog_server_open", slide = { type: "spring", stiffness: 460, damping: 44 } as const;
export function ServerList() {
  const t = useT(), phone = usePhone(), list = useStore((s) => s.servers), r = useUnder(), at = r.view === "chat" ? r.key : "", here = /^\/app\/s\/(\d+)\//.exec(at)?.[1], [open, setOpen] = useState(() => here || localStorage.getItem(KEY) || ""), put = (id: string) => { localStorage.setItem(KEY, id); setOpen(id); };
  useEffect(() => { if (here) { put(here); setLast(here, at); } }, [here, at]);   // whichever way you got into a channel, its server is the open one
  const one = list.find((s) => s.id === open), [way, back] = mirrored() ? ["-", ""] : ["", "-"];
  // On a computer the server's last channel opens with it, and the members beside it.
  const enter = (s: Server) => { put(s.id); const c = lastOf(s); if (!phone && c && here !== s.id) go(c.link, { replace: r.view === "chat" }); };
  if (!list.length) return <Empty icon={<Hash size={26} />} title={t("sv_none")} sub={t("sv_none_d")}><button type="button" className="btn primary" onClick={() => openDialog({ kind: "server" })}><Plus size={17} />{t("sv_new")}</button><button type="button" className="btn" onClick={() => go("/app/people/discover")}><Compass size={17} />{t("discover")}</button></Empty>;
  return (
    <div className="sv-slide"><AnimatePresence initial={false} mode="popLayout">
      {one ? <motion.div key="one" className="sv-one" initial={{ x: way + "100%", opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: way + "100%", opacity: 0 }} transition={slide}><Pane s={one} back={() => put("")} /></motion.div>
        : <motion.div key="all" className="sv-all" initial={{ x: back + "60%", opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: back + "60%", opacity: 0 }} transition={slide}>{list.map((s) => <One key={s.id} s={s} open={() => enter(s)} />)}<span className="sv-adds"><button type="button" className="sv-add" onClick={() => openDialog({ kind: "server" })}><Plus size={18} />{t("sv_new")}</button><button type="button" className="sv-add" onClick={() => go("/app/people/discover")}><Compass size={18} />{t("discover")}</button></span></motion.div>}
    </AnimatePresence></div>
  );
}

export function serverMenu(s: Server): Item[] {
  const level = (l: Server["level"]) => act(api(`/api/v2/servers/${s.id}/notify`, { level: l }));
  return [
    ...(can(s, "invite") ? [{ icon: <UserPlus size={17} />, label: t("sv_invite"), run: () => openDialog({ kind: "svinvite", id: s.id }) }] : []),
    ...(can(s, "channels") ? [{ icon: <Plus size={17} />, label: t("sv_new_ch"), run: () => openDialog({ kind: "svset", id: s.id, tab: "channels", edit: "new" }) }] : []),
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
    ...(can(s, "channels") ? [{ icon: <Pencil size={17} />, label: t("sv_edit_ch"), run: () => openDialog({ kind: "svset", id: s.id, tab: "channels", edit: c.id }) }] : []),
  ];
}
const Badge = ({ n, at }: { n: number; at?: boolean }) => <i className="badge">{at && <AtSign size={11} strokeWidth={3} />}{n > 99 ? "99+" : n}</i>;

function One({ s, open }: { s: Server; open: () => void }) {
  const t = useT(), hold = useHold((e) => openMenu(e, serverMenu(s))), n = s.channels.reduce((a, c) => a + counts(s, c), 0), news = !n && s.channels.some((c) => c.unread && !c.muted), talk = s.channels.reduce((a, c) => a + c.people.length, 0);
  return (
    <div className="chat-row sv-row" {...hold}>
      <button type="button" className="sv-go" onClick={open}>
        <Avatar server={s.id} name={s.name} size={46} />
        <span className="row-main"><span className="row-top"><b>{s.name}</b>{s.nsfw && <Adult />}</span><span className="row-sub"><span>{talk ? <em className="live"><Volume2 size={13} /> {t("sv_talking", { n: talk })}</em> : plural(s.members, "members_one", "members_few", "members_many")}</span></span></span>
        {n > 0 ? <Badge n={n} at={s.level !== "all"} /> : news && <i className="sv-dot" />}
      </button>
      <IconBtn label={`${t("more")}: ${s.name}`} tip={false} className="small sv-more" onClick={(e) => openMenu(e.currentTarget, serverMenu(s))}><EllipsisVertical size={17} /></IconBtn>
    </div>
  );
}
export const Adult = () => <i className="adult" aria-label={t("adult_tag")}>18+</i>;
export function Banner({ id, className = "" }: { id: string; className?: string }) { const v = useStore((s) => s.ava["b" + id]); return <img className={"sv-banner " + className} src={`/api/server-banner/${id}${v ? "?v=" + v : ""}`} alt="" loading="lazy" decoding="async" draggable={false} />; }
// A channel's own icon (an emoji or a picture); without one: what is given as the children.
export function ChIcon({ c, size = 17, children }: { c: { id?: string; emoji?: string; pic?: boolean | string }; size?: number; children?: ReactNode }) {
  const v = useStore((s) => s.ava["c" + c.id]);
  return c.emoji ? <i className="ch-emo" style={{ fontSize: size }}>{c.emoji}</i> : c.pic ? <img className="ch-pic" src={`/api/channel-avatar/${c.id}${v ? "?v=" + v : ""}`} alt="" width={size + 3} height={size + 3} draggable={false} /> : <>{children}</>;
}
function Pane({ s, back }: { s: Server; back: () => void }) {
  const t = useT(), me = useStore((x) => x.me!), mine = s.channels.find((c) => c.own === me.login), [busy, setBusy] = useState(false);
  // One voice channel for each person: pressed again, it leads back to the one that is still there.
  const own = async () => { if (mine) return joinVoice(s, mine); if (busy) return; setBusy(true); try { const r = await api<{ room: string; name: string }>(`/api/v2/servers/${s.id}/voice`, { name: t("sv_own_name", { name: me.name }) }); loadServers(); void joinCall(r.room, `${r.name} · ${s.name}`, "voice"); } catch (e) { fail(e); } setBusy(false); };
  return (
    <>
      <header className="sv-head" data-banner={s.banner || undefined}>{s.banner && <Banner id={s.id} />}<IconBtn label={t("servers")} tip={false} className="small" onClick={back}><ArrowLeft size={19} /></IconBtn><Avatar server={s.id} name={s.name} size={34} /><b>{s.name}{s.nsfw && <Adult />}</b><IconBtn label={`${t("more")}: ${s.name}`} tip={false} className="small sv-more" onClick={(e) => openMenu(e.currentTarget, serverMenu(s))}><EllipsisVertical size={18} /></IconBtn></header>
      <div className="sv-chs">
        {groupsOf(s).map((g) => (g.list.length > 0 || (g.voice !== undefined && (g.voice || can(s, "channels")))) && <div key={g.key} className="sv-grp" role="group" aria-label={g.name || t(g.voice ? "sv_voice" : "sv_text")}>
          <h4><span>{g.name || t(g.voice ? "sv_voice" : "sv_text")}</span>{can(s, "channels") && <IconBtn label={t("sv_new_ch")} tip={false} className="small" onClick={() => openDialog({ kind: "svset", id: s.id, tab: "channels", edit: g.voice ? "voice" : "new", cat: g.name })}><Plus size={15} /></IconBtn>}</h4>
          {g.list.map((c) => (c.voice ? <Voice key={c.id} s={s} c={c} /> : <Text key={c.id} s={s} c={c} />))}
          {g.voice && can(s, "join") && <button type="button" className="ch-row ch-own" disabled={busy} onClick={own}><Plus size={17} /><span>{t(mine ? "sv_own_back" : "sv_own")}</span></button>}
        </div>)}
        {!s.channels.length && !can(s, "channels") && <p className="dim small sv-nothing">{t("sv_no_ch")}</p>}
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
  const t = useT(), { on, open } = useHere(c.link), hold = useHold((e) => openMenu(e, channelMenu(s, c))), inside = useCall((x) => x.phase !== "idle" && x.room === c.room), mic = useCall((x) => x.mic), peers = useCall((x) => x.peers), me = useStore((x) => x.me!.login), n = counts(s, c), full = !inside && c.people.length >= VOICE_MAX;
  return (
    <div className="sv-voice" data-in={inside || undefined}>
      <div className="ch-row" data-on={on || undefined} {...hold}>
        <button type="button" className="ch-go" disabled={!c.join || full} aria-label={`${t(inside ? "expand" : "join")}: ${c.name}`} onClick={() => joinVoice(s, c)}><ChIcon c={c}>{c.closed || !c.join ? <Lock size={16} /> : <Volume2 size={17} />}</ChIcon><span>{c.name}</span>{c.nsfw && !s.nsfw && <Adult />}{(inside || full) && <small>{c.people.length}/{VOICE_MAX}</small>}</button>
        {n > 0 && <Badge n={n} at={s.level !== "all"} />}<a href={c.link} className="ib small" aria-label={`${t("sv_open_chat")}: ${c.name}`} data-new={c.unread > 0 || undefined} onClick={open}><MessageSquare size={15} /></a>
      </div>
      <AnimatePresence initial={false}>{c.people.map((p) => { const off = inside && (p.login === me ? !mic : peers.find((x) => x.login === p.login)?.mic === false); return (
        <motion.button key={p.login} type="button" className="ch-man" onClick={() => openDialog({ kind: "profile", login: p.login })} initial={{ height: 0, opacity: 0 }} animate={{ height: 32, opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.16 }}><Avatar login={p.login} name={p.name} size={22} /><span className={cx(p.login === me && "me-in")}>{p.name}</span>{inside && (off ? <MicOff size={13} aria-label={t("mic_off")} /> : <Wave login={p.login} />)}</motion.button>); })}</AnimatePresence>
    </div>
  );
}
