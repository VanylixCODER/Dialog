// The "Servers" side of the list: your servers, each opening downwards to its channels. A text channel is a chat; a voice
// channel is walked into with one press, and the call sits in the small bar until you open it.
import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AtSign, Bell, BellOff, ChevronRight, EllipsisVertical, Hash, Link2, Lock, LogOut, MessageSquare, MicOff, Pencil, Plus, Settings as Cog, UserPlus, Volume2 } from "lucide-react";
import { act, useStore } from "../lib/store";
import { api } from "../lib/api";
import { go, useUnder } from "../lib/router";
import { t, useT, type Key } from "../lib/i18n";
import { can, counts, groupsOf, runs, VOICE_MAX } from "../lib/servers";
import { joinCall } from "../call/engine";
import { useCall } from "../call/state";
import type { Channel, Server } from "../lib/types";
import { Wave } from "../bencho/Wave";
import { Avatar, confirm, cx, Empty, IconBtn, openMenu, useHold, type Item } from "../ui/ui";
import { copy } from "./Message";
import { openDialog } from "./Dialogs";

const KEY = "dialog_servers_open", read = (): string[] => { try { return JSON.parse(localStorage.getItem(KEY) || "[]"); } catch { return []; } };
export function ServerList() {
  const t = useT(), list = useStore((s) => s.servers), r = useUnder(), [open, setOpen] = useState(read), here = r.view === "chat" ? /^\/app\/s\/(\d+)\//.exec(r.key)?.[1] : undefined;
  const put = (id: string, on: boolean) => setOpen((o) => { const n = on ? [...new Set([...o, id])] : o.filter((x) => x !== id); localStorage.setItem(KEY, JSON.stringify(n)); return n; });
  useEffect(() => { if (here) put(here, true); }, [here]);   // whichever way you got into a channel, its server is open
  if (!list.length) return <Empty icon={<Hash size={26} />} title={t("sv_none")} sub={t("sv_none_d")}><button type="button" className="btn primary" onClick={() => openDialog({ kind: "server" })}><Plus size={17} />{t("sv_new")}</button></Empty>;
  return <>{list.map((s) => <One key={s.id} s={s} open={open.includes(s.id)} set={(on) => put(s.id, on)} />)}<button type="button" className="sv-add" onClick={() => openDialog({ kind: "server" })}><Plus size={18} />{t("sv_new")}</button></>;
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

function One({ s, open, set }: { s: Server; open: boolean; set: (on: boolean) => void }) {
  const t = useT(), hold = useHold((e) => openMenu(e, serverMenu(s))), n = s.channels.reduce((a, c) => a + counts(s, c), 0), news = !n && s.channels.some((c) => c.unread && !c.muted), talk = s.channels.reduce((a, c) => a + c.people.length, 0);
  return (
    <section className="sv" data-open={open || undefined}>
      <div className="chat-row sv-row" {...hold}>
        <button type="button" className="sv-go" aria-expanded={open} onClick={() => set(!open)}>
          <Avatar server={s.id} name={s.name} size={42} />
          <span className="row-main"><span className="row-top"><b>{s.name}</b></span><span className="row-sub"><span>{talk ? <em className="live"><Volume2 size={13} /> {t("sv_talking", { n: talk })}</em> : t("sv_channels_n", { n: s.channels.length })}</span></span></span>
          {!open && (n > 0 ? <Badge n={n} at={s.level !== "all"} /> : news && <i className="sv-dot" />)}<ChevronRight size={17} className="sv-arrow" />
        </button>
        <IconBtn label={`${t("more")}: ${s.name}`} tip={false} className="small sv-more" onClick={(e) => openMenu(e.currentTarget, serverMenu(s))}><EllipsisVertical size={17} /></IconBtn>
      </div>
      <AnimatePresence initial={false}>{open && <motion.div className="sv-chs" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ type: "spring", stiffness: 480, damping: 42 }}><div>
        {groupsOf(s).map((g) => (g.list.length > 0 || (g.voice !== undefined && can(s, "channels"))) && <div key={g.key} className="sv-grp" role="group" aria-label={g.name || t(g.voice ? "sv_voice" : "sv_text")}>
          <h4><span>{g.name || t(g.voice ? "sv_voice" : "sv_text")}</span>{can(s, "channels") && <IconBtn label={t("sv_new_ch")} tip={false} className="small" onClick={() => openDialog({ kind: "svset", id: s.id, tab: "channels", edit: g.voice ? "voice" : "new", cat: g.name })}><Plus size={15} /></IconBtn>}</h4>
          {g.list.map((c) => (c.voice ? <Voice key={c.id} s={s} c={c} /> : <Text key={c.id} s={s} c={c} />))}
        </div>)}
        {!s.channels.length && !can(s, "channels") && <p className="dim small sv-nothing">{t("sv_no_ch")}</p>}
      </div></motion.div>}</AnimatePresence>
    </section>
  );
}
const useHere = (link: string) => { const r = useUnder(); return { on: r.view === "chat" && r.key === link, open: (e: React.MouseEvent) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); go(link, { replace: r.view === "chat" }); } }; };
export function Text({ s, c }: { s: Server; c: Channel }) {
  const { on, open } = useHere(c.link), hold = useHold((e) => openMenu(e, channelMenu(s, c))), n = counts(s, c);
  return <a href={c.link} className="ch-row" data-on={on || undefined} data-new={(c.unread > 0 && !c.muted) || undefined} data-muted={c.muted || undefined} aria-current={on ? "page" : undefined} {...hold} onClick={open}>{c.closed ? <Lock size={17} /> : <Hash size={17} />}<span>{c.name}</span>{c.muted && <BellOff size={13} aria-label={t("mute")} />}{n > 0 && <Badge n={n} at={s.level !== "all"} />}</a>;
}
export const joinVoice = (s: Server, c: Channel) => { const now = useCall.getState(); if (now.phase !== "idle" && now.room === c.room) return useCall.setState({ view: "dock" }); void joinCall(c.room, `${c.name} · ${s.name}`, "voice"); };
function Voice({ s, c }: { s: Server; c: Channel }) {
  const t = useT(), { on, open } = useHere(c.link), hold = useHold((e) => openMenu(e, channelMenu(s, c))), inside = useCall((x) => x.phase !== "idle" && x.room === c.room), mic = useCall((x) => x.mic), peers = useCall((x) => x.peers), me = useStore((x) => x.me!.login), n = counts(s, c), full = !inside && c.people.length >= VOICE_MAX;
  return (
    <div className="sv-voice" data-in={inside || undefined}>
      <div className="ch-row" data-on={on || undefined} {...hold}>
        <button type="button" className="ch-go" disabled={!c.join || full} aria-label={`${t(inside ? "expand" : "join")}: ${c.name}`} onClick={() => joinVoice(s, c)}>{c.closed || !c.join ? <Lock size={16} /> : <Volume2 size={17} />}<span>{c.name}</span>{(inside || full) && <small>{c.people.length}/{VOICE_MAX}</small>}</button>
        {n > 0 && <Badge n={n} at={s.level !== "all"} />}<a href={c.link} className="ib small" aria-label={`${t("sv_open_chat")}: ${c.name}`} data-new={c.unread > 0 || undefined} onClick={open}><MessageSquare size={15} /></a>
      </div>
      <AnimatePresence initial={false}>{c.people.map((p) => { const off = inside && (p.login === me ? !mic : peers.find((x) => x.login === p.login)?.mic === false); return (
        <motion.button key={p.login} type="button" className="ch-man" onClick={() => openDialog({ kind: "profile", login: p.login })} initial={{ height: 0, opacity: 0 }} animate={{ height: 32, opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.16 }}><Avatar login={p.login} name={p.name} size={22} /><span className={cx(p.login === me && "me-in")}>{p.name}</span>{inside && (off ? <MicOff size={13} aria-label={t("mic_off")} /> : <Wave login={p.login} />)}</motion.button>); })}</AnimatePresence>
    </div>
  );
}
