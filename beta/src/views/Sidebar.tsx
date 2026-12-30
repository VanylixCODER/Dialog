import { isPhone } from "../lib/theme";
import { useEffect, useMemo, useRef, useState, useLayoutEffect } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Bot, Bell, BellOff, ChevronDown, Download, EyeOff, Gauge, Hash, LogOut, Megaphone, MessageCircle, Network, Phone, Pin, PinOff, Plus, Podcast, Search, Settings as Cog, UserRound, UserRoundPlus, Users, UsersRound, Volume2, X, Puzzle } from "lucide-react";
import { accounts, act, fail, loadAccounts, MAX_ACCOUNTS, preview, setStatus, signedOut, signOut, switchAccount, useStore, type Acc } from "../lib/store";
import { api, ApiError } from "../lib/api";
import { go, useRoute, useUnder } from "../lib/router";
import { t, useT, type Key } from "../lib/i18n";
import { when } from "../lib/format";
import { serverCount } from "../lib/servers";
import { useFiles } from "../files/library";
import { useCall } from "../call/state";
import type { Chat, Person } from "../lib/types";
import { isSecret } from "../lib/e2e";
import { Slot } from "../plugins/Slot";
import { menuOf } from "../plugins/hooks";
import { Avatar, confirm, cx, Empty, IconBtn, openMenu, useHold, usePhone, type Item } from "../ui/ui";
import { Glide, TAB } from "../ui/Glide";
import { SkRows } from "../ui/Skeleton";
import { CallBar, useCallMode } from "./CallPanel";
import { Pull } from "../ui/Pull";
import { openDialog } from "./Dialogs";
import { ActSign } from "./Activity";
import { Adult, ChIcon, joinVoice, ServerList } from "./ServerList";

export function useSorted() {
  const chats = useStore((s) => s.chats);
  return useMemo(() => sorted(chats), [chats]);
}
export const sorted = (l: Chat[]) => [...l].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.ts - a.ts);
// Chats or servers. The list follows what is open: a channel shows the servers, a chat shows the chats.
type Part = "chats" | "servers";
function usePart(): [Part, (p: Part) => void] {
  const r = useUnder(), key = r.view === "chat" ? r.key : r.view === "server" ? `/app/s/${r.id}/` : "", [part, set] = useState<Part>(() => (key ? (key.startsWith("/app/s/") ? "servers" : "chats") : localStorage.getItem("dialog_part") === "servers" ? "servers" : "chats")), was = useRef(key);
  const put = (p: Part) => { localStorage.setItem("dialog_part", p); set(p); };
  useEffect(() => { if (key && key !== was.current) put(key.startsWith("/app/s/") ? "servers" : "chats"); was.current = key; }, [key]);
  return [part, put];
}
function Parts({ part, set }: { part: Part; set: (p: Part) => void }) {
  const t = useT(), chats = useStore((s) => s.chats.reduce((n, c) => n + (c.unread && !c.muted ? 1 : 0), 0)), servers = useStore((s) => serverCount(s.servers));
  return <div className="tabs parts" role="tablist">{([["chats", MessageCircle, chats], ["servers", Network, servers]] as const).map(([k, Icon, n]) => <button key={k} type="button" role="tab" aria-selected={part === k} onClick={() => set(k)}>{part === k && <motion.i layoutId="part-tab" className="tab-ind" transition={TAB} />}<span><Icon size={16} />{t(k)}{n > 0 && part !== k && <i className="badge">{n > 99 ? "99+" : n}</i>}</span></button>)}</div>;
}
export function Sidebar() {
  const t = useT(), mode = useCallMode(), phone = usePhone(), me = useStore((s) => s.me)!, live = useStore((s) => s.live), was = useStore((s) => s.everLive || s.stale), all = useSorted(), [tab, setTab] = useState<"all" | "unread" | "groups">("all"), [part, setPart] = usePart();
  const [q, setQ] = useState(""), [hit, setHit] = useState(0), box = useRef<HTMLInputElement>(null), nav = useRef<HTMLElement>(null), count = useRef(0), x = q.trim().toLowerCase().replace(/^@/, "");
  // "/" goes to the search from anywhere that isn't a text field.
  useEffect(() => { const f = (e: KeyboardEvent) => { if (e.defaultPrevented || e.key !== "/" || e.ctrlKey || e.metaKey || document.querySelector(".scrim, .adm, .ed") || (e.target as HTMLElement).matches?.("input, textarea, [contenteditable]")) return; e.preventDefault(); box.current?.focus(); }; addEventListener("keydown", f); return () => removeEventListener("keydown", f); }, []);
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { if (q) { e.stopPropagation(); setQ(""); } else box.current?.blur(); }
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if (count.current) setHit((h) => (h + (e.key === "ArrowDown" ? 1 : -1) + count.current) % count.current); }
    else if (e.key === "Enter") document.querySelector<HTMLElement>("#side-hits [data-hit]")?.click();
  };
  const list = all.filter((c) => (tab === "unread" ? c.unread > 0 : tab === "groups" ? c.kind !== "dm" : true));
  const add = (e: React.MouseEvent<HTMLElement>) => openMenu(e.currentTarget, [
    { icon: <UserRoundPlus size={17} />, label: t("new_chat"), run: () => go("/app/people") }, { icon: <UsersRound size={17} />, label: t("new_group"), run: () => openDialog({ kind: "create", channel: false }) }, { icon: <Megaphone size={17} />, label: t("new_channel"), run: () => openDialog({ kind: "create", channel: true }) }, { icon: <Network size={17} />, label: t("sv_new"), run: () => openDialog({ kind: "server" }) }, { icon: <Bot size={17} />, label: t("new_bot"), run: () => openDialog({ kind: "bot" }) }]);
  return (
    <aside className="side panel">
      <header className="side-head">
        <button type="button" className="me" aria-haspopup="menu" onClick={(e) => void meMenu(e.currentTarget)} aria-label={`${me.name}, ${t(me.status as Key)}`}><Avatar login={me.login} name={me.name} size={38} status={live ? me.status : "offline"} /><span><b>{me.name}</b><small>{was && !live ? t("reconnecting") : t(me.status as Key)}</small></span><ChevronDown size={16} className="me-more" /></button>
        <IconBtn label={t("new_chat")} onClick={add}><Plus size={20} /></IconBtn>
      </header>
      <Parts part={part} set={setPart} />
      <Slot at="side.top" />
      <label className="find-in side-find"><Search size={17} /><input ref={box} value={q} onChange={(e) => { setQ(e.target.value); setHit(0); }} onKeyDown={keys} placeholder={t("side_find")} aria-label={t("side_find")} role="combobox" aria-expanded={!!x} aria-controls="side-hits" autoCapitalize="none" autoComplete="off" spellCheck={false} />{q ? <IconBtn label={t("close")} tip={false} className="small" onClick={() => { setQ(""); box.current?.focus(); }}><X size={16} /></IconBtn> : !phone && <kbd>/</kbd>}</label>
      {x ? <Hits q={x} at={hit} setCount={(n) => { count.current = n; }} done={() => { if (phone) return; setQ(""); }} /> : <>{part === "chats" && <div className="tabs" role="tablist">
        {(["all", "unread", "groups"] as const).map((k) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{tab === k && <motion.i layoutId="list-tab" className="tab-ind" transition={TAB} />}<span>{t(k)}</span></button>)}
      </div>}
      <div className="pull-box">{phone && <Pull list={nav} />}<nav className="list" ref={nav} aria-label={t(part)}>{part === "chats" && <Glide of=".chat-row[data-on]" />}
        {part === "servers" ? <ServerList /> : list.length ? list.map((c) => <Row key={c.room} c={c} />) : <Empty title={t(tab === "all" ? "no_chats" : "nothing_found")} sub={tab === "all" ? t("no_chats_sub") : undefined} />}
      </nav></div></>}
      <Slot at="side.bottom" />
      <AnimatePresence>{!phone && (mode === "mini" || mode === "window") && <CallBar />}</AnimatePresence>
      <Dock />
    </aside>
  );
}
// Typing in the search box: chats you have, then people you know, then everyone else on the server.
function Hits({ q, at, setCount, done }: { q: string; at: number; setCount: (n: number) => void; done: () => void }) {
  const t = useT(), chats = useSorted(), people = useStore((s) => s.people), [found, setFound] = useState<{ q: string; l: Person[] } | null>(null), box = useRef<HTMLElement>(null), has = (...s: (string | undefined)[]) => s.some((y) => y?.toLowerCase().includes(q));
  useEffect(() => { if (q.length < 2) return; let on = true; const i = setTimeout(() => api<{ users: Person[] }>("/api/users/search?q=" + encodeURIComponent(q)).then((r) => on && setFound({ q, l: r.users }), () => on && setFound({ q, l: [] })), 160); return () => { on = false; clearTimeout(i); }; }, [q]);
  const servers = useStore((s) => s.servers), phone = usePhone(), chans = servers.flatMap((s) => s.channels.filter((c) => has(c.name) || has(s.name)).map((c) => ({ s, c }))).slice(0, 12), mine = chats.filter((c) => has(c.name, c.login)), dm = new Set(chats.map((c) => c.login)), known = people.friends.filter((f) => !dm.has(f.login) && has(f.name, f.login)), skip = new Set([...dm, ...people.friends.map((f) => f.login), useStore.getState().me?.login]), more = (found?.l || []).filter((p) => !skip.has(p.login) && (found!.q === q || has(p.name, p.login))), wait = q.length > 1 && found?.q !== q;
  const m = mine.length + chans.length, n = m + known.length + more.length; setCount(n); useEffect(() => { box.current?.querySelector("[data-hit]")?.scrollIntoView({ block: "nearest" }); }, [at]);
  const Man = ({ p, i }: { p: Person; i: number }) => <div className="chat-row hit" data-hit={i === at || undefined} role="option" aria-selected={i === at} onClick={() => { go("/app/dm/" + p.login); done(); }}><Avatar login={p.login} name={p.name} size={42} status={p.bot ? undefined : p.status} /><span className="row-main"><span className="row-top"><b>{p.name}</b></span><span className="row-sub"><span>&lrm;@{p.login}{p.bot ? " · " + t("bot") : ""}</span></span></span>{!skip.has(p.login) && !p.bot && (people.sent.some((s) => s.login === p.login) ? <small className="dim">{t("request_sent")}</small> : <IconBtn label={t("add_friend")} onClick={(e) => { e.stopPropagation(); void act(api("/api/friend", { target: p.login, action: "request" }), t("request_sent")); }}><UserRoundPlus size={18} /></IconBtn>)}</div>;
  return (
    <nav className="list hits" id="side-hits" role="listbox" aria-label={t("search")} ref={box}><Glide of=".hit[data-hit], [data-hit] .chat-row" />
      {mine.length > 0 && <h4>{t("chats")}</h4>}{mine.map((c, i) => <div key={c.room} data-hit={i === at || undefined} className="hit-wrap" onClick={done}><Row c={c} /></div>)}
      {chans.length > 0 && <h4>{t("servers")}</h4>}{chans.map(({ s, c }, i) => { const Icon = c.stage ? Podcast : c.voice ? Volume2 : Hash, at2 = mine.length + i; return <div key={c.room} className="chat-row hit" data-hit={at2 === at || undefined} role="option" aria-selected={at2 === at} onClick={() => { if (c.voice && c.join) joinVoice(s, c); else go(c.link); if (phone && c.voice) return; done(); }}><Avatar server={s.id} name={s.name} size={42} /><span className="row-main"><span className="row-top"><b className="hit-ch"><ChIcon c={c} size={15}><Icon size={15} /></ChIcon>{c.name}</b></span><span className="row-sub"><span>{s.name}</span></span></span></div>; })}
      {known.length > 0 && <h4>{t("friends")}</h4>}{known.map((p, i) => <Man key={p.login} p={p} i={m + i} />)}
      {(more.length > 0 || wait) && <h4>{t("people")}</h4>}{more.map((p, i) => <Man key={p.login} p={p} i={m + known.length + i} />)}{wait && !more.length && <SkRows n={3} size={42} />}
      {!n && !wait && <Empty icon={<Search size={26} />} title={t("nothing_found")} sub={t(q.length < 2 ? "search_min" : "side_none")} />}
    </nav>
  );
}
// Status, profile and accounts, all behind your own name.
async function meMenu(el: HTMLElement) {
  const phone = isPhone();   // there the accounts are at the top of Settings
  const show = (list: Acc[]) => {
    const { me: m, todo } = useStore.getState(), me = m!, full = list.length >= MAX_ACCOUNTS;
    openMenu(el, [
      { icon: <UserRound size={17} />, label: t("tab_profile"), run: () => go("/app/settings/profile") }, "-", { head: t("status") },
      ...(["online", "dnd", "invisible"] as const).map((s): Item => ({ icon: <i className="st in" data-st={s === "invisible" ? "offline" : s} />, label: t(s), radio: true, checked: me.status === s, run: () => setStatus(s) })), ...(phone ? [] : ["-", { head: `${t("accounts")} ${list.length}/${MAX_ACCOUNTS}` },
      ...list.map((a): Item => ({ icon: <Avatar login={a.login} name={a.name} size={28} />, label: a.name, note: "\u200e@" + a.login, radio: true, checked: a.login === me.login, run: async () => { if (a.login !== me.login && !(await switchAccount(a.login))) fail(new ApiError("unauth", 401, null)); } })),
      { icon: <Plus size={17} />, label: t(full ? "accounts_full" : "add_account"), off: full, run: () => signedOut() }] as Item[]), "-",
      ...(me.admin ? [{ icon: <Gauge size={17} />, label: t("admin"), note: todo ? t("admin_wait", { n: todo }) : undefined, run: () => go("/app/admin") }] : []),
      { icon: <Puzzle size={17} />, label: t("plugins"), run: () => go("/app/plugins") }, { icon: <Cog size={17} />, label: t("settings"), run: () => go("/app/settings") },
      { icon: <LogOut size={17} />, label: t("sign_out"), danger: true, run: async () => { if (await confirm(t("sign_out_q"), t("sign_out"))) void signOut(); } }]);
  };
  show(phone ? [] : await Promise.race([loadAccounts(), new Promise<Acc[]>((ok) => setTimeout(() => ok(accounts()), 400))]));
}

export function chatMenu(c: Chat): Item[] {
  const set = (p: object) => act(api("/api/v2/chat", { room: c.room, ...p }));
  const extra = isSecret(c.room) ? [] : menuOf("chat");
  return [
    { icon: c.pinned ? <PinOff size={17} /> : <Pin size={17} />, label: t(c.pinned ? "unpin" : "pin"), run: () => set({ pinned: !c.pinned }) },
    c.muted ? { icon: <Volume2 size={17} />, label: t("unmute"), run: () => set({ muted: null }) } : { icon: <BellOff size={17} />, label: t("mute"), sub: [{ label: t("mute_1h"), run: () => set({ muted: Date.now() + 36e5 }) }, { label: t("mute_8h"), run: () => set({ muted: Date.now() + 288e5 }) }, { label: t("mute_ever"), run: () => set({ muted: 0 }) }] },
    ...extra.map((x): Item => ({ icon: <Puzzle size={17} />, label: x.text, run: () => x.run({ id: c.room, name: c.name, kind: c.kind }) })),
    ...(c.kind === "dm" ? [{ icon: <EyeOff size={17} />, label: t("hide_chat"), run: () => set({ hidden: true }) }] : c.owner ? [] : ["-", { icon: <EyeOff size={17} />, label: t("leave"), danger: true, run: async () => { if (await confirm(t("leave_q", { name: c.name }), t("leave"))) void act(api(`/api/groups/${c.id}/leave`, {})); } }] as Item[]),
  ];
}
function Row({ c }: { c: Chat }) {
  const t = useT(), r = useUnder(), on = r.view === "chat" && r.key === c.link, typing = useStore((s) => s.typing[c.room]), who = typing && Object.values(typing)[0], here = useCall((s) => s.phase === "active" && s.room === c.room);
  const hold = useHold((e) => openMenu(e, chatMenu(c)));
  return (
    <a href={c.link} className="chat-row" data-on={on || undefined} aria-current={on ? "page" : undefined} {...hold} onClick={(e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); go(c.link, { replace: r.view === "chat" }); }}>
      <Avatar login={c.login} group={c.id} channel={c.kind === "channel"} name={c.name} size={46} status={c.kind === "dm" && !c.bot ? c.status : undefined} />
      <span className="row-main">
        <span className="row-top"><b>{c.name}</b>{c.nsfw && <Adult />}{c.kind === "dm" && <ActSign login={c.login} />}{c.muted && <BellOff size={13} aria-label={t("mute")} />}<time>{when(c.ts)}</time></span>
        <span className="row-sub">
          {c.call > 0 ? <em className="live"><Phone size={13} /> {t("on_call")}{here ? "" : ` · ${c.call}`}</em> : who ? <em className="typing">{c.kind === "dm" ? "" : who.name + " "}{t(who.kind === "voice" ? "recording" : who.kind === "file" ? "sending_file" : "typing")}<Dots /></em> : <span>{preview(c.last)}</span>}
          {c.unread > 0 ? <motion.i key={c.unread > 0 ? 1 : 0} initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: "spring", stiffness: 600, damping: 24 }} className={cx("badge", c.muted && !c.mention && "quiet")}>{c.mention ? "@" : ""}{c.unread > 99 ? "99+" : c.unread}</motion.i> : c.pinned && <Pin size={13} className="pinned" aria-label={t("pin")} />}
        </span>
      </span>
    </a>
  );
}
export const Dots = () => <span className="dots" aria-hidden="true"><i /><i /><i /></span>;

export function Dock() {
  const t = useT(), r = useRoute(), loading = useFiles((s) => Object.values(s.items).reduce((n, x) => n + ((x.dir === "in" || x.dir === "torrent") && x.state === "on" ? 1 : 0), 0)), todo = useStore((s) => s.todo), alerts = useStore((s) => s.alerts), hasAlerts = useStore((s) => s.push.alerts !== false), unread = useStore((s) => s.chats.reduce((n, c) => n + (c.unread && !c.muted ? 1 : 0), 0) + serverCount(s.servers)), reqs = useStore((s) => s.people.incoming.length + s.people.invites.length + s.people.asks.length);
  const at = r.view === "people" ? "people" : r.view === "alerts" ? "alerts" : r.view === "downloads" ? "dock_down" : r.view === "settings" || r.view === "admin" || r.view === "plugins" ? "dock_settings" : "dock_chats";
  const items = [["/app", "dock_chats", MessageCircle, unread], ["/app/people", "people", Users, reqs], ...(hasAlerts ? [["/app/alerts", "alerts", Bell, alerts] as const] : []), ["/app/downloads", "dock_down", Download, loading], ["/app/settings", "dock_settings", Cog, todo]] as const;
  // Five equal places: the labels all shrink together until the longest fits, and leave when they'd be too small.
  const box = useRef<HTMLElement>(null), names = items.map((x) => t(x[1])).join();
  useLayoutEffect(() => {
    const el = box.current!, room = (a: HTMLElement) => { const c = getComputedStyle(a); return a.clientWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight) - 2; }, fit = () => { el.style.setProperty("--dl", "11.5px"); delete el.dataset.bare; const l = [...el.querySelectorAll("small")]; if (!l[0]?.offsetWidth) return; const k = Math.min(...l.map((x) => room(x.parentElement!) / x.scrollWidth)); if (k < 1) el.style.setProperty("--dl", 11.5 * k + "px"); if (11.5 * k < 8.4) el.dataset.bare = ""; };
    fit(); const o = new ResizeObserver(fit); o.observe(el); void document.fonts?.ready.then(fit); return () => o.disconnect();
  }, [names]);
  return (
    <nav className="dock" ref={box} aria-label={t("menu")}>
      {items.map(([to, k, Icon, n]) => (
        <a key={k} href={to} aria-label={t(k)} aria-current={at === k ? "page" : undefined} onClick={(e) => { e.preventDefault(); go(to); }}>
          {at === k && <motion.i layoutId="dock-ind" className="dock-ind" transition={TAB} />}
          <span className="dock-ic"><Icon size={20} /><AnimatePresence>{n > 0 && <motion.b className="badge" initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }}>{n > 99 ? "99+" : n}</motion.b>}</AnimatePresence></span><small>{t(k)}</small>
        </a>
      ))}
    </nav>
  );
}
