import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Check, MessageCircle, Phone, Search, UserPlus, Users, X } from "lucide-react";
import { act, loadServers, useStore } from "../lib/store";
import { api } from "../lib/api";
import { go } from "../lib/router";
import { useT, type Key } from "../lib/i18n";
import { joinCall } from "../call/engine";
import type { Person } from "../lib/types";
import { Avatar, Empty, IconBtn } from "../ui/ui";
import { TAB } from "../ui/Glide";
import { SkRows } from "../ui/Skeleton";
import { openDialog } from "./Dialogs";
import { Discover } from "./Discover";
import { ActLine } from "./Activity";
import { useAct } from "../lib/activity";

export const friend = (target: string, action: string, ok?: string) => act(api("/api/friend", { target, action }), ok);
export function People({ tab }: { tab: string }) {
  const t = useT(), p = useStore((s) => s.people), [q, setQ] = useState(""), n = p.incoming.length + p.invites.length + p.asks.length, tabs: [string, Key, number][] = [["", "friends", 0], ["requests", "requests", n], ["discover", "discover", 0], ["blocked", "blocked", 0]], cur = tabs.some((x) => x[0] === tab) ? tab : "";
  return (
    <section className="page panel">
      <header className="page-head"><h1>{t("people")}</h1>{cur !== "discover" && <label className="find-in"><Search size={17} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("find_people")} aria-label={t("find_people")} autoCapitalize="none" spellCheck={false} /></label>}</header>
      {q.trim().length > 1 && cur !== "discover" ? <Found q={q.trim()} /> : <>
        <div className="tabs wide" role="tablist">{tabs.map(([k, l, c]) => <button key={k} type="button" role="tab" aria-selected={cur === k} onClick={() => go("/app/people" + (k ? "/" + k : ""), { replace: true })}>{cur === k && <motion.i layoutId="people-tab" className="tab-ind" transition={TAB} />}<span>{t(l)}{c > 0 && <b className="badge">{c}</b>}</span></button>)}</div>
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
// Someone asked me into a server.
const answer = async (id: string, yes: boolean) => {
  let link = ""; if (!(await act(api<{ link?: string }>(`/api/v2/server-asks/${id}/${yes ? "accept" : "decline"}`, {}).then((r) => { link = r.link || ""; })))) return;
  useStore.setState((s) => ({ people: { ...s.people, asks: s.people.asks.filter((x) => x.server !== id) } })); if (yes) { loadServers(); go(link || "/app/s/" + id); }
};
function Requests() {
  const t = useT(), p = useStore((s) => s.people);
  if (!p.incoming.length && !p.sent.length && !p.invites.length && !p.asks.length) return <Empty icon={<UserPlus size={28} />} title={t("no_requests")} />;
  return (
    <>
      {p.asks.length > 0 && <><h4>{t("sv_asks")}</h4>{p.asks.map((a) => <div key={a.server} className="person"><Avatar server={a.server} name={a.name} size={44} /><span><b>{a.name}</b><small>{t("invited_by", { name: a.fromName })}</small></span><button type="button" className="btn primary small" onClick={() => void answer(a.server, true)}>{t("join")}</button><IconBtn label={t("decline")} onClick={() => void answer(a.server, false)}><X size={19} /></IconBtn></div>)}</>}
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
function Found({ q }: { q: string }) {
  const t = useT(), [l, setL] = useState<Person[] | null>(null), rel = useStore((s) => s.people);
  useEffect(() => { let on = true; const i = setTimeout(() => api<{ users: Person[] }>("/api/users/search?q=" + encodeURIComponent(q.replace(/^@/, ""))).then((r) => on && setL(r.users), () => on && setL([])), 200); return () => { on = false; clearTimeout(i); }; }, [q]);
  if (!l) return <SkRows n={6} size={44} />;
  if (!l.length) return <Empty icon={<Search size={28} />} title={t("nothing_found")} />;
  const is = (k: "friends" | "sent" | "incoming" | "blocked", x: string) => rel[k].some((p) => p.login === x);
  return <div className="page-body">{l.map((p) => <Line key={p.login} p={p}><IconBtn label={t("message")} onClick={() => go("/app/dm/" + p.login)}><MessageCircle size={19} /></IconBtn>{is("incoming", p.login) ? <IconBtn label={t("accept")} onClick={() => friend(p.login, "accept")}><Check size={19} /></IconBtn> : !is("friends", p.login) && !is("blocked", p.login) && (is("sent", p.login) ? <span className="dim small">{t("request_sent")}</span> : <IconBtn label={t("add_friend")} onClick={() => friend(p.login, "request", t("request_sent"))}><UserPlus size={19} /></IconBtn>)}</Line>)}</div>;
}
