import { lazy, Suspense, useState, type FormEvent } from "react";
import { create } from "zustand";
import { Check, Search } from "lucide-react";
import { act, fail, forward, toast, useStore } from "../lib/store";
import { api } from "../lib/api";
import { go } from "../lib/router";
import { t as tr, useT, type Key } from "../lib/i18n";
import type { Msg, Room } from "../lib/types";
import { Field } from "../bencho/Field";
import { Avatar, Sheet, Spinner } from "../ui/ui";
import { useSorted } from "./Sidebar";
import type { SetProps } from "./Servers";
import { Profile } from "./Profile";
import { AgeForm } from "./Age";

const More = lazy(() => import("./Info").then((m) => ({ default: m.ChannelMore })));
const NewBot = lazy(() => import("./Bots").then((m) => ({ default: m.NewBot })));
const S = { new: lazy(() => import("./Servers").then((m) => ({ default: m.NewServer }))), set: lazy(() => import("./Servers").then((m) => ({ default: m.ServerSettings }))), invite: lazy(() => import("./Servers").then((m) => ({ default: m.ServerInvite }))), hook: lazy(() => import("./Servers").then((m) => ({ default: m.HookCard }))) };
type D = { kind: "server" } | ({ kind: "svset" } & SetProps) | { kind: "svinvite"; id: string } | { kind: "hook"; id: number; hook: number; name: string } | { kind: "create"; channel: boolean } | { kind: "forward"; id?: number; run?: (room: string) => Promise<unknown> } | { kind: "report"; login: string; name: string; room?: string; m?: Msg } | { kind: "profile"; login: string } | { kind: "add"; room: Room } | { kind: "bot" } | { kind: "chmore"; room: Room } | { kind: "age"; then: () => void };
const useD = create<{ d: D | null; keep: D | null }>(() => ({ d: null, keep: null }));
export const openDialog = (d: D) => useD.setState({ d, keep: d });
// Switching something to 18+ takes an adult: whoever never said how old they are is asked first.
export const asAdult = async (on: boolean, run: (asked: boolean) => unknown) => { const a = useStore.getState().me?.adult; if (!on || a) return void run(false); if (a === false) return toast({ kind: "error", title: tr("adult_young") }); openDialog({ kind: "age", then: () => void run(true) }); };
const shut = () => useD.setState({ d: null });
export function Dialogs() {
  const t = useT(), { d, keep: k } = useD(), title = !k ? "" : k.kind === "create" ? t(k.channel ? "new_channel" : "new_group") : k.kind === "forward" ? t("forward_to") : k.kind === "report" ? t("report_title", { name: k.name }) : k.kind === "add" ? t("add_people") : k.kind === "bot" ? t("new_bot") : k.kind === "chmore" ? k.room.name : k.kind === "age" ? t("adult_title") : k.kind === "server" ? t("sv_new") : k.kind === "svset" ? t("sv_settings") : k.kind === "svinvite" ? t("sv_invite") : k.kind === "hook" ? t("sv_tag") : t("profile");
  return <Sheet open={!!d} onClose={shut} title={title} wide={k?.kind === "svset"} className={k ? "dlg-" + k.kind : ""}>{k?.kind === "create" ? <Create channel={k.channel} /> : k?.kind === "forward" ? <Fwd id={k.id} run={k.run} /> : k?.kind === "report" ? <Report d={k} /> : k?.kind === "profile" ? <Profile key={k.login} login={k.login} shut={shut} /> : k?.kind === "add" ? <Add room={k.room} /> : k?.kind === "chmore" ? <Suspense fallback={<Spinner />}><More room={k.room} /></Suspense> : k?.kind === "age" ? <div className="stack"><p className="dim">{t("adult_ask_set")}</p><AgeForm no={shut} done={(ok) => { shut(); if (ok) k.then(); else toast({ kind: "error", title: t("adult_young") }); }} /></div> : k?.kind === "bot" ? <Suspense fallback={<Spinner />}><NewBot shut={shut} /></Suspense> : k ? <Suspense fallback={<Spinner />}>{k.kind === "server" ? <S.new shut={shut} /> : k.kind === "svset" ? <S.set key={k.id + k.tab + k.edit} {...k} shut={shut} /> : k.kind === "svinvite" ? <S.invite key={k.id} id={k.id} /> : k.kind === "hook" ? <S.hook key={k.id} msg={k.id} hook={k.hook} name={k.name} shut={shut} /> : null}</Suspense> : null}</Sheet>;
}

function Friends({ picked, set, skip }: { picked: string[]; set: (l: string[]) => void; skip?: string[] }) {
  const t = useT(), friends = useStore((s) => s.people.friends), [q, setQ] = useState(""), list = friends.filter((f) => !skip?.includes(f.login) && (f.name + " " + f.login).toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className="chooser">{friends.length > 6 && <label className="find-in"><Search size={16} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("search")} aria-label={t("search")} /></label>}
      <div className="choose">{list.length ? list.map((f) => { const on = picked.includes(f.login); return <button key={f.login} type="button" role="checkbox" aria-checked={on} className="person" onClick={() => set(on ? picked.filter((x) => x !== f.login) : [...picked, f.login])}><Avatar login={f.login} name={f.name} size={36} /><span><b>{f.name}</b><small>&lrm;@{f.login}</small></span><i className="tick">{on && <Check size={14} />}</i></button>; }) : <p className="dim">{t(friends.length ? (q ? "nothing_found" : "no_friends_to_add") : "no_friends")}</p>}</div>
    </div>
  );
}
function Create({ channel }: { channel: boolean }) {
  const t = useT(), [name, setName] = useState(""), [who, setWho] = useState<string[]>([]), [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => { e.preventDefault(); if (!name.trim() || busy) return; setBusy(true); try { const r = await api<{ id: number }>("/api/groups", { name: name.trim(), channel }); if (who.length) await act(api(`/api/groups/${r.id}/members`, { add: who }), t("invite_sent")); shut(); go("/app/g/" + r.id); } catch (x) { fail(x); } finally { setBusy(false); } };
  return <form onSubmit={submit}><Field label={t("group_name")} value={name} maxLength={64} required onChange={(e) => setName(e.target.value)} /><h4>{t("add_people")}</h4><Friends picked={who} set={setWho} /><div className="row end"><button type="button" className="btn ghost" onClick={shut}>{t("cancel")}</button><button className="btn primary" disabled={!name.trim() || busy}>{t("create")}</button></div></form>;
}
function Add({ room }: { room: Room }) {
  const t = useT(), [who, setWho] = useState<string[]>([]), [busy, setBusy] = useState(false);
  // Members propose, the owner approves; the owner invites directly.
  const go2 = async () => { setBusy(true); const ok = await act(room.can.manage ? api(`/api/groups/${room.id}/members`, { add: who }) : api(`/api/groups/${room.id}/suggest`, { target: who.join(",") }), t("invite_sent")); setBusy(false); if (ok) shut(); };
  return <><Friends picked={who} set={setWho} skip={room.members?.map((m) => m.login)} /><div className="row end"><button type="button" className="btn ghost" onClick={shut}>{t("cancel")}</button><button type="button" className="btn primary" disabled={!who.length || busy} onClick={go2}>{t("add_people")}</button></div></>;
}
function Fwd({ id, run }: { id?: number; run?: (room: string) => Promise<unknown> }) {
  const t = useT(), all = useSorted(), [q, setQ] = useState(""), [busy, setBusy] = useState(""), [done, setDone] = useState<string[]>([]), servers = useStore((s) => s.servers), f = q.trim().toLowerCase(), list = [...all.filter((c) => (c.kind !== "channel" || c.owner) && c.name.toLowerCase().includes(f)).map((c) => ({ room: c.room, name: c.name, sub: "", ava: { login: c.login, group: c.id, channel: c.kind === "channel", name: c.name } })),
    ...servers.flatMap((s) => s.channels.filter((c) => c.write && !c.voice && `${c.name} ${s.name}`.toLowerCase().includes(f)).map((c) => ({ room: c.room, name: "# " + c.name, sub: s.name, ava: { server: s.id, name: s.name } })))];
  const to = async (room: string) => { if (busy || done.includes(room)) return; setBusy(room); if (run ? await run(room) : await forward(room, id!)) { setDone((d) => [...d, room]); toast({ kind: "ok", title: t("forwarded_ok") }); } setBusy(""); };
  return <div className="chooser"><label className="find-in"><Search size={16} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("search")} aria-label={t("search")} /></label><div className="choose">{list.length ? list.map((c) => <button key={c.room} type="button" className="person" aria-disabled={!!busy || done.includes(c.room)} onClick={() => to(c.room)}><Avatar {...c.ava} size={36} /><span><b>{c.name}</b>{c.sub && <small>{c.sub}</small>}</span>{busy === c.room ? <Spinner /> : done.includes(c.room) && <Check size={17} />}</button>) : <p className="dim">{t("nothing_found")}</p>}</div></div>;
}
export const REASONS = ["harassment", "hate", "threats", "nsfw", "spam", "doxxing", "illegal", "impersonation", "selfharm", "other"];
function Report({ d }: { d: Extract<D, { kind: "report" }> }) {
  const t = useT(), [reason, setReason] = useState(""), [text, setText] = useState("");
  const submit = async (e: FormEvent) => { e.preventDefault(); if (reason && await act(api("/api/report", { target: d.login, reason, description: text, room: d.room, messageId: d.m?.id, msgPreview: d.m && d.m.type !== "e2e" ? d.m.text.slice(0, 200) : "" }), t("report_sent"))) shut(); };
  return <form onSubmit={submit}><div className="radios" role="radiogroup" aria-label={t("report")}>{REASONS.map((r) => <label key={r}><input type="radio" name="reason" value={r} checked={reason === r} onChange={() => setReason(r)} /><span>{t(("r_" + r) as Key)}</span></label>)}</div><textarea className="plain" rows={3} maxLength={1000} value={text} placeholder={t("report_ph")} aria-label={t("report_ph")} onChange={(e) => setText(e.target.value)} /><div className="row end"><button type="button" className="btn ghost" onClick={shut}>{t("cancel")}</button><button className="btn danger" disabled={!reason}>{t("report")}</button></div></form>;
}
