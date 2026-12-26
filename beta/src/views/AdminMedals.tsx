// Admin → Medals: make them, set what they're worth, give them to people, mint codes.
import { useEffect, useState, type FormEvent } from "react";
import { Copy, Plus, Trash2 } from "lucide-react";
import { act, fail, toast } from "../lib/store";
import { api } from "../lib/api";
import { t } from "../lib/i18n";
import { fullDate } from "../lib/format";
import { Field } from "../bencho/Field";
import { confirm, IconBtn, Sheet } from "../ui/ui";
import { SkRows } from "../ui/Skeleton";
import { Coin, medalName, medalText, tierName, type MedalT } from "../ui/Medal";
import { copy } from "./Message";
import { a } from "./admin-text";

type M = MedalT & { codes: { code: string; left: number; used: number; expires: number }[] };
const NEW: M = { id: 0, code: "", auto: false, name: "", icon: "🏆", color: "#f0b93a", description: "", tier: 4, owners: 0, codes: [] };
export function AdminMedals() {
  const [list, setList] = useState<M[] | null>(null), [open, setOpen] = useState<number | null>(null);
  const load = () => api<{ medals: M[] }>("/api/v2/admin/medals").then((r) => setList(r.medals), () => setList((l) => l || [])); useEffect(() => { void load(); }, []);
  const m = open === 0 ? NEW : list?.find((x) => x.id === open);
  if (!list) return <div className="page-body"><SkRows n={7} /></div>;
  return (
    <div className="page-body adm-med">
      <button type="button" className="btn primary" onClick={() => setOpen(0)}><Plus size={17} />{a("md_new")}</button>
      {[5, 4, 3, 2, 1].map((n) => { const l = list.filter((x) => x.tier === n); return l.length > 0 && <section key={n}><h4><em data-tier={n}>{tierName(n)}</em></h4><div className="md-inv">{l.map((x) => <button key={x.id} type="button" className="md-it" data-tier={n} onClick={() => setOpen(x.id)}><Coin m={x} size={52} /><b>{medalName(x)}</b><small>{medalText(x)}</small><small>{a("md_have", { n: x.owners })}{x.codes.length > 0 && " · " + a("md_codes_n", { n: x.codes.length })}</small></button>)}</div></section>; })}
      <Sheet open={!!m} onClose={() => setOpen(null)} title={m?.id ? medalName(m) : a("md_new")} wide>{m && <Edit key={m.id} m={m} load={load} go={setOpen} />}</Sheet>
    </div>
  );
}
function Edit({ m, load, go }: { m: M; load: () => Promise<void>; go: (id: number | null) => void }) {
  const [f, setF] = useState(m), [who, setWho] = useState(""), [uses, setUses] = useState("1"), [days, setDays] = useState("0"), [own, setOwn] = useState(""), url = "/api/v2/admin/medals", set = (p: Partial<M>) => setF((x) => ({ ...x, ...p }));
  const save = async (e: FormEvent) => { e.preventDefault(); let r: { id?: number }; try { r = await api(url + (m.id ? "/" + m.id : ""), { name: f.name, icon: f.icon, color: f.color, description: f.description, tier: f.tier }); } catch (x) { return fail(x); } toast({ kind: "ok", title: t("saved") }); await load(); if (!m.id) go(r.id || null); };
  const give = async (revoke: boolean) => { const r = await api<{ done: string[]; missing: string[] }>(`${url}/${m.id}/give`, { logins: who, revoke }).catch(() => null); if (!r) return toast({ kind: "error", title: t("e_server_error") }); toast({ kind: r.done.length ? "ok" : "error", title: a("md_done", { n: r.done.length }), body: r.missing.length ? a("md_missing", { l: r.missing.join(", ") }) : undefined }); setWho(r.missing.join(", ")); void load(); };
  const mint = async (e: FormEvent) => { e.preventDefault(); if (await act(api(`${url}/${m.id}/code`, { uses: Number(uses), days: Number(days), code: own }), a("md_code_ok"))) { setOwn(""); void load(); } };
  return (
    <div className="stack">
      <form className="stack" onSubmit={save}>
        <div className="md-edit"><Coin m={f} size={72} />{!m.auto && <span className="stack"><Field label={a("md_name")} value={f.name} maxLength={48} required onChange={(e) => set({ name: e.target.value })} /><Field label={a("md_desc")} value={f.description} maxLength={190} onChange={(e) => set({ description: e.target.value })} /></span>}</div>
        {!m.auto && <div className="row"><label className="row">{a("md_icon")}<input className="plain md-ic" value={f.icon} maxLength={16} onChange={(e) => set({ icon: e.target.value })} /></label><label className="row">{a("md_color")}<input type="color" value={f.color} onChange={(e) => set({ color: e.target.value })} /></label></div>}
        <div className="pills" role="radiogroup" aria-label={a("md_value")}>{[1, 2, 3, 4, 5].map((n) => <button key={n} type="button" role="radio" aria-checked={f.tier === n} onClick={() => set({ tier: n })}>{tierName(n)}</button>)}</div>
        <div className="row"><button className="btn primary" disabled={!m.auto && !f.name.trim()}>{t(m.id ? "save" : "create")}</button>{m.id > 0 && !m.auto && <button type="button" className="btn bad" onClick={async () => { if (await confirm(a("md_del_q", { name: m.name, n: m.owners }), t("del")) && await act(api(`${url}/${m.id}`, undefined, "DELETE"))) { go(null); void load(); } }}><Trash2 size={16} />{t("del")}</button>}</div>
      </form>
      {m.id > 0 && <><section><h4>{a("md_give")}</h4><form onSubmit={(e) => { e.preventDefault(); void give(false); }}><textarea className="plain" rows={2} value={who} placeholder={a("md_give_ph")} aria-label={a("md_give")} autoCapitalize="none" spellCheck={false} onChange={(e) => setWho(e.target.value)} /><div className="row"><button className="btn primary small" disabled={!who.trim()}>{a("md_give")}</button><button type="button" className="btn small" disabled={!who.trim()} onClick={() => give(true)}>{a("md_take")}</button></div></form></section>
        <section><h4>{a("md_codes")}</h4><form className="md-mint" onSubmit={mint}><label>{a("md_own")}<input className="plain" value={own} maxLength={32} placeholder={a("md_random")} autoCapitalize="characters" onChange={(e) => setOwn(e.target.value)} /></label><label>{a("md_uses")}<input className="plain" type="number" min={1} max={100000} value={uses} onChange={(e) => setUses(e.target.value)} /></label><label>{a("md_days")}<input className="plain" type="number" min={0} max={3650} value={days} onChange={(e) => setDays(e.target.value)} /></label><button className="btn small">{a("md_mint")}</button></form>
          {m.codes.map((c) => <div key={c.code} className="set-row"><span><b><code>{c.code}</code></b><small>{a("md_left", { n: c.left, u: c.used })}{c.expires ? " · " + a("md_until", { d: fullDate(c.expires) }) : ""}</small></span><span className="row"><IconBtn label={t("copy")} className="small" onClick={() => copy(c.code)}><Copy size={15} /></IconBtn><IconBtn label={t("del")} className="small" onClick={async () => { if (await act(api(`${url}/code/${c.code}`, undefined, "DELETE"))) void load(); }}><Trash2 size={15} /></IconBtn></span></div>)}</section></>}
    </div>
  );
}
