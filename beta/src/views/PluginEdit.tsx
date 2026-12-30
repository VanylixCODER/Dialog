// Writing a plugin and sending it in: what people read about it, its files, what it may do (found in the code by itself), and
// a way to try it at once. Everything typed is kept on this device until it's sent (IndexedDB, next to the installed ones).
import { useEffect, useMemo, useRef, useState } from "react";
import { Check, FileUp, ImagePlus, LayoutTemplate, Play, SendHorizontal, Square, Star, X } from "lucide-react";
import { fail, toast, useStore } from "../lib/store";
import { api, ApiError, upload } from "../lib/api";
import { go } from "../lib/router";
import { desktop } from "../lib/native";
import { errText, useT, type Key } from "../lib/i18n";
import { clock, size } from "../lib/format";
import { checkPlugin, cleanHosts, cleanPorts, DESK_ONLY, hostsIn, LIMITS, levelOf, mobileOk, PERMS, portsIn, TAGS, usesOf, type Perm, type PFiles, type PTag } from "../../../plugin-rules.js";
import { confirm, cx, IconBtn, openMenu, Spinner } from "../ui/ui";
import { Field } from "../bencho/Field";
import { engine } from "../plugins/start";
import { getDraft, setDraft, useInstalled } from "../plugins/store";
import { EXAMPLES } from "../plugins/examples";
import { Heavy, PERM_IC, Rights, SetForm, type Version } from "./Plugins";

type Shot = string | Blob;   // already on the server, or picked here
type D = { name: string; about: string; news: string; tags: PTag[]; files: PFiles; extra: Perm[]; hosts: string; ports: string; shots: Shot[]; v: number };
const NONE: D = { name: "", about: "", news: "", tags: [], files: { main: "", style: "", panel: "" }, extra: [], hosts: "", ports: "", shots: [], v: 0 };
const FILES = [["main", "main.js", ".js,.mjs,.txt"], ["style", "style.css", ".css,.txt"], ["panel", "panel.html", ".html,.htm,.txt"]] as const;

export function PluginEdit({ id }: { id: number }) {
  const t = useT(), me = useStore((s) => s.me!.login), key = `~draft/${me}/${id || "new"}`, [d, setD] = useState<D | null>(null), [file, setFile] = useState<keyof PFiles>("main"), [busy, setBusy] = useState(false), [err, setErr] = useState(""), pick = useRef<HTMLInputElement>(null), pics = useRef<HTMLInputElement>(null), area = useRef<HTMLTextAreaElement>(null), dirty = useRef(false), last = useRef<D | null>(null); last.current = d;
  useEffect(() => { let on = true; void (async () => {
    const kept = await getDraft<D>(key).catch(() => undefined); if (!id) return void (on && setD(kept || NONE));
    try { const r = await api<{ plugin: Version; files: PFiles }>(`/api/v2/plugins/${id}/source`), p = r.plugin, own: D = { name: p.name, about: p.about, news: p.status === "live" ? "" : p.news || "", tags: p.tags, files: r.files || NONE.files, extra: p.perms.filter((x) => !usesOf(r.files).includes(x)), hosts: p.hosts.join(" "), ports: p.ports.join(" "), shots: p.shots, v: p.v }; if (on) setD(kept && kept.v === p.v ? kept : own); }
    catch (e) { if (kept && !(e instanceof ApiError && e.status === 404)) { if (on) setD(kept); } else { fail(e); go("/app/plugins/mine", { replace: true }); } }
  })(); return () => { on = false; }; }, [key]);
  useEffect(() => { if (!d || !dirty.current) return; const i = setTimeout(() => void setDraft(key, d).catch(() => {}), 500); return () => clearTimeout(i); }, [d]);
  useEffect(() => () => { if (dirty.current && last.current) void setDraft(key, last.current).catch(() => {}); }, [key]);   // left within that half second
  if (!d) return <div className="page-body"><Spinner /></div>;
  const put = (p: Partial<D>) => { dirty.current = true; setErr(""); setD((x) => ({ ...x!, ...p })); }, code = (k: keyof PFiles, v: string) => put({ files: { ...d.files, [k]: v } });
  const found = usesOf(d.files), perms = (Object.keys(PERMS) as Perm[]).filter((p) => found.includes(p) || d.extra.includes(p)), hosts = cleanHosts([...hostsIn(d.files), ...d.hosts.split(/[\s,]+/)]), ports = cleanPorts([...portsIn(d.files), ...d.ports.split(/[\s,]+/).filter(Boolean)]), bytes = (["main", "style", "panel"] as const).reduce((a, k) => a + new Blob([d.files[k]]).size, 0), body = { name: d.name, about: d.about, news: d.news, tags: d.tags, files: d.files, perms, hosts, ports };
  const look = checkPlugin(body);
  const open = async (l: FileList | null) => { const f = l?.[0]; if (!f) return; const k = file; if (f.size > LIMITS[k]) return fail(new ApiError("pl_big", 0, null)); code(k, await f.text()); };
  const addPics = (l: File[]) => { const ok = l.filter((f) => /^image\/(png|jpeg|webp|gif)$/.test(f.type) && f.size < 8 * 1048576); if (ok.length < l.length) fail(new ApiError("bad_image", 0, null)); put({ shots: [...d.shots, ...ok].slice(0, LIMITS.shots) }); };
  const example = (e: React.MouseEvent<HTMLElement>) => openMenu(e.currentTarget, EXAMPLES.map((x) => ({ label: t(("pl_ex_" + x.key) as Key), run: async () => { if ((d.files.main.trim() || d.files.style.trim()) && !(await confirm(t("pl_ex_q"), t("pl_ex_yes"), false))) return; put({ files: x.files }); setFile("main"); } })));
  const tab = (e: React.KeyboardEvent<HTMLTextAreaElement>) => { if (e.key !== "Tab" || e.shiftKey || e.ctrlKey || e.altKey) return; e.preventDefault(); document.execCommand("insertText", false, "  "); };
  const run = async () => { const at = location.pathname, e = await engine(); e.tryOut({ name: d.name.trim() || "main.js", perms, hosts, ports, files: d.files, size: bytes, level: levelOf(perms) }, at); };
  async function send() {
    if (look.error) return setErr(look.error); if (d!.shots.length < LIMITS.shotsMin) return setErr("pl_shots"); setBusy(true); setErr("");
    try {
      const shots: string[] = []; for (const s of d!.shots) shots.push(typeof s === "string" ? s : (await upload(s, { name: "shot.png" }).done).id);
      await api("/api/v2/plugins", { ...body, shots, ...(id && { id }) }); await setDraft(key, undefined); dirty.current = false; void engine().then((e) => e.stopTry()); toast({ kind: "ok", title: t("pl_sent"), body: t("pl_sent_d") }, 7000); go("/app/plugins/mine", { replace: true });
    } catch (e) { const c = e instanceof ApiError ? e.code : "server_error"; setErr(c); } finally { setBusy(false); }
  }
  return (
    <div className="page-body pl-edit">
      <div className="pl-form stack">
        <Field label={t("pl_name")} value={d.name} maxLength={LIMITS.name} onChange={(e) => put({ name: e.target.value })} />
        <label className="pl-area"><span>{t("about")}<small>{d.about.trim().length}/{LIMITS.about}</small></span><textarea className="plain" rows={6} maxLength={LIMITS.about} value={d.about} placeholder={t("pl_about_ph")} onChange={(e) => put({ about: e.target.value })} /></label>
        {!!id && <label className="pl-area"><span>{t("pl_news")}</span><textarea className="plain" rows={2} maxLength={LIMITS.news} value={d.news} onChange={(e) => put({ news: e.target.value })} /></label>}
        <div><h4>{t("pl_tags")}</h4><div className="pills wrap">{TAGS.map((x) => { const on = d.tags.includes(x); return <button key={x} type="button" role="checkbox" aria-checked={on} disabled={!on && d.tags.length >= LIMITS.tags} onClick={() => put({ tags: on ? d.tags.filter((y) => y !== x) : [...d.tags, x] })}>{t(("pt_" + x) as Key)}</button>; })}</div></div>
        <div><h4>{t("pl_shots")}</h4><div className="pl-ups">{d.shots.map((s, i) => <span key={i}><Pic s={s} />{i ? <button type="button" aria-label={t("pl_cover")} title={t("pl_cover")} onClick={() => put({ shots: [s, ...d.shots.filter((_, n) => n !== i)] })}><Star size={13} /></button> : null}<button type="button" aria-label={t("remove")} onClick={() => put({ shots: d.shots.filter((_, n) => n !== i) })}><X size={14} /></button></span>)}{d.shots.length < LIMITS.shots && <button type="button" className="pl-addpic" aria-label={t("pl_shots")} onClick={() => pics.current?.click()}><ImagePlus size={22} /></button>}</div><p className="dim small">{t("pl_shots_d")}</p></div>
        <div><h4>{t("pl_does")}</h4><p className="dim small">{t("pl_rights_d")}</p><Rights perms={perms} hosts={hosts} ports={ports} />
          <details className="pl-more"><summary>{t("pl_rights_more")}</summary>{(Object.keys(PERMS) as Perm[]).filter((p) => !found.includes(p)).map((p) => { const I = PERM_IC[p]; return <label key={p}><input type="checkbox" checked={d.extra.includes(p)} onChange={(e) => put({ extra: e.target.checked ? [...d.extra, p] : d.extra.filter((x) => x !== p) })} /><I size={16} /><span>{t(("pp_" + p) as Key)}</span></label>; })}</details>
          {perms.includes("net") && <label className="pl-area"><span>{t("pl_hosts")}</span><input className="plain" dir="ltr" value={d.hosts} placeholder="api.example.com" spellCheck={false} onChange={(e) => put({ hosts: e.target.value })} /></label>}
          {perms.includes("local") && <label className="pl-area"><span>{t("pl_ports")}</span><input className="plain" dir="ltr" value={d.ports} placeholder="2999" inputMode="numeric" onChange={(e) => put({ ports: e.target.value })} /></label>}
          <p className="row pl-sum"><Heavy level={levelOf(perms)} bytes={bytes} big /><span className="dim small">{t(mobileOk(perms) ? "pl_both" : "pl_pc")}</span></p></div>
      </div>
      <div className="pl-code stack">
        <div className="pl-files"><div role="tablist">{FILES.map(([k, n]) => <button key={k} type="button" role="tab" aria-selected={file === k} dir="ltr" onClick={() => setFile(k)}>{n}{d.files[k].trim() && k !== "main" ? " •" : ""}</button>)}</div><button type="button" className="btn small" aria-haspopup="menu" onClick={example}><LayoutTemplate size={16} />{t("pl_tpl")}</button><IconBtn label={t("pl_import")} onClick={() => pick.current?.click()}><FileUp size={18} /></IconBtn></div>
        <textarea ref={area} key={file} className="pl-ed" dir="ltr" value={d.files[file]} spellCheck={false} autoCapitalize="none" autoComplete="off" wrap="off" aria-label={FILES.find((f) => f[0] === file)![1]} onKeyDown={tab} onChange={(e) => code(file, e.target.value)} />
        <div className="row"><small className="dim" dir="ltr">{size(new Blob([d.files[file]]).size) || "0 B"} / {size(LIMITS[file])}</small><a className="btn ghost small" style={{ marginInlineStart: "auto" }} href="/plugins" target="_blank" rel="noopener">{t("pl_guide")}</a><Try run={run} can={!!d.files.main.trim() || !!d.files.style.trim()} /></div>
        <Log desk={perms.some((p) => DESK_ONLY.includes(p)) && !desktop} />
      </div>
      <div className="pl-send">{err && <p className="field-err" role="alert">{errText(err)}</p>}<span className="dim small">{t("pl_rules")}</span><button type="button" className="btn primary" disabled={busy} onClick={() => void send()}>{busy ? <Spinner /> : <SendHorizontal size={17} />}{t(id ? "pl_send_up" : "pl_send")}</button></div>
      <input ref={pick} type="file" hidden accept={FILES.find((f) => f[0] === file)![2]} onChange={(e) => { void open(e.target.files); e.target.value = ""; }} /><input ref={pics} type="file" hidden multiple accept="image/png,image/jpeg,image/webp,image/gif" onChange={(e) => { addPics([...(e.target.files || [])]); e.target.value = ""; }} />
    </div>
  );
}
function Pic({ s }: { s: Shot }) { const url = useMemo(() => (typeof s === "string" ? s : URL.createObjectURL(s)), [s]); useEffect(() => () => { if (typeof s !== "string") setTimeout(() => URL.revokeObjectURL(url), 1000); }, [url]); return <img src={url} alt="" />; }
export function Try({ run, can }: { run: () => Promise<void>; can: boolean }) {
  const t = useT(), x = useInstalled((s) => s.list.find((y) => y.test)), on = !!x && !!useInstalled.getState().state[x.key]; useInstalled((s) => s.state);
  return <><button type="button" className="btn small" disabled={!can} onClick={() => void run()}><Play size={16} />{t(on ? "pl_again" : "pl_try")}</button>{on && <button type="button" className="btn small" onClick={() => void engine().then((e) => e.stopTry())}><Square size={14} />{t("pl_stop")}</button>}</>;
}
// What the plugin being tried says: its console, its mistakes, and its settings.
export function Log({ desk }: { desk?: boolean }) {
  const t = useT(), { list, log, state } = useInstalled(), x = list.find((y) => y.test), box = useRef<HTMLDivElement>(null), l = x ? log.filter((y) => y.id === x.key) : []; useEffect(() => { box.current?.scrollTo(0, 1e6); }, [l.length]); if (!x) return null;
  return <div className="pl-log"><header>{state[x.key]?.run === "on" ? <Check size={15} /> : <X size={15} />}<b>{t("pl_log")}</b>{desk && <small>{t("pl_try_desk")}</small>}</header><div ref={box} dir="ltr">{l.map((y, i) => <p key={i} className={cx(y.k === "error" && "bad", y.k === "warn" && "warn")}><time>{clock(y.at)}</time>{y.k === "ready" ? t("pl_runs") : y.x}</p>)}</div>{Object.keys(x.settings || {}).length > 0 && <SetForm k={x.key} />}</div>;
}
