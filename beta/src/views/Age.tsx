// 18+ channels, servers and groups. Nobody gets in without saying once when they were born (the server keeps the date and
// the rules), and adults are warned before they look: once for every place, until the tab is closed.
import { useState, type FormEvent } from "react";
import { ShieldAlert } from "lucide-react";
import { fail, loadServers, refresh, reload, toast, useStore } from "../lib/store";
import { api } from "../lib/api";
import { back, go } from "../lib/router";
import { useT } from "../lib/i18n";
import { Empty } from "../ui/ui";

const KEY = "dialog_adult_ok", seen = (): string[] => { try { return JSON.parse(sessionStorage.getItem(KEY) || "[]"); } catch { return []; } };
export const adultOk = (room: string) => seen().includes(room);
export const leave = () => (history.length > 1 ? back() : go("/app", { replace: true }));

export function AgeForm({ done, no }: { done: (adult: boolean) => void; no: () => void }) {
  const t = useT(), [born, setBorn] = useState(""), [busy, setBusy] = useState(false), today = new Date().toISOString().slice(0, 10);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); if (busy || !born) return; setBusy(true);
    try { const { adult } = await api<{ adult: boolean }>("/api/v2/age", { born }); useStore.setState((s) => ({ me: s.me && { ...s.me, adult } })); loadServers(); refresh(); done(adult); } catch (x) { fail(x); } setBusy(false);
  };
  return <form className="age" onSubmit={submit}><label className="field-date"><span>{t("adult_born")}</span><input type="date" required min="1900-01-01" max={today} value={born} onChange={(e) => setBorn(e.target.value)} /></label><small className="dim">{t("adult_born_d")}</small><div className="row"><button type="button" className="btn" onClick={no}>{t("no")}</button><button className="btn primary" disabled={busy || !born}>{t("adult_go")}</button></div></form>;
}
// Instead of a chat that needs an answer first.
export function AgeWall({ name, young }: { name: string; young: boolean }) {
  const t = useT(), adult = useStore((s) => s.me?.adult);
  return young || adult === false ? <Empty icon={<ShieldAlert size={28} />} title={t("adult_young")} sub={t("adult_young_d")}><button type="button" className="btn" onClick={leave}>{t("back")}</button></Empty>
    : <Empty icon={<ShieldAlert size={28} />} title={t("adult_title")} sub={name ? t("adult_ask", { name }) : t("adult_ask_ch")}><AgeForm done={(ok) => { if (!ok) toast({ kind: "error", title: t("adult_young"), body: t("adult_young_d") }); reload(); }} no={leave} /></Empty>;
}
export function Warning({ room, name, ok }: { room: string; name: string; ok: () => void }) {
  const t = useT();
  return <Empty icon={<ShieldAlert size={28} />} title={t("adult_title")} sub={t("adult_warn", { name })}><div className="row"><button type="button" className="btn" onClick={leave}>{t("no")}</button><button type="button" className="btn primary" data-autofocus onClick={() => { sessionStorage.setItem(KEY, JSON.stringify([...seen(), room])); ok(); }}>{t("adult_yes")}</button></div></Empty>;
}
