// Settings → Medals: what you have, which ones people see on your profile, codes, and what's ahead.
import { useEffect, useState, type FormEvent } from "react";
import { motion } from "framer-motion";
import { Eye, Sparkles } from "lucide-react";
import { fail, toast } from "../lib/store";
import { api } from "../lib/api";
import { useT } from "../lib/i18n";
import { fullDate } from "../lib/format";
import { SkCards } from "../ui/Skeleton";
import { Coin, medalName, medalText, owned, tierName, type MedalT } from "../ui/Medal";
import { Card } from "./Settings";

type Mine = { all: MedalT[]; shown: number[]; chosen: boolean }; type Full = Mine & { max: number; locked: (MedalT & { have: number; need: number })[]; special: number };
let keep: Full | null = null;
export function Medals() {
  const t = useT(), [d, setD] = useState<Full | null>(keep), [code, setCode] = useState(""), [busy, setBusy] = useState(false);
  const put = (x: Partial<Full>) => setD((o) => (keep = { ...(o || keep)!, ...x }));
  useEffect(() => { const load = () => void api<Full>("/api/v2/medals").then((x) => { keep = x; setD(x); }, fail); load(); addEventListener("dialog-medal", load); return () => removeEventListener("dialog-medal", load); }, []);
  if (!d) return <SkCards n={6} h={150} />;
  const top = d.shown.map((id) => d.all.find((m) => m.id === id)).filter((m) => !!m);
  const save = async (ids: number[] | null) => { const was = d; if (ids) put({ shown: ids, chosen: true }); try { put(await api<Mine>("/api/v2/medals/show", { ids })); } catch (e) { put(was); fail(e); } };
  const flip = (m: MedalT) => { if (d.shown.includes(m.id)) return void save(d.shown.filter((x) => x !== m.id)); if (d.shown.length >= d.max) return toast({ kind: "error", title: t("md_full", { n: d.max }) }); void save([...d.shown, m.id]); };
  const redeem = async (e: FormEvent) => {
    e.preventDefault(); if (!code.trim() || busy) return; setBusy(true);
    try { const r = await api<{ medal: MedalT }>("/api/v2/medals/redeem", { code }); setCode(""); toast({ kind: "ok", title: `${r.medal.icon} ${t("md_got", { name: medalName(r.medal) })}`, body: medalText(r.medal) }); const x = await api<Full>("/api/v2/medals"); keep = x; setD(x); }
    catch (x) { fail(x); } setBusy(false);
  };
  return (
    <>
      <Card title={t("md_shown")}>
        {top.length ? <><div className="md-top">{top.map((m, i) => <motion.button layout="position" key={m.id} type="button" aria-pressed={!i} title={medalName(m)} transition={{ type: "spring", stiffness: 500, damping: 36 }} onClick={() => { if (i) void save([m.id, ...d.shown.filter((x) => x !== m.id)]); }}><Coin m={m} size={i ? 46 : 62} /><small>{medalName(m)}</small></motion.button>)}</div><p className="dim small">{t("md_shown_d")}</p></> : <p className="dim">{t("md_none")}</p>}
        {d.chosen && d.all.length > 0 && <div><button type="button" className="btn small" onClick={() => save(null)}><Sparkles size={15} />{t("md_auto")}</button></div>}
      </Card>
      {d.all.length > 0 && <Card title={t("md_inv")}><p className="dim small">{t("md_inv_d", { n: d.max })}</p>
        <div className="md-inv">{d.all.map((m) => { const on = d.shown.includes(m.id); return (
          <button key={m.id} type="button" className="md-it" data-tier={m.tier} aria-pressed={on} title={m.at ? t("md_at", { d: fullDate(m.at) }) : undefined} aria-label={t(on ? "md_hide" : "md_show", { name: medalName(m) })} onClick={() => flip(m)}>
            {on && <i className="md-eye"><Eye size={14} /></i>}<Coin m={m} size={58} /><b>{medalName(m)}</b><em data-tier={m.tier}>{tierName(m.tier)}</em><small>{medalText(m)}</small><small>{owned(m.owners)}</small>
          </button>); })}</div></Card>}
      <Card title={t("md_code")}><form className="md-code" onSubmit={redeem}><input className="plain" value={code} maxLength={40} placeholder={t("md_code_ph")} aria-label={t("md_code_ph")} autoComplete="off" autoCapitalize="characters" spellCheck={false} onChange={(e) => setCode(e.target.value)} /><button className="btn primary" disabled={!code.trim() || busy}>{t("md_redeem")}</button></form></Card>
      {(d.locked.length > 0 || d.special > 0) && <Card title={t("md_locked")}>{d.locked.map((m) => <div key={m.id} className="md-lock"><Coin m={m} size={42} off /><span><b>{medalName(m)}<em data-tier={m.tier}>{tierName(m.tier)}</em></b><small>{medalText(m)}</small><i className="md-bar"><motion.i initial={{ width: 0 }} animate={{ width: (m.have / m.need) * 100 + "%" }} transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }} /></i></span><small>{m.have} / {m.need}</small></div>)}{d.special > 0 && <p className="dim small">{t("md_special", { n: d.special })}</p>}</Card>}
    </>
  );
}
