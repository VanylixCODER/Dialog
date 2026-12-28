// The profile card: banner, avatar over its edge, medals by value, what you have in common, and a
// box to write from. The same card tops the panel beside a direct chat (`side`), without that box.
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AppWindow, Ban, Check, ChevronDown, Copy, EllipsisVertical, Flag, Medal, MessageCircle, Pencil, Phone, SendHorizontal, UserMinus, UserPlus, X } from "lucide-react";
import { act, fail, send, useStore } from "../lib/store";
import { api } from "../lib/api";
import { go } from "../lib/router";
import { useT, type Key } from "../lib/i18n";
import { fullDate } from "../lib/format";
import { joinCall } from "../call/engine";
import type { Status } from "../lib/types";
import { Avatar, confirm, IconBtn, openMenu, usePhone, type Item } from "../ui/ui";
import { SkProfile } from "../ui/Skeleton";
import { Coin, medalName, medalText, owned, Pill, tierName, type MedalT } from "../ui/Medal";
import { copy } from "./Message";
import { openDialog } from "./Dialogs";
import { block } from "./Info";
import { ActCards } from "./Activity";
import { openMiniApp } from "./MiniApp";

type Card = { login: string; name: string; bot: boolean; about: string; activity: string; since: number; status: Status; relation: "me" | "blocked" | "friend" | "incoming" | "sent" | "none"; groups: { id: number; name: string; channel: number }[]; friends: { login: string; name: string; status: Status }[]; medals: MedalT[]; shown: number[]; commands: { command?: string; name?: string; description?: string }[]; miniApp?: string; mine?: boolean };
const seed = (s: string) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
const last = new Map<string, Card>();   // seen before → drawn at once, then refreshed

export function Profile({ login, shut, side }: { login: string; shut: () => void; side?: boolean }) {
  const t = useT(), phone = usePhone(), [p, setP] = useState<Card | null>(() => last.get(login) || null), [ban, setBan] = useState(false), [tab, setTab] = useState<"about" | "friends" | "groups">("about"), [all, setAll] = useState(false), [text, setText] = useState(""), rel = useStore((s) => s.people), live = useStore((s) => s.chats.find((c) => c.login === login)?.status), v = useStore((s) => s.ava[login]);
  useEffect(() => { let on = true; api<Card>("/api/v2/profile/" + login).then((x) => { last.set(login, x); if (on) setP(x); }, (e) => { if (on && !last.has(login)) { fail(e); shut(); } }); return () => { on = false; }; }, [login, rel]);
  if (!p) return <SkProfile />;
  const r = p.relation, me = useStore.getState().me!.login, room = "@dm:" + [me, login].sort().join("~"), chat = "/app/dm/" + login, h = seed(login), st = live || p.status;
  const leave = (to: string) => { shut(); go(to); }, friend = (action: string, ok?: Key) => act(api("/api/friend", { target: login, action }), ok && t(ok));
  const top = p.shown.map((id) => p.medals.find((m) => m.id === id)).filter((m) => !!m), main = top[0];
  const more: Item[] = [
    { icon: <Copy size={17} />, label: t("pf_copy"), run: () => copy("@" + login) },
    ...(r === "friend" ? [{ icon: <UserMinus size={17} />, label: t("remove_friend"), run: async () => { if (await confirm(t("remove_friend_q", { name: p.name }), t("remove"))) void friend("remove"); } }] : []),
    ...(r === "me" ? [] : ["-", r === "blocked" ? { icon: <Ban size={17} />, label: t("unblock"), run: () => act(api("/api/relations", { target: login, action: "unblock" })) } : { icon: <Ban size={17} />, label: t("block"), danger: true, run: () => block(login, p.name) }, ...(p.bot ? [] : [{ icon: <Flag size={17} />, label: t("report"), danger: true, run: () => openDialog({ kind: "report", login, name: p.name }) }])] as Item[]),
  ];
  const say = (e: FormEvent) => { e.preventDefault(); const s = text.trim(); if (!s) return; send(room, { text: s }); leave(chat); };
  const tabs = [["about", t("pf_about"), 0], ...(r === "me" ? [] : [["friends", t("pf_friends"), p.friends.length], ["groups", t("pf_groups"), p.groups.length]])] as ["about" | "friends" | "groups", string, number][];
  return (
    <div className="pf" data-side={side || undefined} tabIndex={-1} data-autofocus={(!side && phone) || undefined}>
      <div className="pf-ban" style={{ "--h": h } as React.CSSProperties}><img src={`/api/banner/${login}${v ? "?v=" + v : ""}`} alt="" data-on={ban || undefined} onLoad={(e) => setBan(e.currentTarget.naturalWidth > 1)} onError={() => setBan(false)} /></div>
      <div className="pf-top">
        {side ? <button type="button" className="pf-ava" aria-label={t("profile")} onClick={() => openDialog({ kind: "profile", login })}><Avatar login={login} name={p.name} size={92} status={p.bot ? undefined : st} /></button> : <span className="pf-ava"><Avatar login={login} name={p.name} size={92} status={p.bot ? undefined : st} /></span>}
        <span className="pf-do">
          {r === "none" && <button type="button" className="btn primary small" onClick={() => friend("request", "request_sent")}><UserPlus size={15} />{t("add_friend")}</button>}
          {r === "sent" && <button type="button" className="btn small" onClick={() => friend("cancel")}>{t("cancel_request")}</button>}
          {r === "incoming" && <><button type="button" className="btn primary small" onClick={() => friend("accept")}><Check size={15} />{t("accept")}</button><IconBtn label={t("decline")} onClick={() => friend("decline")}><X size={18} /></IconBtn></>}
          {p.miniApp && <button type="button" className="btn primary small" onClick={() => { shut(); void openMiniApp({ url: p.miniApp!, name: p.name, login }, p.mine); }}><AppWindow size={15} />{t("mapp_open")}</button>}
          {p.mine && <button type="button" className="btn small" onClick={() => leave("/app/settings/bots-" + login)}><Pencil size={15} />{t("bt_edit")}</button>}
          {r === "me" && <button type="button" className="btn small" onClick={() => leave("/app/settings/profile")}><Pencil size={15} />{t("edit_profile")}</button>}
          {!side && r !== "me" && r !== "blocked" && <IconBtn label={t("message")} onClick={() => leave(chat)}><MessageCircle size={18} /></IconBtn>}
          {!side && r === "friend" && !p.bot && <IconBtn label={t("call")} onClick={() => { leave(chat); void joinCall(room, p.name, "dm"); }}><Phone size={18} /></IconBtn>}
          <IconBtn label={t("more")} tip={false} onClick={(e) => openMenu(e.currentTarget, more)}><EllipsisVertical size={18} /></IconBtn>
        </span>
      </div>
      <div className="pf-card">
        <div className="pf-id"><h3>{p.name}{main && <span title={`${t("md_main")}: ${medalName(main)}`}><Coin m={main} size={24} /></span>}</h3><p><b>&lrm;@{login}</b><i>·</i>{p.bot ? t("bot") : t((st === "invisible" ? "offline" : st) as Key)}</p>{p.activity && <p className="pf-act">{p.activity}</p>}</div>
        <ActCards login={login} />
        {p.medals.length > 0 && <div className="pf-med">
          {top.map((m) => <Pill key={m.id} m={m} onClick={() => setAll((x) => !x)} />)}
          <button type="button" className="medal more" aria-expanded={all} onClick={() => setAll(!all)}>{t("md_all")} · {p.medals.length}<ChevronDown size={14} /></button>
          <AnimatePresence initial={false}>{all && <motion.div className="pf-all" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}><ul>
            {p.medals.map((m) => <li key={m.id}><Coin m={m} size={40} /><span><b>{medalName(m)}</b><small>{medalText(m)}</small></span><span><em data-tier={m.tier}>{tierName(m.tier)}</em><small>{owned(m.owners)}</small></span></li>)}
          </ul>{r === "me" && <button type="button" className="btn small" onClick={() => leave("/app/settings/medals")}><Medal size={15} />{t("tab_medals")}</button>}</motion.div>}</AnimatePresence>
        </div>}
        {tabs.length > 1 && <div className="pf-tabs" role="tablist">{tabs.map(([k, l, n]) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}{k !== "about" && ` · ${n}`}{tab === k && <motion.i layoutId={"pf-tab" + (side ? "-s" : "")} transition={{ type: "spring", stiffness: 500, damping: 40 }} />}</button>)}</div>}
        <div className="pf-pane" key={tab} role="tabpanel">
          {tab === "about" ? <>
            <Sec title={t("about")}>{p.about ? <p className="pre">{p.about}</p> : <p className="none">{t("pf_none")}</p>}</Sec>
            {p.commands.length > 0 && <Sec title={t("pf_commands")}>{p.commands.slice(0, 20).map((c, i) => <p key={i}><b>/{(c.command || c.name || "").replace(/^\//, "")}</b> {c.description}</p>)}</Sec>}
            {p.since > 0 && <Sec title={t("pf_since")}><p>{fullDate(p.since)}</p></Sec>}</>
            : tab === "friends" ? (p.friends.length ? p.friends.map((f) => <button key={f.login} type="button" className="person" onClick={() => openDialog({ kind: "profile", login: f.login })}><Avatar login={f.login} name={f.name} size={36} status={f.status} /><span><b>{f.name}</b><small>&lrm;@{f.login}</small></span></button>) : <p className="none">{t("pf_no_friends")}</p>)
            : p.groups.length ? p.groups.map((g) => <button key={g.id} type="button" className="person" onClick={() => leave("/app/g/" + g.id)}><Avatar group={String(g.id)} channel={!!g.channel} name={g.name} size={36} /><span><b>{g.name}</b><small>{t(g.channel ? "channel" : "group")}</small></span></button>) : <p className="none">{t("pf_no_groups")}</p>}
        </div>
        {!side && r !== "me" && r !== "blocked" && <form className="pf-say" onSubmit={say}><input value={text} maxLength={4000} placeholder={t("pf_msg", { name: p.name })} aria-label={t("pf_msg", { name: p.name })} onChange={(e) => setText(e.target.value)} /><button className="ib" aria-label={t("send")} disabled={!text.trim()}><SendHorizontal size={18} /></button></form>}
      </div>
    </div>
  );
}
const Sec = ({ title, children }: { title: string; children: ReactNode }) => <section><h4>{title}</h4>{children}</section>;
