import { useEffect, useState, type FormEvent } from "react";
import { create } from "zustand";
import { Ban, Check, Flag, MessageCircle, Phone, Search, UserMinus, UserPlus } from "lucide-react";
import { act, fail, forward, toast, useStore } from "../lib/store";
import { api } from "../lib/api";
import { go } from "../lib/router";
import { useT, type Key } from "../lib/i18n";
import { fullDate } from "../lib/format";
import { joinCall } from "../call/engine";
import type { Msg, Room, Status } from "../lib/types";
import { Field } from "../bencho/Field";
import { Avatar, confirm, Sheet, Spinner } from "../ui/ui";
import { SkProfile } from "../ui/Skeleton";
import { useSorted } from "./Sidebar";
import { block } from "./Info";

type D = { kind: "create"; channel: boolean } | { kind: "forward"; id: number } | { kind: "report"; login: string; name: string; room?: string; m?: Msg } | { kind: "profile"; login: string } | { kind: "add"; room: Room };
const useD = create<{ d: D | null; keep: D | null }>(() => ({ d: null, keep: null }));
export const openDialog = (d: D) => useD.setState({ d, keep: d });
const shut = () => useD.setState({ d: null });
export function Dialogs() {
  const t = useT(), { d, keep: k } = useD(), title = !k ? "" : k.kind === "create" ? t(k.channel ? "new_channel" : "new_group") : k.kind === "forward" ? t("forward_to") : k.kind === "report" ? t("report_title", { name: k.name }) : k.kind === "add" ? t("add_people") : t("profile");
  return <Sheet open={!!d} onClose={shut} title={title} className={k ? "dlg-" + k.kind : ""}>{k?.kind === "create" ? <Create channel={k.channel} /> : k?.kind === "forward" ? <Fwd id={k.id} /> : k?.kind === "report" ? <Report d={k} /> : k?.kind === "profile" ? <Profile key={k.login} login={k.login} /> : k?.kind === "add" ? <Add room={k.room} /> : null}</Sheet>;
}

function Friends({ picked, set, skip }: { picked: string[]; set: (l: string[]) => void; skip?: string[] }) {
  const t = useT(), friends = useStore((s) => s.people.friends), [q, setQ] = useState(""), list = friends.filter((f) => !skip?.includes(f.login) && (f.name + " " + f.login).toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className="chooser">{friends.length > 6 && <label className="find-in"><Search size={16} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("search")} aria-label={t("search")} /></label>}
      <div className="choose">{list.length ? list.map((f) => { const on = picked.includes(f.login); return <button key={f.login} type="button" role="checkbox" aria-checked={on} className="person" onClick={() => set(on ? picked.filter((x) => x !== f.login) : [...picked, f.login])}><Avatar login={f.login} name={f.name} size={36} /><span><b>{f.name}</b><small>@{f.login}</small></span><i className="tick">{on && <Check size={14} />}</i></button>; }) : <p className="dim">{t(friends.length ? (q ? "nothing_found" : "no_friends_to_add") : "no_friends")}</p>}</div>
    </div>
  );
}
function Create({ channel }: { channel: boolean }) {
  const t = useT(), [name, setName] = useState(""), [who, setWho] = useState<string[]>([]), [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => { e.preventDefault(); if (!name.trim() || busy) return; setBusy(true); try { const r = await api<{ id: number }>("/api/groups", { name: name.trim(), channel }); if (who.length) await act(api(`/api/groups/${r.id}/members`, { add: who }), t("invite_sent")); shut(); go("/beta/g/" + r.id); } catch (x) { fail(x); } finally { setBusy(false); } };
  return <form onSubmit={submit}><Field label={t("group_name")} value={name} maxLength={64} required onChange={(e) => setName(e.target.value)} /><h4>{t("add_people")}</h4><Friends picked={who} set={setWho} /><div className="row end"><button type="button" className="btn ghost" onClick={shut}>{t("cancel")}</button><button className="btn primary" disabled={!name.trim() || busy}>{t("create")}</button></div></form>;
}
function Add({ room }: { room: Room }) {
  const t = useT(), [who, setWho] = useState<string[]>([]), [busy, setBusy] = useState(false);
  // Members propose, the owner approves; the owner invites directly.
  const go2 = async () => { setBusy(true); const ok = await act(room.can.manage ? api(`/api/groups/${room.id}/members`, { add: who }) : api(`/api/groups/${room.id}/suggest`, { target: who.join(",") }), t("invite_sent")); setBusy(false); if (ok) shut(); };
  return <><Friends picked={who} set={setWho} skip={room.members?.map((m) => m.login)} /><div className="row end"><button type="button" className="btn ghost" onClick={shut}>{t("cancel")}</button><button type="button" className="btn primary" disabled={!who.length || busy} onClick={go2}>{t("add_people")}</button></div></>;
}
function Fwd({ id }: { id: number }) {
  const t = useT(), all = useSorted(), [q, setQ] = useState(""), [busy, setBusy] = useState(""), [done, setDone] = useState<string[]>([]), list = all.filter((c) => (c.kind !== "channel" || c.owner) && c.name.toLowerCase().includes(q.trim().toLowerCase()));
  const to = async (room: string) => { setBusy(room); if (await forward(room, id)) { setDone((d) => [...d, room]); toast({ kind: "ok", title: t("forwarded_ok") }); } setBusy(""); };
  return <div className="chooser"><label className="find-in"><Search size={16} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("search")} aria-label={t("search")} /></label><div className="choose">{list.length ? list.map((c) => <button key={c.room} type="button" className="person" disabled={!!busy || done.includes(c.room)} onClick={() => to(c.room)}><Avatar login={c.login} group={c.id} channel={c.kind === "channel"} name={c.name} size={36} /><span><b>{c.name}</b></span>{busy === c.room ? <Spinner /> : done.includes(c.room) && <Check size={17} />}</button>) : <p className="dim">{t("nothing_found")}</p>}</div></div>;
}
export const REASONS = ["harassment", "hate", "threats", "nsfw", "spam", "doxxing", "illegal", "impersonation", "selfharm", "other"];
function Report({ d }: { d: Extract<D, { kind: "report" }> }) {
  const t = useT(), [reason, setReason] = useState(""), [text, setText] = useState("");
  const submit = async (e: FormEvent) => { e.preventDefault(); if (reason && await act(api("/api/report", { target: d.login, reason, description: text, room: d.room, messageId: d.m?.id, msgPreview: d.m && d.m.type !== "e2e" ? d.m.text.slice(0, 200) : "" }), t("report_sent"))) shut(); };
  return <form onSubmit={submit}><div className="radios" role="radiogroup" aria-label={t("report")}>{REASONS.map((r) => <label key={r}><input type="radio" name="reason" value={r} checked={reason === r} onChange={() => setReason(r)} /><span>{t(("r_" + r) as Key)}</span></label>)}</div><textarea className="plain" rows={3} maxLength={1000} value={text} placeholder={t("report_ph")} aria-label={t("report_ph")} onChange={(e) => setText(e.target.value)} /><div className="row end"><button type="button" className="btn ghost" onClick={shut}>{t("cancel")}</button><button className="btn danger" disabled={!reason}>{t("report")}</button></div></form>;
}

type Card = { login: string; name: string; bot: boolean; about: string; activity: string; since: number; status: Status; relation: "me" | "blocked" | "friend" | "incoming" | "sent" | "none"; groups: { id: number; name: string; channel: number }[] };
type Award = { id: number; icon: string; name: string; description: string };
function Profile({ login }: { login: string }) {
  const t = useT(), [p, setP] = useState<Card | null>(null), [aw, setAw] = useState<Award[]>([]), [banner, setBanner] = useState(true), rel = useStore((s) => s.people), prefix = "/beta/dm/" + login;
  useEffect(() => { let on = true; api<Card>("/api/v2/profile/" + login).then((x) => on && setP(x), (e) => { if (on) { fail(e); shut(); } }); return () => { on = false; }; }, [login, rel]);
  useEffect(() => { let on = true; api<{ awards: Award[] }>("/api/awards/" + login).then((x) => on && setAw(x.awards || []), () => {}); return () => { on = false; }; }, [login]);
  if (!p) return <SkProfile />;
  const friend = (action: string, ok?: Key) => act(api("/api/friend", { target: login, action }), ok && t(ok)), r = p.relation;
  return (
    <div className="prof">
      {banner && <img className="prof-ban" src={"/api/banner/" + login} alt="" onLoad={(e) => { if (e.currentTarget.naturalWidth <= 1) setBanner(false); }} onError={() => setBanner(false)} />}
      <Avatar login={login} name={p.name} size={96} status={p.bot ? undefined : p.status} /><h3>{p.name}</h3><p className="dim">@{login}{p.bot ? " · " + t("bot") : ""}</p>{p.activity && <p className="prof-act">{p.activity}</p>}{p.about && <p className="pre">{p.about}</p>}
      {r !== "me" && <div className="prof-do">
        {r !== "blocked" && <button type="button" className="btn primary" onClick={() => { shut(); go(prefix); }}><MessageCircle size={17} /> {t("message")}</button>}
        {r === "friend" && !p.bot && <button type="button" className="btn" onClick={() => { shut(); go(prefix); const me = useStore.getState().me!.login; void joinCall("@dm:" + [me, login].sort().join("~"), p.name, "dm"); }}><Phone size={17} /> {t("call")}</button>}
        {r === "none" && <button type="button" className="btn" onClick={() => friend("request", "request_sent")}><UserPlus size={17} /> {t("add_friend")}</button>}
        {r === "sent" && <button type="button" className="btn" onClick={() => friend("cancel")}>{t("cancel_request")}</button>}
        {r === "incoming" && <><button type="button" className="btn" onClick={() => friend("accept")}><Check size={17} /> {t("accept")}</button><button type="button" className="btn ghost" onClick={() => friend("decline")}>{t("decline")}</button></>}
        {r === "blocked" && <button type="button" className="btn" onClick={() => act(api("/api/relations", { target: login, action: "unblock" }))}>{t("unblock")}</button>}
      </div>}
      {aw.length > 0 && <div className="awards">{aw.map((a) => <span key={a.id} title={`${a.name}: ${a.description}`}>{a.icon}<small>{a.name}</small></span>)}</div>}
      {p.groups.length > 0 && <div className="set"><h4>{t("mutual_groups")}</h4><div className="chips">{p.groups.map((g) => <button key={g.id} type="button" className="chip" onClick={() => { shut(); go("/beta/g/" + g.id); }}>{g.name}</button>)}</div></div>}
      {p.since > 0 && <p className="dim small">{t("since", { d: fullDate(p.since) })}</p>}
      {r !== "me" && <div className="row prof-bad">{r === "friend" && <button type="button" className="btn ghost small" onClick={async () => { if (await confirm(t("remove_friend_q", { name: p.name }), t("remove"))) void friend("remove"); }}><UserMinus size={15} /> {t("remove_friend")}</button>}{r !== "blocked" && <button type="button" className="btn ghost small bad" onClick={() => block(login, p.name)}><Ban size={15} /> {t("block")}</button>}{!p.bot && <button type="button" className="btn ghost small bad" onClick={() => openDialog({ kind: "report", login, name: p.name })}><Flag size={15} /> {t("report")}</button>}</div>}
    </div>
  );
}
