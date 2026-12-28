// The small windows of a server: making one, asking people in, naming a heading, and the card of a webhook bot.
// Its settings are a window of their own (ServerSettings.tsx).
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Camera, Check, Copy, Hash, Link2, Pencil, Search, VenetianMask } from "lucide-react";
import { act, fail, loadServers, useStore } from "../lib/store";
import { api, ApiError } from "../lib/api";
import { go } from "../lib/router";
import { plural, t as tr, useT } from "../lib/i18n";
import { fullDate } from "../lib/format";
import { catName, setPersona, hue } from "../lib/servers";
import type { Cat, Person } from "../lib/types";
import { Field } from "../bencho/Field";
import { Avatar, IconBtn } from "../ui/ui";
import { SkRows } from "../ui/Skeleton";
import { cropped, pickImage } from "../ui/image";
import { copy } from "./Message";
import { openDialog } from "./Dialogs";
import { Banner } from "./ServerList";

export const picture = async (w = 384, h = w) => { const f = await pickImage(); if (!f) return null; try { return await cropped(f, w, h); } catch { fail(new ApiError("bad_image", 0, null)); return null; } };
export function Photo({ src, children, onPick }: { src?: string; children: ReactNode; onPick: (x: string) => void }) { const t = useT(); return <button type="button" className="ava-edit" aria-label={t("change_photo")} onClick={() => void picture().then((x) => x && onPick(x))}>{src ? <span className="ava" style={{ "--s": "72px" } as React.CSSProperties}><img src={src} alt="" /></span> : children}<i><Camera size={20} /></i></button>; }

// ---------- a new server ----------
export function NewServer({ shut }: { shut: () => void }) {
  const t = useT(), [name, setName] = useState(""), [pic, setPic] = useState(""), [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); if (busy || !name.trim()) return; setBusy(true);
    try { const r = await api<{ id: string }>("/api/v2/servers", { name: name.trim(), avatar: pic || undefined, text: t("sv_def_text"), voice: t("sv_def_voice"), everyone: t("sv_everyone") }); loadServers(); shut(); go("/app/s/" + r.id); } catch (x) { fail(x); } setBusy(false);
  };
  return <form className="stack" onSubmit={submit}><p className="dim">{t("sv_new_d")}</p><div className="sv-top"><Photo src={pic} onPick={setPic}><Avatar name={name || "+"} size={72} /></Photo><Field label={t("sv_name")} value={name} maxLength={64} required onChange={(e) => setName(e.target.value)} /></div><div className="row end"><button type="button" className="btn ghost" onClick={shut}>{t("cancel")}</button><button className="btn primary" disabled={busy || !name.trim()}>{t("create")}</button></div></form>;
}

// ---------- a heading above channels ----------
export function CatEdit({ id, cat, shut }: { id: string; cat?: Cat; shut: () => void }) {
  const t = useT(), [name, setName] = useState(cat ? catName(cat) : ""), [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => { e.preventDefault(); if (busy || !name.trim()) return; setBusy(true); const ok = await act(api(`/api/v2/servers/${id}/cats${cat ? "/" + cat.id : ""}`, { name })); setBusy(false); if (ok) { loadServers(); shut(); } };
  return <form className="stack" onSubmit={submit}><Field label={t("sv_cat_name")} value={name} maxLength={48} required onChange={(e) => setName(e.target.value)} /><div className="row end"><button type="button" className="btn ghost" onClick={shut}>{t("cancel")}</button><button className="btn primary" disabled={busy || !name.trim()}>{t(cat ? "save" : "create")}</button></div></form>;
}

// ---------- asking people in: by name, or with a link ----------
export function ServerInvite({ id }: { id: string }) {
  const t = useT(), name = useStore((s) => s.servers.find((x) => x.id === id)?.name || ""), friends = useStore((s) => s.people.friends), me = useStore((s) => s.me!.login);
  const [q, setQ] = useState(""), [found, setFound] = useState<Person[] | null>(null), [inside, setInside] = useState<Set<string>>(new Set()), [asked, setAsked] = useState<string[]>([]), [busy, setBusy] = useState("");
  useEffect(() => { api<{ members: { login: string }[] }>("/api/v2/servers/" + id).then((r) => setInside(new Set(r.members.map((m) => m.login))), () => {}); api<{ logins: string[] }>(`/api/v2/servers/${id}/asks`).then((r) => setAsked(r.logins), () => {}); }, [id]);
  const x = q.trim().replace(/^@/, "").toLowerCase();
  useEffect(() => { setFound(null); if (x.length < 2) return; let on = true; const i = setTimeout(() => api<{ users: Person[] }>("/api/users/search?q=" + encodeURIComponent(x)).then((r) => on && setFound(r.users), () => on && setFound([])), 180); return () => { on = false; clearTimeout(i); }; }, [x]);
  const list = useMemo(() => { const mine = friends.filter((f) => (f.name + " " + f.login).toLowerCase().includes(x)), had = new Set(mine.map((f) => f.login)); return [...mine, ...(found || []).filter((f) => !had.has(f.login))].filter((f) => !f.bot && f.login !== me); }, [friends, found, x, me]);
  const ask = async (l: string) => { setBusy(l); if (await act(api(`/api/v2/servers/${id}/asks`, { login: l }))) setAsked((a) => [...a, l]); setBusy(""); };
  return (
    <div className="stack">
      <label className="find-in"><Search size={16} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("sv_ask_find")} aria-label={t("sv_ask_find")} autoCapitalize="none" autoComplete="off" spellCheck={false} /></label>
      <div className="choose sv-asks">{list.map((p) => <div key={p.login} className="person"><Avatar login={p.login} name={p.name} size={38} /><span><b>{p.name}</b><small>&lrm;@{p.login}</small></span>{inside.has(p.login) ? <small className="dim">{t("sv_ask_in")}</small> : asked.includes(p.login) ? <span className="sv-sent"><Check size={15} />{t("sv_ask_sent")}</span> : <button type="button" className="btn small primary" disabled={busy === p.login} onClick={() => void ask(p.login)}>{t("sv_ask")}</button>}</div>)}
        {!list.length && (x.length > 1 && !found ? <SkRows n={3} size={38} /> : <p className="dim">{t(x ? (x.length < 2 ? "search_min" : "nothing_found") : "sv_ask_none")}</p>)}</div>
      <Link id={id} name={name} />
    </div>
  );
}
function Link({ id, name }: { id: string; name: string }) {
  const t = useT(), [days, setDays] = useState(7), [max, setMax] = useState(0), [link, setLink] = useState(""), [busy, setBusy] = useState(false);
  const make = async () => { setBusy(true); try { setLink((await api<{ link: string }>(`/api/v2/servers/${id}/invites`, { days, max })).link); } catch (e) { fail(e); } setBusy(false); };
  return (
    <div className="set sv-link"><h4>{t("sv_by_link")}</h4><p className="dim small">{t("sv_inv_d", { name })}</p>
      <label className="set-row"><span><b>{t("sv_inv_days")}</b></span><select value={days} onChange={(e) => { setDays(Number(e.target.value)); setLink(""); }}>{[1, 7, 30, 0].map((n) => <option key={n} value={n}>{n ? plural(n, "days_one", "days_few", "days_many") : t("sv_forever")}</option>)}</select></label>
      <label className="set-row"><span><b>{t("sv_inv_max")}</b></span><select value={max} onChange={(e) => { setMax(Number(e.target.value)); setLink(""); }}>{[0, 1, 5, 10, 50, 100].map((n) => <option key={n} value={n}>{n || t("sv_nolimit")}</option>)}</select></label>
      {link ? <div className="link-box"><code>{link}</code><IconBtn label={t("copy")} onClick={() => copy(link)}><Copy size={17} /></IconBtn><small className="dim">{t("link_note")}</small></div> : <button type="button" className="btn small" disabled={busy} onClick={make}><Link2 size={16} />{t("new_link")}</button>}
    </div>
  );
}

// ---------- the card of a webhook bot ----------
// Instead of a profile. It is about the bot only: who typed a message as it is told to nobody.
type CardT = { id: number; name: string; about: string; server: string; serverId: string; banner: boolean; channel: string; since: number; gone: boolean; boss: boolean; speak: boolean };
export function HookCard({ msg, hook, name, shut }: { msg: number; hook: number; name: string; shut: () => void }) {
  const t = useT(), [c, setC] = useState<CardT | null>(null), room = useStore((s) => s.room);
  useEffect(() => { let on = true; api<CardT>("/api/v2/hook-card?m=" + msg).then((x) => on && setC(x), () => {}); return () => { on = false; }; }, [msg]);
  const edit = () => { shut(); openDialog({ kind: "svset", id: c!.serverId, tab: "hooks", edit: String(hook) }); }, as = () => { setPersona(room, hook); shut(); };
  return (
    <div className="hook-card"><span className="hook-ban" style={{ "--h": hue(name) } as React.CSSProperties}>{c?.banner && <Banner id={c.serverId} still />}</span>
      <Avatar hook={hook} name={name} size={104} /><h3>{name}</h3><em className="tag big"><VenetianMask size={14} />{t("sv_tag")}</em>
      {c?.about && <p>{c.about}</p>}{c?.gone && <p className="dim">{t("sv_card_gone")}</p>}
      {c && !c.gone && <dl className="hook-facts"><div><dt>{t("server")}</dt><dd>{c.server}</dd></div><div><dt>{t("sv_hook_ch")}</dt><dd><Hash size={14} />{c.channel}</dd></div>{c.since > 0 && <div><dt>{t("sv_since")}</dt><dd>{fullDate(c.since)}</dd></div>}</dl>}
      {c && !c.gone && (c.speak || c.boss) && <div className="row">{c.speak && <button type="button" className="btn primary" onClick={as}><VenetianMask size={17} />{t("sv_hand_go", { name: c.name })}</button>}{c.boss && <button type="button" className="btn" onClick={edit}><Pencil size={16} />{tr("bt_edit")}</button>}</div>}
    </div>
  );
}
