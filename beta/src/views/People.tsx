import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Bot, Check, Compass, Megaphone, MessageCircle, Phone, Search, UserPlus, Users, X } from "lucide-react";
import { act, fail, loadServers, useStore } from "../lib/store";
import { api } from "../lib/api";
import { go } from "../lib/router";
import { plural, useT, type Key } from "../lib/i18n";
import { joinCall } from "../call/engine";
import type { Person } from "../lib/types";
import { Avatar, Empty, IconBtn } from "../ui/ui";
import { SkCards, SkRows } from "../ui/Skeleton";
import { asAdult, openDialog } from "./Dialogs";
import { Adult, Banner } from "./ServerList";
import { ActLine } from "./Activity";
import { openMiniApp } from "./MiniApp";
import { useAct } from "../lib/activity";

export const friend = (target: string, action: string, ok?: string) => act(api("/api/friend", { target, action }), ok);
export function People({ tab }: { tab: string }) {
  const t = useT(), p = useStore((s) => s.people), [q, setQ] = useState(""), n = p.incoming.length + p.invites.length, tabs: [string, Key, number][] = [["", "friends", 0], ["requests", "requests", n], ["discover", "discover", 0], ["blocked", "blocked", 0]], cur = tabs.some((x) => x[0] === tab) ? tab : "";
  return (
    <section className="page panel">
      <header className="page-head"><h1>{t("people")}</h1><label className="find-in"><Search size={17} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("find_people")} aria-label={t("find_people")} autoCapitalize="none" spellCheck={false} /></label></header>
      {q.trim().length > 1 ? <Found q={q.trim()} /> : <>
        <div className="tabs wide" role="tablist">{tabs.map(([k, l, c]) => <button key={k} type="button" role="tab" aria-selected={cur === k} onClick={() => go("/app/people" + (k ? "/" + k : ""), { replace: true })}>{cur === k && <motion.i layoutId="people-tab" className="tab-ind" transition={{ type: "spring", stiffness: 500, damping: 38 }} />}<span>{t(l)}{c > 0 && <b className="badge">{c}</b>}</span></button>)}</div>
        <div className="page-body">{cur === "requests" ? <Requests /> : cur === "blocked" ? <Blocked /> : cur === "discover" ? <Discover /> : <Friends />}</div></>}
    </section>
  );
}
function Line({ p, sub, children }: { p: Person; sub?: React.ReactNode; children?: React.ReactNode }) {
  return <div className="person"><button type="button" className="person-go" onClick={() => openDialog({ kind: "profile", login: p.login })}><Avatar login={p.login} name={p.name} size={44} status={p.bot ? undefined : p.status} /><span><b>{p.name}</b><small>{sub || "\u200e@" + p.login}</small></span></button>{children}</div>;
}
export const callTo = (p: Person) => { const me = useStore.getState().me!.login; go("/app/dm/" + p.login); void joinCall("@dm:" + [me, p.login].sort().join("~"), p.name, "dm"); };
function Friends() {
  const acts = useAct((s) => s.acts), t = useT(), l = useStore((s) => s.people.friends), order = { online: 0, dnd: 1, invisible: 2, offline: 3 }, list = [...l].sort((a, b) => order[a.status || "offline"] - order[b.status || "offline"] || a.name.localeCompare(b.name));
  if (!list.length) return <Empty icon={<Users size={28} />} title={t("no_friends")} sub={t("no_chats_sub")} />;
  return <>{list.map((p) => <Line key={p.login} p={p} sub={acts[p.login] ? <ActLine a={acts[p.login][0]} /> : p.bot ? t("bot") : t((p.status || "offline") as Key)}><IconBtn label={t("message")} onClick={() => go("/app/dm/" + p.login)}><MessageCircle size={19} /></IconBtn>{!p.bot && <IconBtn label={t("call")} onClick={() => callTo(p)}><Phone size={18} /></IconBtn>}</Line>)}</>;
}
function Requests() {
  const t = useT(), p = useStore((s) => s.people);
  if (!p.incoming.length && !p.sent.length && !p.invites.length) return <Empty icon={<UserPlus size={28} />} title={t("no_requests")} />;
  return (
    <>
      {p.invites.length > 0 && <><h4>{t("invites")}</h4>{p.invites.map((i) => <div key={i.id} className="person"><Avatar group={i.groupId} channel={i.channel} name={i.name} size={44} /><span><b>{i.name}</b><small>{t("invited_by", { name: i.fromName })}</small></span><button type="button" className="btn primary small" onClick={async () => { if (await act(api(`/api/group-invites/${i.id}/accept`, {}))) go("/app/g/" + i.groupId); }}>{t("join")}</button><IconBtn label={t("decline")} onClick={() => act(api(`/api/group-invites/${i.id}/decline`, {})).then(() => useStore.setState((s) => ({ people: { ...s.people, invites: s.people.invites.filter((x) => x.id !== i.id) } })))}><X size={19} /></IconBtn></div>)}</>}
      {p.incoming.length > 0 && <><h4>{t("incoming")}</h4>{p.incoming.map((x) => <Line key={x.login} p={x}><IconBtn label={t("accept")} className="good" onClick={() => friend(x.login, "accept")}><Check size={20} /></IconBtn><IconBtn label={t("decline")} onClick={() => friend(x.login, "decline")}><X size={20} /></IconBtn></Line>)}</>}
      {p.sent.length > 0 && <><h4>{t("outgoing")}</h4>{p.sent.map((x) => <Line key={x.login} p={x}><button type="button" className="btn small" onClick={() => friend(x.login, "cancel")}>{t("cancel_request")}</button></Line>)}</>}
    </>
  );
}
function Blocked() {
  const t = useT(), l = useStore((s) => s.people.blocked);
  return l.length ? <>{l.map((p) => <Line key={p.login} p={p}><button type="button" className="btn small" onClick={() => act(api("/api/relations", { target: p.login, action: "unblock" }))}>{t("unblock")}</button></Line>)}</> : <Empty title={t("no_blocked")} />;
}
type Listed = { id: string; name: string; about: string; pic: boolean; banner: boolean; nsfw: boolean; members: number; online: number; link: string };
type Dir = { servers: Listed[]; groups: { id: number; name: string; about: string; channel: number; members: number; nsfw?: number }[]; bots: { login: string; name: string; description: string; miniapp?: string }[] };
function Discover() {
  const t = useT(), [d, setD] = useState<Dir | null>(null), mine = useStore((s) => s.chats);
  useEffect(() => { let on = true; Promise.all([api<Dir>("/api/directory").catch(() => ({ groups: [], bots: [] })), api<{ servers: Listed[] }>("/api/v2/discover").catch(() => ({ servers: [] }))]).then(([x, y]) => on && setD({ ...x, ...y })); return () => { on = false; }; }, []);
  if (!d) return <SkCards n={6} h={190} />;
  const make = <button type="button" className="btn small" onClick={() => openDialog({ kind: "bot" })}><Bot size={16} />{t("new_bot")}</button>;
  const join = async (s: Listed) => { if (s.link) return go(s.link); await asAdult(s.nsfw, async () => { try { const r = await api<{ link: string }>(`/api/v2/servers/${s.id}/join`, {}); loadServers(); go(r.link); } catch (e) { fail(e); } }); };
  if (!d.groups.length && !d.bots.length && !d.servers.length) return <Empty icon={<Compass size={28} />} title={t("discover_empty")}>{make}</Empty>;
  return (
    <>{d.servers.length > 0 && <><h4>{t("servers")}</h4><div className="cards sv-cards">{d.servers.map((s) => <article key={s.id} data-banner={s.banner || undefined}><span className="sv-cover" style={{ "--h": [...s.name].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7) } as React.CSSProperties}>{s.banner && <Banner id={s.id} />}</span><Avatar server={s.id} name={s.name} size={56} /><b>{s.name}{s.nsfw && <Adult />}</b><small>{plural(s.members, "members_one", "members_few", "members_many")} · {t("online_n", { n: s.online })}</small><p>{s.about}</p><button type="button" className={s.link ? "btn small" : "btn primary small"} onClick={() => void join(s)}>{t(s.link ? "open" : "join")}</button></article>)}</div>{(d.groups.length > 0 || d.bots.length > 0) && <h4>{t("discover_rest")}</h4>}</>}
    <div className="cards">
      {d.groups.map((g) => { const has = mine.some((c) => c.id === String(g.id)); return <article key={"g" + g.id}><Avatar group={String(g.id)} channel={!!g.channel} name={g.name} size={52} /><b>{!!g.channel && <Megaphone size={14} />}{g.name}{!!g.nsfw && <Adult />}</b><small>{plural(Number(g.members), "members_one", "members_few", "members_many")}</small><p>{g.about}</p><button type="button" className={has ? "btn small" : "btn primary small"} onClick={async () => { await asAdult(!!g.nsfw && !has, async () => { if (has || await act(api(`/api/groups/${g.id}/join`, {}))) go("/app/g/" + g.id); }); }}>{t(has ? "open" : "join")}</button></article>; })}
      {d.bots.map((b) => <article key={"b" + b.login}><Avatar login={b.login} name={b.name} size={52} /><b>{b.name}</b><small>{t("bot")}</small><p>{b.description}</p><span className="row"><button type="button" className="btn small" onClick={() => go("/app/dm/" + b.login)}>{t("message")}</button>{b.miniapp && <button type="button" className="btn primary small" onClick={() => void openMiniApp({ url: b.miniapp!, name: b.name, login: b.login })}>{t("mapp_open")}</button>}</span></article>)}
      <article className="bt-make"><Bot size={30} /><b>{t("bt_own")}</b><p>{t("bt_intro")}</p>{make}</article>
    </div></>
  );
}
function Found({ q }: { q: string }) {
  const t = useT(), [l, setL] = useState<Person[] | null>(null), rel = useStore((s) => s.people);
  useEffect(() => { let on = true; const i = setTimeout(() => api<{ users: Person[] }>("/api/users/search?q=" + encodeURIComponent(q.replace(/^@/, ""))).then((r) => on && setL(r.users), () => on && setL([])), 200); return () => { on = false; clearTimeout(i); }; }, [q]);
  if (!l) return <SkRows n={6} size={44} />;
  if (!l.length) return <Empty icon={<Search size={28} />} title={t("nothing_found")} />;
  const is = (k: "friends" | "sent" | "incoming" | "blocked", x: string) => rel[k].some((p) => p.login === x);
  return <div className="page-body">{l.map((p) => <Line key={p.login} p={p}><IconBtn label={t("message")} onClick={() => go("/app/dm/" + p.login)}><MessageCircle size={19} /></IconBtn>{is("incoming", p.login) ? <IconBtn label={t("accept")} onClick={() => friend(p.login, "accept")}><Check size={19} /></IconBtn> : !is("friends", p.login) && !is("blocked", p.login) && (is("sent", p.login) ? <span className="dim small">{t("request_sent")}</span> : <IconBtn label={t("add_friend")} onClick={() => friend(p.login, "request", t("request_sent"))}><UserPlus size={19} /></IconBtn>)}</Line>)}</div>;
}
