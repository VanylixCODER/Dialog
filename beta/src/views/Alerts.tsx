import { useEffect, useMemo } from "react";
import { AtSign, BellRing, CheckCheck, CornerUpLeft, Medal, MessageSquareHeart, PhoneMissed, UserPlus, UsersRound } from "lucide-react";
import { loadNotifs, readAll, useStore } from "../lib/store";
import { openLink } from "../lib/router";
import { useT } from "../lib/i18n";
import { clock, dayKey, dayName } from "../lib/format";
import type { Notif } from "../lib/types";
import { Avatar, Empty, IconBtn } from "../ui/ui";
import { SkRows } from "../ui/Skeleton";

const ICON = { mention: AtSign, reply: CornerUpLeft, call: PhoneMissed, friend: UserPlus, invite: UsersRound, feedback: MessageSquareHeart, medal: Medal };
export function Alerts() {
  const t = useT(), list = useStore((s) => s.notifs), more = useStore((s) => s.notifsMore), n = useStore((s) => s.alerts), live = useStore((s) => s.live);
  useEffect(() => { if (live || !list) void loadNotifs(); }, [live]);
  const days = useMemo(() => { const m = new Map<number, Notif[]>(); for (const x of list || []) { const k = dayKey(x.at); m.set(k, [...(m.get(k) || []), x]); } return [...m.values()]; }, [list]);
  const text = (x: Notif) => (x.kind === "feedback" ? t("n_feedback") : x.kind === "medal" ? t("n_medal", { name: x.title }) : x.kind === "mention" ? t("n_mention", { name: x.title }) : x.kind === "reply" ? t("n_reply", { name: x.title }) : x.kind === "call" ? t("n_call", { name: x.title }) : x.kind === "invite" ? t("n_invite", { name: x.title }) : t(x.link.startsWith("/go/dm/") ? "n_friend_ok" : "n_friend", { name: x.title }));
  return (
    <section className="page panel">
      <header className="page-head"><h1>{t("alerts")}</h1>{n > 0 && <IconBtn label={t("read_all")} onClick={() => readAll()}><CheckCheck size={20} /></IconBtn>}</header>
      <div className="page-body">
        {!list ? <SkRows n={8} size={42} /> : !list.length ? <Empty icon={<BellRing size={28} />} title={t("alerts_empty")} sub={t("alerts_empty_sub")} /> : days.map((d) => (
          <div key={d[0].id}><h4>{dayName(d[0].at)}</h4>{d.map((x) => { const Icon = ICON[x.kind] || BellRing, group = x.kind === "invite" && x.room ? x.room.slice(5) : undefined, href = "/go/n/" + x.id; return (
            <a key={x.id} className="alert" href={href} data-new={!x.read || undefined} onClick={(e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); void openLink(href); }}><span className="alert-ava"><Avatar login={x.actor || undefined} group={group} name={x.title} size={42} /><i data-kind={x.kind}><Icon size={12} /></i></span><span><b>{text(x)}</b>{(x.kind === "mention" || x.kind === "reply" || x.kind === "feedback" || x.kind === "medal") && x.body && <span>{x.body}</span>}</span><time>{clock(x.at)}</time></a>); })}</div>))}
        {more && <button type="button" className="btn ghost" onClick={() => loadNotifs(true)}>{t("more")}</button>}
      </div>
    </section>
  );
}
