import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AppWindow, Pencil, ArrowDown, ArrowLeft, EllipsisVertical, Info as InfoIcon, Lock, Phone, PhoneOff, Pin, Search, SearchX, Star, Volume2, X } from "lucide-react";
import { act, send, loadNewer, loadOlder, setAtBottom, SYS, toLatest, useStore } from "../lib/store";
import { api } from "../lib/api";
import { back, go } from "../lib/router";
import { plural, useT, type Key } from "../lib/i18n";
import { dayKey, dayName, when } from "../lib/format";
import { isSecret } from "../lib/e2e";
import { wallpaperFor } from "../lib/theme";
import { endCall, joinCall } from "../call/engine";
import { useCall, useSide } from "../call/state";
import { useCallMode } from "./CallPanel";
import type { Msg, Room } from "../lib/types";
import { findChannel, membersOpen, setMembers } from "../lib/servers";
import { Avatar, Empty, IconBtn, openMenu, usePhone } from "../ui/ui";
import { SkComp, SkHead, SkMsgs, SkOlder } from "../ui/Skeleton";
import { chatMenu, Dots } from "./Sidebar";
import { adultOk, AgeWall, Warning } from "./Age";
import { Adult, channelMenu, ChIcon, joinVoice } from "./ServerList";
import { openDialog } from "./Dialogs";
import { Bubble, SysLine } from "./Message";
import { Composer, type Mode } from "./Composer";
import { Info } from "./Info";
import { Slot } from "../plugins/Slot";
import { ActLine } from "./Activity";
import { doing, useAct } from "../lib/activity";
import { openMiniApp } from "./MiniApp";

export function ChatView({ link, wantCall }: { link: string; wantCall: boolean }) {
  const room = useStore((s) => Object.values(s.rooms).find((r) => r.link === link)), err = useStore((s) => (s.roomError?.key === link ? s.roomError : null));
  const phone = usePhone(), [panel, setP] = useState<"" | "info" | "search">(""), [, look] = useState(0), channel = !!room?.server, shutTo = useRef(""), [mode, setMode] = useState<Mode>(null), asked = useRef(false);
  // A ".../call" link offers the call; the microphone only opens after the person presses Answer.
  useEffect(() => {
    if (!wantCall || asked.current || !room) return;
    asked.current = true; const c = useStore.getState().chats.find((x) => x.room === room.room), group = room.kind !== "dm"; go(link, { replace: true });
    if (c?.call && room.can.call && useCall.getState().phase === "idle") useCall.setState({ ring: { room: room.room, name: room.name, login: room.login || "", title: room.name, group, link } });
  }, [wantCall, room, link]);
  // In a server the members stand beside the channel by themselves where there is room for them (a call beside the chat takes it), unless they were closed once.
  const at = useSide((s) => s.at), beside = useCallMode() === "dock" && at !== "top", roomy = !phone && innerWidth > (beside ? 1700 : 1180); useEffect(() => { shutTo.current = channel && roomy && membersOpen() ? "info" : ""; setP(shutTo.current as "info" | ""); }, [link, channel, roomy]);
  const setPanel = (p: "" | "info" | "search") => { if (channel && roomy) { if (p === "info") setMembers(true); else if (!p && panel === "info") setMembers(false); } setP(p); };
  if (err) return <Closed err={err} />;
  if (!room) return <section className="chat panel"><header className="chat-head"><Back /><SkHead /></header><SkMsgs /><SkComp /></section>;
  if (room.nsfw && !adultOk(room.room)) return <section className="chat panel"><header className="chat-head"><Back /></header><Warning room={room.room} name={room.name} ok={() => look((n) => n + 1)} /></section>;
  return (
    <div className="chat-wrap">
      <section className="chat panel" aria-label={room.name}>
        <Head room={room} panel={panel} setPanel={setPanel} />
        <PinnedBar room={room} />
        <AnimatePresence>{panel === "search" && <SearchBar room={room} onClose={() => setPanel("")} />}</AnimatePresence>
        <Slot at="chat.top" />
        <List room={room} setMode={setMode} />
        <Slot at="chat.bottom" />
        <Composer key={room.room} room={room} mode={mode} setMode={setMode} />
      </section>
      <AnimatePresence>{panel === "info" && <Info key="info" room={room} onClose={() => setPanel("")} />}</AnimatePresence>
    </div>
  );
}
const Back = () => { const t = useT(), phone = usePhone(); return phone ? <IconBtn label={t("back")} tip={false} onClick={() => back()}><ArrowLeft size={21} /></IconBtn> : null; };

function Closed({ err }: { err: { code: string; data: any } }) {
  const t = useT(), d = err.data || {}, [busy, setBusy] = useState(false);
  const join = async () => { setBusy(true); if (await act(api(`/api/groups/${d.id}/join`, {}))) { const { reload } = await import("../lib/store"); reload(); } setBusy(false); };
  return (
    <section className="chat panel">
      <header className="chat-head"><Back /></header>
      {err.code === "age" ? <AgeWall name={d.name || ""} young={!!d.young} /> : err.code === "join" ? <Empty icon={<Avatar group={d.id} channel={d.channel} name={d.name} size={72} />} title={d.name} sub={d.about || t("join_title", { name: d.name })}><button type="button" className="btn primary" disabled={busy} onClick={join}>{t(d.channel ? "join_channel" : "join_group")}</button></Empty>
        : <Empty icon={<SearchX size={28} />} title={t("not_found_title")} sub={t("not_found_sub")}><button type="button" className="btn" onClick={() => go("/app", { replace: true })}>{t("chats")}</button></Empty>}
    </section>
  );
}

function Head({ room, panel, setPanel }: { room: Room; panel: string; setPanel: (p: "" | "info" | "search") => void }) {
  const acts = useAct(doing(room.kind === "dm" ? room.login : "")), t = useT(), cut = useStore((s) => !s.live && (s.everLive || s.stale)), me = useStore((s) => s.me!.login), chat = useStore((s) => s.chats.find((c) => c.room === room.room)), typing = useStore((s) => s.typing[room.room]), inCall = useCall((s) => s.phase !== "idle" && s.room === room.room), who = typing ? Object.values(typing) : [], secret = isSecret(room.room), at = findChannel(useStore((s) => s.servers), room.room),  more = room.server && (() => openDialog({ kind: "chmore", room }));
  // Without a connection nobody knows who is online.
  const sub: ReactNode = cut && room.kind === "dm" ? (room.bot ? t("bot") : t("reconnecting")) : who.length && !cut ? <em className="typing">{room.kind === "dm" ? t(who[0].kind === "voice" ? "recording" : who[0].kind === "file" ? "sending_file" : "typing") : t("typing_n", { names: who.slice(0, 3).map((w) => w.name).join(", ") })}<Dots /></em>
    : room.kind === "dm" ? (room.bot ? t("bot") : acts[0] ? <ActLine a={acts[0]} /> : t((room.status || "offline") as Key)) : <>{room.server && room.server.name + " · "}{plural(room.members?.length || 0, "members_one", "members_few", "members_many")}{room.kind === "group" && !cut && <> · {t("online_n", { n: room.members?.filter((m) => !m.bot && (m.login === me ? true : m.status !== "offline" && m.status !== "invisible")).length || 1 })}</>}</>;
  const live = chat?.call || 0;
  return (
    <header className="chat-head">
      <Back />
      <button type="button" className="chat-who" onClick={() => setPanel(panel === "info" ? "" : "info")} aria-expanded={panel === "info"}>
        <Avatar {...face(room)} size={42} status={room.kind === "dm" && !room.bot && !cut ? room.status : undefined} />
        <span><b>{secret && <Lock size={13} aria-label={t("secret")} />}{room.server && <ChIcon c={room} size={16} />}{room.name}{room.nsfw && <Adult />}</b><small>{sub}</small></span>
      </button>
      {inCall && <IconBtn label={t("hang_up")} className="hang" onClick={() => endCall()}><PhoneOff size={19} /></IconBtn>}
      {room.miniApp && <button type="button" className="btn primary small" onClick={() => void openMiniApp({ url: room.miniApp!, name: room.name, login: room.login! }, room.mine)}><AppWindow size={16} /> {t("mapp_open")}</button>}
      {at && room.can.call && !inCall && <button type="button" className="btn primary small join-call" onClick={() => joinVoice(at.s, at.c)}><Volume2 size={16} /> {t("join")}{at.c.people.length ? ` · ${at.c.people.length}` : ""}</button>}
      {!room.server && room.can.call && !inCall && (live ? <button type="button" className="btn primary small join-call" onClick={() => joinCall(room.room, room.name, room.kind === "dm" ? "dm" : "group")}><Phone size={16} /> {t("join")} · {live}</button>
        : <IconBtn label={t("start_call")} onClick={() => joinCall(room.room, room.name, room.kind === "dm" ? "dm" : "group")}><Phone size={19} /></IconBtn>)}
      <Slot at="chat.head" />
      <IconBtn label={t("search_chat")} aria-pressed={panel === "search"} onClick={() => setPanel(panel === "search" ? "" : "search")}><Search size={19} /></IconBtn>
      <IconBtn label={t("more")} onClick={(e) => openMenu(e.currentTarget, [{ icon: <InfoIcon size={17} />, label: t(room.kind === "dm" ? "profile" : "members"), run: () => setPanel("info") }, ...(room.mine ? [{ icon: <Pencil size={17} />, label: t("bt_edit"), run: () => go("/app/settings/bots-" + room.login) }] : []), ...(chat ? chatMenu(chat) : []), ...(at ? [...channelMenu(at.s, at.c).slice(at.c.voice ? 1 : 0), { icon: <Star size={17} />, label: t("favourites"), run: more! }] : [])])}><EllipsisVertical size={19} /></IconBtn>
    </header>
  );
}

// Whose picture stands for this chat: a channel shows its server's.
const face = (r: Room) => (r.server ? { server: r.server.id, name: r.server.name } : { login: r.login, group: r.id, channel: r.kind === "channel", name: r.name });
function PinnedBar({ room }: { room: Room }) {
  const t = useT(), p = room.pinned;
  return (
    <AnimatePresence initial={false}>{p && (
      <motion.div className="pin-bar" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.18 }}>
        <button type="button" className="pin-go" onClick={() => go(`${room.link}?m=${p.id}`, { replace: true })}><Pin size={15} /><span><small>{t("pinned_msg")}</small><span>{p.type === "text" ? p.text : p.mediaName || t("file")}</span></span></button>
        {room.can.pin && <button type="button" className="ib small" aria-label={t("unpin_msg")} onClick={() => act(api("/api/pin", { room: room.room, id: null }))}><X size={16} /></button>}
      </motion.div>)}
    </AnimatePresence>
  );
}

type Hit = { id: number; name: string; fromLogin: string | null; hook?: number | null; ts: number; type: string; text: string };
function SearchBar({ room, onClose }: { room: Room; onClose: () => void }) {
  const t = useT(), [q, setQ] = useState(""), [res, setRes] = useState<Hit[] | null>(null);
  useEffect(() => {
    if (q.trim().length < 2) { setRes(null); return; }
    let live = true; const i = setTimeout(async () => { try { const r = await api<{ results: Hit[] }>(`/api/search?room=${encodeURIComponent(room.room)}&q=${encodeURIComponent(q.trim())}`); if (live) setRes(r.results.filter((x) => x.type !== "e2e" && !SYS.has(x.type))); } catch { if (live) setRes([]); } }, 220);
    return () => { live = false; clearTimeout(i); };
  }, [q, room.room]);
  return (
    <motion.div className="find" role="search" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.18 }} onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
      <div className="find-in"><Search size={17} /><input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("search_chat")} aria-label={t("search_chat")} /><IconBtn label={t("close")} tip={false} className="small" onClick={onClose}><X size={16} /></IconBtn></div>
      {res ? <div className="find-list">{res.length ? res.map((h) => <button key={h.id} type="button" onClick={() => go(`${room.link}?m=${h.id}`, { replace: true })}><Avatar login={h.fromLogin || undefined} hook={h.hook} name={h.name} size={30} /><span><b>{h.name}</b><span>{h.text}</span></span><time>{when(Number(h.ts))}</time></button>) : <p className="dim">{t("results_none")}</p>}</div> : <p className="dim find-hint">{t("search_min")}</p>}
    </motion.div>
  );
}

// ---------- the message list ----------
// The scroller is a reversed column with one child: its zero point is the newest message, so
// older pages and late-loading pictures above never move what you're reading.
function List({ room, setMode }: { room: Room; setMode: (m: Mode) => void }) {
  const t = useT(), me = useStore((s) => s.me!), box = useRef<HTMLDivElement>(null), inner = useRef<HTMLDivElement>(null), [away, setAway] = useState(false), [fresh, setFresh] = useState(0);
  const msgs = room.msgs, last = msgs.at(-1), prev = useRef({ last: "", newer: false, room: "" }), wp = useMemo(() => wallpaperFor(room.room), [room.room]), readLine = room.readTo;
  const keyOf = (m?: Msg) => (m ? m.localId || String(m.id) : "");
  const near = () => Math.abs(box.current?.scrollTop || 0) < 90;

  useLayoutEffect(() => {
    const b = box.current!, p = prev.current, k = keyOf(last);
    if (p.last && p.last !== k && inner.current) {
      const old = inner.current.querySelector<HTMLElement>(`[data-k="${CSS.escape(p.last)}"]`), now = inner.current.querySelector<HTMLElement>(`[data-k="${CSS.escape(k)}"]`);
      const own = (last?.fromLogin === me.login || !last?.id) && !p.newer, stick = !p.newer && Math.abs(b.scrollTop) < 90;
      if (own || stick) b.scrollTop = 0;
      else if (old && now) { const d = now.getBoundingClientRect().bottom - old.getBoundingClientRect().bottom; if (d > 0) b.scrollTop -= d; if (!p.newer && last && last.fromLogin !== me.login) setFresh((n) => n + 1); }
    }
    prev.current = { last: k, newer: room.newer, room: room.room };
  }, [msgs, room.newer]);
  useLayoutEffect(() => {
    if (!room.focus) { const u = room.readTo ? inner.current?.querySelector(".unread-line") : null; if (u) u.scrollIntoView({ block: "center" }); else box.current!.scrollTop = 0; }
    setAtBottom(near()); return () => setAtBottom(true);
  }, []);
  useEffect(() => {
    if (!room.focus) return; const el = inner.current?.querySelector<HTMLElement>(`[data-id="${room.focus}"]`); if (!el) return;
    el.scrollIntoView({ block: "center" }); el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash");
  }, [room.focusTick]);
  const scroll = useCallback(() => {
    const b = box.current; if (!b) return; const down = Math.abs(b.scrollTop), up = b.scrollHeight - b.clientHeight - down;
    if (up < 900) void loadOlder(room.room); if (down < 500) void loadNewer(room.room);
    const n = near(); setAtBottom(n); if (n) setFresh(0); setAway(down > 320);
  }, [room.room]);
  useEffect(() => { scroll(); }, [msgs.length, scroll]);
  const toEnd = async () => { if (room.newer) await toLatest(room.room); requestAnimationFrame(() => box.current?.scrollTo({ top: 0, behavior: Math.abs(box.current.scrollTop) > 4000 ? "auto" : "smooth" })); };

  const rows = useMemo(() => {
    const out: ReactNode[] = []; let day = 0, line = false; const group = room.kind !== "dm", colors = new Map(room.members?.filter((m) => m.color).map((m) => [m.login, m.color]));
    msgs.forEach((m, i) => {
      const d = dayKey(m.ts); if (d !== day) { day = d; out.push(<div className="day" key={"d" + d + "-" + i}><span>{dayName(m.ts)}</span></div>); }
      if (readLine && !line && m.id > readLine) { line = true; out.push(<div className="unread-line" key="new"><span>{t("new_messages")}</span></div>); }
      if (SYS.has(m.type)) { out.push(<SysLine key={keyOf(m)} m={m} k={keyOf(m)} />); return; }
      const a = msgs[i - 1], z = msgs[i + 1], same = (x?: Msg) => !!x && x.fromLogin === m.fromLogin && x.hook == m.hook && x.name === m.name && !SYS.has(x.type) && dayKey(x.ts) === d && Math.abs(x.ts - m.ts) < 3e5;
      out.push(<Row key={keyOf(m)} k={keyOf(m)} m={m} room={room.room} first={!same(a)} last={!same(z)} group={group} color={m.fromLogin ? colors.get(m.fromLogin) : undefined} setMode={setMode} />);
    });
    return out;
  }, [msgs, readLine, room.kind, room.room, room.members, t, setMode]);
  return (
    <div className="msgs-box" style={wp ? ({ "--wallpaper": `url("${wp}")` } as React.CSSProperties) : undefined}>
      <div className="msgs" ref={box} onScroll={scroll} role="log" aria-label={room.name} tabIndex={0}>
        <div className="msgs-in" ref={inner}>
          {room.more ? <div className="more-sk"><SkOlder /></div> : <div className="chat-start"><Avatar {...face(room)} size={72} /><b>{room.server && <ChIcon c={room} size={18} />} {room.name}</b><p>{room.about || t(room.server ? "sv_start" : "chat_start", { name: room.name })}</p>{room.bot && !msgs.length && room.can.post && <button type="button" className="btn primary" onClick={() => send(room.room, { text: "/start" })}>{t("bt_start")}</button>}</div>}
          {rows}
        </div>
      </div>
      <AnimatePresence>{(away || room.newer) && <motion.button type="button" className="to-end" aria-label={t("jump_down")} onClick={toEnd} initial={{ opacity: 0, y: 12, scale: 0.8 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 12, scale: 0.8 }} transition={{ type: "spring", stiffness: 480, damping: 32 }}><ArrowDown size={20} />{fresh > 0 && <b className="badge">{fresh}</b>}</motion.button>}</AnimatePresence>
    </div>
  );
}
const Row = memo(function Row(p: { k: string; m: Msg; room: string; first: boolean; last: boolean; group: boolean; color?: string; setMode: (m: Mode) => void }) {
  const mine = useStore((s) => s.me!.login === p.m.fromLogin), fav = useStore((s) => s.rooms[p.room]?.favs.includes(p.m.id) || false);
  // Ticks: the furthest anyone else has read / received.
  const seen = useStore((s) => { if (!mine || !p.m.id) return 0; const mk = s.rooms[p.room]?.marks || {}; let v = 1; for (const [l, x] of Object.entries(mk)) if (l !== p.m.fromLogin) { if (x.seen >= p.m.id) return 3; if (x.delivered >= p.m.id) v = 2; } return v; });
  return <Bubble {...p} mine={mine} fav={fav} seen={seen} />;
});
