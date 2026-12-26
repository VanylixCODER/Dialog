import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Bell, BellOff, ChevronDown, EyeOff, LogOut, Megaphone, MessageCircle, Phone, Pin, PinOff, Plus, Search, Settings as Cog, UserRound, UserRoundPlus, Users, UsersRound, Volume2 } from "lucide-react";
import { accounts, act, emit, fail, loadAccounts, MAX_ACCOUNTS, preview, signedOut, signOut, switchAccount, useStore, type Acc } from "../lib/store";
import { api, ApiError } from "../lib/api";
import { go, useRoute } from "../lib/router";
import { t, useT, type Key } from "../lib/i18n";
import { when } from "../lib/format";
import { useCall } from "../call/state";
import type { Chat, Status } from "../lib/types";
import { Avatar, confirm, cx, Empty, IconBtn, openMenu, useHold, usePhone, type Item } from "../ui/ui";
import { CallBar, useCallMode } from "./CallPanel";
import { openPalette } from "./palette-open";
import { openDialog } from "./Dialogs";

export function useSorted() {
  const chats = useStore((s) => s.chats);
  return useMemo(() => [...chats].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.ts - a.ts), [chats]);
}
export function Sidebar() {
  const t = useT(), mode = useCallMode(), phone = usePhone(), me = useStore((s) => s.me)!, live = useStore((s) => s.live), was = useStore((s) => s.everLive), all = useSorted(), [tab, setTab] = useState<"all" | "unread" | "groups">("all");
  const list = all.filter((c) => (tab === "unread" ? c.unread > 0 : tab === "groups" ? c.kind !== "dm" : true));
  const add = (e: React.MouseEvent<HTMLElement>) => openMenu(e.currentTarget, [
    { icon: <UserRoundPlus size={17} />, label: t("new_chat"), run: () => go("/beta/people") }, { icon: <UsersRound size={17} />, label: t("new_group"), run: () => openDialog({ kind: "create", channel: false }) }, { icon: <Megaphone size={17} />, label: t("new_channel"), run: () => openDialog({ kind: "create", channel: true }) }]);
  return (
    <aside className="side panel">
      <header className="side-head">
        <button type="button" className="me" aria-haspopup="menu" onClick={(e) => void meMenu(e.currentTarget)} aria-label={`${me.name}, ${t(me.status as Key)}`}><Avatar login={me.login} name={me.name} size={38} status={live ? me.status : "offline"} /><span><b>{me.name}</b><small>{was && !live ? t("reconnecting") : t(me.status as Key)}</small></span><ChevronDown size={16} className="me-more" /></button>
        <IconBtn label={t("search")} onClick={openPalette}><Search size={19} /></IconBtn><IconBtn label={t("new_chat")} onClick={add}><Plus size={20} /></IconBtn>
      </header>
      <div className="tabs" role="tablist">
        {(["all", "unread", "groups"] as const).map((k) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{tab === k && <motion.i layoutId="list-tab" className="tab-ind" transition={{ type: "spring", stiffness: 500, damping: 38 }} />}<span>{t(k)}</span></button>)}
      </div>
      <nav className="list" aria-label={t("chats")}>
        {list.length ? list.map((c) => <Row key={c.room} c={c} />) : <Empty title={t(tab === "all" ? "no_chats" : "nothing_found")} sub={tab === "all" ? t("no_chats_sub") : undefined} />}
      </nav>
      <AnimatePresence>{!phone && mode === "mini" && <CallBar />}</AnimatePresence>
      <Dock />
    </aside>
  );
}
// Status, profile and accounts, all behind your own name.
async function meMenu(el: HTMLElement) {
  const r = el.getBoundingClientRect(), at = { clientX: r.left, clientY: r.bottom + 6 };
  const pick = (s: Status) => { useStore.setState((x) => ({ me: { ...x.me!, status: s } })); emit("set-status", s); };
  const show = (list: Acc[]) => {
    const me = useStore.getState().me!, full = list.length >= MAX_ACCOUNTS;
    openMenu(at, [
      { icon: <UserRound size={17} />, label: t("tab_profile"), run: () => go("/beta/settings/profile") }, "-", { head: t("status") },
      ...(["online", "dnd", "invisible"] as const).map((s): Item => ({ icon: <i className="st in" data-st={s === "invisible" ? "offline" : s} />, label: t(s), radio: true, checked: me.status === s, run: () => pick(s) })), "-", { head: `${t("accounts")} ${list.length}/${MAX_ACCOUNTS}` },
      ...list.map((a): Item => ({ icon: <Avatar login={a.login} name={a.name} size={28} />, label: a.name, note: "@" + a.login, radio: true, checked: a.login === me.login, run: async () => { if (a.login !== me.login && !(await switchAccount(a.login))) fail(new ApiError("unauth", 401, null)); } })),
      { icon: <Plus size={17} />, label: t(full ? "accounts_full" : "add_account"), off: full, run: () => signedOut() }, "-",
      { icon: <Cog size={17} />, label: t("tab_account"), run: () => go("/beta/settings/account") },
      { icon: <LogOut size={17} />, label: t("sign_out"), danger: true, run: async () => { if (await confirm(t("sign_out_q"), t("sign_out"))) void signOut(); } }]);
  };
  show(await Promise.race([loadAccounts(), new Promise<Acc[]>((ok) => setTimeout(() => ok(accounts()), 400))]));
}

export function chatMenu(c: Chat): Item[] {
  const set = (p: object) => act(api("/api/v2/chat", { room: c.room, ...p }));
  return [
    { icon: c.pinned ? <PinOff size={17} /> : <Pin size={17} />, label: t(c.pinned ? "unpin" : "pin"), run: () => set({ pinned: !c.pinned }) },
    c.muted ? { icon: <Volume2 size={17} />, label: t("unmute"), run: () => set({ muted: null }) } : { icon: <BellOff size={17} />, label: t("mute"), sub: [{ label: t("mute_1h"), run: () => set({ muted: Date.now() + 36e5 }) }, { label: t("mute_8h"), run: () => set({ muted: Date.now() + 288e5 }) }, { label: t("mute_ever"), run: () => set({ muted: 0 }) }] },
    ...(c.kind === "dm" ? [{ icon: <EyeOff size={17} />, label: t("hide_chat"), run: () => set({ hidden: true }) }] : c.owner ? [] : ["-", { icon: <EyeOff size={17} />, label: t("leave"), danger: true, run: async () => { if (await confirm(t("leave_q", { name: c.name }), t("leave"))) void act(api(`/api/groups/${c.id}/leave`, {})); } }] as Item[]),
  ];
}
function Row({ c }: { c: Chat }) {
  const t = useT(), r = useRoute(), on = r.view === "chat" && r.key === c.link, typing = useStore((s) => s.typing[c.room]), who = typing && Object.values(typing)[0], here = useCall((s) => s.phase === "active" && s.room === c.room);
  const hold = useHold((e) => openMenu(e, chatMenu(c)));
  return (
    <a href={c.link} className="chat-row" data-on={on || undefined} aria-current={on ? "page" : undefined} {...hold} onClick={(e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); go(c.link, { replace: r.view === "chat" }); }}>
      <Avatar login={c.login} group={c.id} channel={c.kind === "channel"} name={c.name} size={46} status={c.kind === "dm" && !c.bot ? c.status : undefined} />
      <span className="row-main">
        <span className="row-top"><b>{c.name}</b>{c.muted && <BellOff size={13} aria-label={t("mute")} />}<time>{when(c.ts)}</time></span>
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
  const t = useT(), r = useRoute(), alerts = useStore((s) => s.alerts), unread = useStore((s) => s.chats.reduce((n, c) => n + (c.unread && !c.muted ? 1 : 0), 0)), reqs = useStore((s) => s.people.incoming.length + s.people.invites.length);
  const at = r.view === "people" ? 1 : r.view === "alerts" ? 2 : r.view === "settings" ? 3 : 0;
  const items = [["/beta", "dock_chats", MessageCircle, unread], ["/beta/people", "people", Users, reqs], ["/beta/alerts", "alerts", Bell, alerts], ["/beta/settings", "dock_settings", Cog, 0]] as const;
  return (
    <nav className="dock" aria-label={t("menu")}>
      {items.map(([to, k, Icon, n], i) => (
        <a key={k} href={to} aria-current={at === i ? "page" : undefined} onClick={(e) => { e.preventDefault(); go(to); }}>
          {at === i && <motion.i layoutId="dock-ind" className="dock-ind" transition={{ type: "spring", stiffness: 480, damping: 36 }} />}
          <span className="dock-ic"><Icon size={20} /><AnimatePresence>{n > 0 && <motion.b className="badge" initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }}>{n > 99 ? "99+" : n}</motion.b>}</AnimatePresence></span><small>{t(k)}</small>
        </a>
      ))}
    </nav>
  );
}
