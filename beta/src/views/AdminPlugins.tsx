// Plugins people sent in. Nothing reaches the workshop before somebody here has read it, tried it and said yes; a published one
// can be taken down again, and then stops on every device.
import { useEffect, useState } from "react";
import { Check, Puzzle, RotateCcw, ShieldAlert, X } from "lucide-react";
import { act, toast } from "../lib/store";
import { api } from "../lib/api";
import { t, useT, type Key } from "../lib/i18n";
import { exact, size, when } from "../lib/format";
import { levelOf, type Odd, type Perm, type PFiles } from "../../../plugin-rules.js";
import { Avatar, cx, Spinner } from "../ui/ui";
import { engine } from "../plugins/start";
import { guard } from "../plugins/hooks";
import { Find, Pill, Seg, Split, useList } from "./Admin";
import { openDialog } from "./Dialogs";
import { Log, Try } from "./PluginEdit";
import { Heavy, Rights, Tags, type Version } from "./Plugins";
import { a, type AK } from "./admin-text";

type One = Omit<Version, "id" | "vid"> & { id: number; plugin: number };   // id: the version, as everywhere in these lists
type Full = { plugin: Version & { vid: number }; files: PFiles; odd: Odd[]; before: { v: number; perms: Perm[]; hosts: string[]; ports: number[]; files: PFiles | null } | null };
const FILES = [["main", "main.js"], ["style", "style.css"], ["panel", "panel.html"]] as const;
export function AdminPlugins() {
  const [status, setStatus] = useState("pending"), [q, setQ] = useState(""), l = useList<any>("/api/v2/admin/plugins", { status, q: q.trim() }, (x, s) => [x.name, x.owner, x.ownerName].some((y) => y?.toLowerCase().includes(s))), c = l.page?.counts || {}, page = l.page && { ...l.page, items: l.page.items.map((x: any): One => ({ ...x, id: x.vid, plugin: x.id })) };
  useEffect(guard, []);
  return (
    <div className="adm-body plg-safe">
      <div className="adm-bar"><Find q={q} set={setQ} ph={a("find_plugins")} busy={l.busy} /><Seg label={a("status")} at={status} set={setStatus} tabs={(["pending", "live", "declined", "removed"] as const).map((k) => ({ key: k, label: a(("p_" + k) as AK), n: c[k] }))} /></div>
      <Split<One> page={page} busy={l.busy} more={() => l.load(true)} title={(x) => x.name} row={(x) => <><img className="adm-plug" src={x.shots[0]} alt="" loading="lazy" /><span className="adm-tx"><span><b>{x.name}</b><time>{when(x.at)}</time></span><span><Pill s={x.level === 3 ? "hot" : ""}>{t(("pl_w" + x.level) as Key)}</Pill><small>{x.ownerName} · {x.v > 1 ? a("p_update", { n: x.v }) : a("p_new")}</small></span></span></>} detail={(x, done) => <View key={x.id} vid={x.id} status={status} done={() => { done(); void l.load(); l.patch(x.id, null); }} />} />
    </div>
  );
}
function View({ vid, status, done }: { vid: number; status: string; done: () => void }) {
  const tr = useT(), [d, setD] = useState<Full | null>(null), [file, setFile] = useState<keyof PFiles>("main"), [diff, setDiff] = useState(false), [no, setNo] = useState(false), [note, setNote] = useState(""), [busy, setBusy] = useState(false), [at, setAt] = useState(0);
  useEffect(() => { let on = true; api<Full>("/api/v2/admin/plugins/" + vid).then((r) => { if (on) { setD(r); setFile(r.files.main ? "main" : "style"); } }, () => on && toast({ kind: "error", title: a("p_gone") })); return () => { on = false; }; }, [vid]);
  if (!d) return <Spinner />; const p = d.plugin, was = d.before;
  const decide = async (url: string, body: object) => { setBusy(true); if (await act(api(url, body), tr("saved"))) done(); setBusy(false); };
  const goTo = (o: Odd) => { setDiff(false); setFile(o.file); setTimeout(() => { const el = document.querySelector(`.adm-code [data-n="${o.line}"]`); el?.scrollIntoView({ block: "center" }); el?.classList.add("hit"); setTimeout(() => el?.classList.remove("hit"), 1600); }, 60); };
  return (
    <div className="adm-view">
      <button type="button" className="adm-who" onClick={() => openDialog({ kind: "profile", login: p.owner })}><Avatar login={p.owner} name={p.ownerName} size={44} /><span><b>{p.name}</b><small>{p.ownerName} &lrm;@{p.owner} · {tr("version", { v: p.v })} · {exact(p.at)}</small></span></button>
      <div className="pl-pics small"><button type="button" className="pl-big" onClick={() => setAt((at + 1) % p.shots.length)} aria-label={tr("photo")}><img src={p.shots[at]} alt="" /></button><div>{p.shots.map((s, i) => <button key={s} type="button" aria-label={`${tr("photo")} ${i + 1}`} aria-pressed={i === at} onClick={() => setAt(i)}><img src={s} alt="" /></button>)}</div></div>
      <section><Tags tags={p.tags} /><p className="pre">{p.about}</p>{p.news && <><h4>{tr("pl_news")}</h4><p className="pre">{p.news}</p></>}</section>
      <section><h4>{tr("pl_does")}</h4><p className="row"><Heavy level={p.level} bytes={p.size} big /><span className="dim small">{tr(p.mobile ? "pl_both" : "pl_pc")}</span></p><Rights perms={p.perms} hosts={p.hosts} ports={p.ports} fresh={was ? (x) => !was.perms.includes(x) : undefined} /></section>
      <section><h4>{a("p_odd")}</h4>{d.odd.length ? <ul className="adm-odd">{d.odd.map((o, i) => <li key={i}><button type="button" onClick={() => goTo(o)}><ShieldAlert size={15} /><span>{a(("odd_" + o.what) as AK)}</span><small dir="ltr">{FILES.find((f) => f[0] === o.file)![1]}:{o.line}</small></button></li>)}</ul> : <p className="dim">{a("p_odd_no")}</p>}</section>
      <section><div className="pl-files"><div role="tablist">{FILES.filter(([k]) => d.files[k] || was?.files?.[k]).map(([k, n]) => <button key={k} type="button" role="tab" aria-selected={file === k} dir="ltr" onClick={() => setFile(k)}>{n} <small>{size(new Blob([d.files[k]]).size)}</small></button>)}</div>{was?.files && <label className="tray-raw"><input type="checkbox" checked={diff} onChange={(e) => setDiff(e.target.checked)} /> {a("p_diff", { n: was.v })}</label>}</div>
        {diff && was?.files ? <Diff a={was.files[file] || ""} b={d.files[file]} /> : <pre className="adm-code" dir="ltr">{d.files[file].split("\n").map((l, i) => <span key={i} data-n={i + 1}>{l || " "}</span>)}</pre>}
        <div className="row"><Try can run={async () => { const at = location.pathname; (await engine()).tryOut({ name: p.name, perms: p.perms, hosts: p.hosts, ports: p.ports, files: d.files, size: p.size, level: levelOf(p.perms) }, at); }} /><small className="dim">{a("p_try_d")}</small></div><Log /></section>
      {status === "pending" ? <section><h4>{a("decide")}</h4>{no ? <Why note={note} set={setNote} busy={busy} yes={a("p_no")} go={() => void decide("/api/v2/admin/plugins/" + vid, { ok: false, note })} back={() => setNo(false)} /> : <div className="row"><button type="button" className="btn primary" disabled={busy} onClick={() => void decide("/api/v2/admin/plugins/" + vid, { ok: true })}><Check size={17} />{a("p_yes")}</button><button type="button" className="btn bad" disabled={busy} onClick={() => setNo(true)}><X size={17} />{a("p_no")}</button></div>}</section>
        : status === "live" ? <section><h4>{a("p_live")}</h4>{no ? <Why note={note} set={setNote} busy={busy} yes={a("p_down")} go={() => void decide(`/api/v2/admin/plugins/${p.id}/remove`, { on: true, note })} back={() => setNo(false)} /> : <button type="button" className="btn bad" onClick={() => setNo(true)}><X size={17} />{a("p_down")}</button>}</section>
        : <section>{p.note && <p className="note pre">{p.note}</p>}{status === "removed" && <button type="button" className="btn" disabled={busy} onClick={() => void decide(`/api/v2/admin/plugins/${p.id}/remove`, { on: false })}><RotateCcw size={16} />{a("p_up")}</button>}</section>}
    </div>
  );
}
function Why({ note, set, busy, yes, go, back }: { note: string; set: (s: string) => void; busy: boolean; yes: string; go: () => void; back: () => void }) { return <div className="stack"><textarea className="plain" rows={3} autoFocus maxLength={1000} value={note} placeholder={a("p_why")} aria-label={a("p_why")} onChange={(e) => set(e.target.value)} /><div className="row"><button type="button" className="btn danger small" disabled={busy || note.trim().length < 3} onClick={go}>{yes}</button><button type="button" className="btn ghost small" onClick={back}>{t("cancel")}</button></div></div>; }
// Line by line: what an update took out and put in. The same start and end are cut off first; what is left is compared in full
// up to 1500 lines a side, and beyond that shown as "all of it".
function Diff({ a: x, b: y }: { a: string; b: string }) {
  const A = x.split("\n"), B = y.split("\n"); let s = 0, e = 0; while (s < A.length && s < B.length && A[s] === B[s]) s++; while (e < A.length - s && e < B.length - s && A[A.length - 1 - e] === B[B.length - 1 - e]) e++;
  const m = A.slice(s, A.length - e), n = B.slice(s, B.length - e), out: [string, string, number][] = B.slice(Math.max(0, s - 3), s).map((l, i) => [" ", l, Math.max(0, s - 3) + i + 1]);
  if (m.length > 1500 || n.length > 1500) { m.forEach((l) => out.push(["-", l, 0])); n.forEach((l, i) => out.push(["+", l, s + i + 1])); }
  else { const T = Array.from({ length: m.length + 1 }, () => new Uint16Array(n.length + 1)); for (let i = m.length - 1; i >= 0; i--) for (let j = n.length - 1; j >= 0; j--) T[i][j] = m[i] === n[j] ? T[i + 1][j + 1] + 1 : Math.max(T[i + 1][j], T[i][j + 1]); let i = 0, j = 0; while (i < m.length || j < n.length) { if (i < m.length && j < n.length && m[i] === n[j]) { out.push([" ", n[j], s + j + 1]); i++; j++; } else if (i < m.length && (j >= n.length || T[i + 1][j] >= T[i][j + 1])) out.push(["-", m[i++], 0]); else { out.push(["+", n[j], s + j + 1]); j++; } } }
  B.slice(B.length - e, B.length - e + 3).forEach((l, i) => out.push([" ", l, B.length - e + i + 1]));
  return m.length || n.length ? <pre className="adm-code" dir="ltr">{out.map(([k, l, i], q) => <span key={q} data-n={i || ""} className={cx(k === "+" && "add", k === "-" && "cut")}>{l || " "}</span>)}</pre> : <p className="dim"><Puzzle size={15} /> {a("p_same")}</p>;
}
