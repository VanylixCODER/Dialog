import { useEffect, useMemo } from "react";
import { AtSign, BellOff, BellRing, CheckCheck, CornerUpLeft, EllipsisVertical, LogIn, Medal, MessageSquareHeart, PhoneMissed, Puzzle, ShieldAlert, Trash2, UserPlus, UsersRound, X } from "lucide-react";
import { dropAll, dropNotif, loadNotifs, readAll, showAlerts, toast, useStore } from "../lib/store";
import { go, openLink } from "../lib/router";
import { useT } from "../lib/i18n";
import { clock, dayKey, dayName } from "../lib/format";
import type { Notif } from "../lib/types";
import { Avatar, confirm, Empty, IconBtn, openMenu } from "../ui/ui";
import { SkRows } from "../ui/Skeleton";

const ICON = { mention: AtSign, reply: CornerUpLeft, call: PhoneMissed, friend: UserPlus, invite: UsersRound, feedback: MessageSquareHeart, medal: Medal, plugin: Puzzle, copied: ShieldAlert, signin: LogIn };
export function Alerts() {
  const t = useT(), list = useStore((s) => s.notifs), more = useStore((s) => s.notifsMore), n = useStore((s) => s.alerts), live = useStore((s) => s.live), off = useStore((s) => s.push.alerts === false);
  useEffect(() => { if (live || !list) void loadNotifs(); }, [live]);
  const days = useMemo(() => { const m = new Map<number, Notif[]>(); for (const x of list || []) { const k = dayKey(x.at); m.set(k, [...(m.get(k) || []), x]); } return [...m.values()]; }, [list]);
  const text = (x: Notif) => (x.kind === "feedback" ? t("n_feedback") : x.kind === "medal" ? t("n_medal", { name: x.title }) : x.kind === "copied" || x.kind === "signin" ? t(x.kind === "copied" ? "n_copied" : "n_signin", { name: x.title }) : x.kind === "plugin" ? t(x.link.endsWith("/mine") ? "n_plugin_no" : "n_plugin_ok", { name: x.title }) : x.kind === "mention" ? t("n_mention", { name: x.title }) : x.kind === "reply" ? t("n_reply", { name: x.title }) : x.kind === "call" ? t("n_call", { name: x.title }) : x.kind === "invite" ? t("n_invite", { name: x.title }) : t(x.link.startsWith("/go/dm/") ? "n_friend_ok" : "n_friend", { name: x.title }));
  const hide = async () => { if (await showAlerts(false)) { go("/app"); toast({ kind: "info", title: t("alerts_are_off"), body: t("alerts_are_off_d"), action: { label: t("turn_on"), run: () => void showAlerts(true) } }, 7000); } };
  if (off) return <section className="page panel"><header className="page-head"><h1>{t("alerts")}</h1></header><Empty icon={<BellOff size={28} />} title={t("alerts_are_off")} sub={t("alerts_are_off_d")}><button type="button" className="btn primary" onClick={() => showAlerts(true)}>{t("turn_on")}</button></Empty></section>;
  return (
    <section className="page panel">
      <header className="page-head"><h1 style={{ marginRight: "auto" }}>{t("alerts")}</h1>{n > 0 && <IconBtn label={t("read_all")} onClick={() => readAll()}><CheckCheck size={20} /></IconBtn>}
        <IconBtn label={t("more")} onClick={(e) => openMenu(e.currentTarget, [
          { icon: <BellOff size={17} />, label: t("alerts_turn_off"), run: hide },
          ...(list?.length ? [{ icon: <Trash2 size={17} />, label: t("alerts_del_all"), danger: true, run: async () => { if (await confirm(t("alerts_del_all_q"), t("del"))) void dropAll(); } }] : [])])}><EllipsisVertical size={20} /></IconBtn></header>
      <div className="page-body">
        {!list ? <SkRows n={8} size={42} /> : !list.length ? <Empty icon={<BellRing size={28} />} title={t("alerts_empty")} sub={t("alerts_empty_sub")} /> : days.map((d) => (
          <div key={d[0].id}><h4>{dayName(d[0].at)}</h4>{d.map((x) => { const Icon = ICON[x.kind] || BellRing, sv = x.room?.startsWith("@sv:") ? x.room.slice(4) : undefined, group = x.kind === "invite" && x.room && !sv ? x.room.slice(5) : undefined, href = "/go/n/" + x.id; return (
            <div key={x.id} className="alert-row"><a className="alert" href={href} data-new={!x.read || undefined} onClick={(e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); void openLink(href); }}><span className="alert-ava"><Avatar login={x.actor || undefined} group={group} server={sv} name={x.title} size={42} /><i data-kind={x.kind}><Icon size={12} /></i></span><span><b>{text(x)}</b>{(x.kind === "mention" || x.kind === "reply" || x.kind === "feedback" || x.kind === "medal" || x.kind === "plugin" || x.kind === "copied" || x.kind === "signin") && x.body && <span>{x.body}</span>}</span><time>{clock(x.at)}</time></a><IconBtn label={t("del")} onClick={() => dropNotif(x.id)}><X size={17} /></IconBtn></div>); })}</div>))}
        {more && <button type="button" className="btn ghost" onClick={() => loadNotifs(true)}>{t("more")}</button>}
      </div>
    </section>
  );
}
