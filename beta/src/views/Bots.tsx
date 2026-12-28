// Settings → Bots: make a bot, start its program, and everything it can do. /app/settings/bots is the
// list, /app/settings/bots-<username> one bot. Making one is a dialog (NewBot), also behind the plus.
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ArrowLeft, BookOpen, Bot as BotIcon, Camera, ChevronRight, Copy, KeyRound, MessageCircle, Plus, Trash2, X } from "lucide-react";
import { act, fail, useStore } from "../lib/store";
import { api, ApiError } from "../lib/api";
import { go, useRoute } from "../lib/router";
import { useT, type Key } from "../lib/i18n";
import { Switch } from "../bencho/Switch";
import { Field } from "../bencho/Field";
import { Avatar, confirm, Empty, IconBtn } from "../ui/ui";
import { SkRows } from "../ui/Skeleton";
import { cropped, pickImage } from "../ui/image";
import { copy } from "./Message";
import { openDialog } from "./Dialogs";
import { Card, Row } from "./Settings";
import { openMiniApp } from "./MiniApp";

type Cmd = { command: string; description: string };
type Bot = { login: string; name: string; description: string; webhook: string; secret: string; miniapp: string; privacy: boolean; public: boolean; commands: Cmd[]; seen: number };
const at = (login = "") => go("/app/settings/bots" + (login && "-" + login), { replace: true });
// The token is shown once, right after it was made; it lives here until the page is left.
let fresh: { login: string; token: string } | null = null;

export function Bots() {
  const t = useT(), r = useRoute(), one = r.view === "settings" ? r.tab.slice(5) : "", [d, setD] = useState<{ cap: number; bots: Bot[] } | null>(null);
  const get = useCallback(() => api<{ cap: number; bots: Bot[] }>("/api/dev/bots").then(setD, (e) => { fail(e); setD((x) => x || { cap: 3, bots: [] }); }), []);
  useEffect(() => { void get(); }, [get, one]);
  // While a bot is open, watch for its program.
  useEffect(() => { if (!one) return; const i = setInterval(() => { if (!document.hidden) void api<{ cap: number; bots: Bot[] }>("/api/dev/bots").then(setD, () => {}); }, 4000); return () => clearInterval(i); }, [one]);
  if (!d) return <SkRows n={3} size={44} />;
  const bot = d.bots.find((b) => b.login === one); if (bot) return <One key={bot.login} b={bot} get={get} />;
  const full = d.bots.length >= d.cap;
  return (
    <>
      <p className="dim bt-lead">{t("bt_intro")}</p>
      {d.bots.length ? <Card title={`${t("tab_bots")} ${d.bots.length}/${d.cap}`}>{d.bots.map((b) => <button key={b.login} type="button" className="person bt-row" onClick={() => at(b.login)}><Avatar login={b.login} name={b.name} size={44} /><span><b>{b.name}</b><small>&lrm;@{b.login}</small></span><Live b={b} /><ChevronRight size={17} /></button>)}</Card>
        : <Empty icon={<BotIcon size={28} />} title={t("bt_none")} />}
      <div className="row"><button type="button" className="btn primary" disabled={full} onClick={() => openDialog({ kind: "bot" })}><Plus size={17} />{t("new_bot")}</button><a className="btn ghost" href="/bots" target="_blank" rel="noopener"><BookOpen size={17} />{t("bt_docs")}</a></div>
      {full && <p className="dim small">{t("e_bot_cap")}</p>}
    </>
  );
}
const running = (b: Bot) => Date.now() - b.seen < 60000;   // a program that waits for messages calls at least every 30 s
function Live({ b }: { b: Bot }) { const t = useT(), on = !!b.webhook || running(b); return <em className="bt-live" data-on={on || undefined}><i />{t(b.webhook ? "bt_hook_on" : on ? "bt_on" : "bt_off")}</em>; }

export function NewBot({ shut }: { shut: () => void }) {
  const t = useT(), [name, setName] = useState(""), [login, setLogin] = useState(""), [own, setOwn] = useState(false), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  const guess = (s: string) => { const x = s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 20); return x ? (/bot$/.test(x) ? x : x + "_bot") : ""; };
  const submit = async (e: FormEvent) => {
    e.preventDefault(); if (busy) return; setBusy(true); setErr("");
    try { const r = await api<{ login: string; token: string }>("/api/dev/bots", { name: name.trim(), login }); fresh = r; shut(); go("/app/settings/bots-" + r.login); }
    catch (x) { if (x instanceof ApiError && ["bad_login", "login_taken"].includes(x.code)) setErr(t(("e_" + x.code) as Key)); else fail(x); } setBusy(false);
  };
  return (
    <form onSubmit={submit} className="stack"><p className="dim">{t("bt_intro")}</p>
      <Field label={t("bt_name")} value={name} maxLength={64} required onChange={(e) => { setName(e.target.value); if (!own) setLogin(guess(e.target.value)); }} />
      <Field label={t("username")} value={login} maxLength={24} required autoCapitalize="none" spellCheck={false} error={err} onChange={(e) => { setOwn(true); setErr(""); setLogin(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "")); }} />
      <div className="row end"><button type="button" className="btn ghost" onClick={shut}>{t("cancel")}</button><button className="btn primary" disabled={busy || !name.trim() || login.length < 3}>{t("create")}</button></div></form>
  );
}

const JS = (token: string) => `const api = (method, data) =>
  fetch("${location.origin}/bot${token}/" + method, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  }).then((r) => r.json());

let offset = 0;
while (true) {
  const { result = [] } = await api("getUpdates", { offset, timeout: 25 });
  for (const u of result) {
    offset = u.update_id + 1;
    if (u.message?.text)
      await api("sendMessage", { chat_id: u.message.chat.id, text: "You wrote: " + u.message.text });
  }
}
`, PY = (token: string) => `import json, urllib.request

def api(method, **data):
    r = urllib.request.Request("${location.origin}/bot${token}/" + method,
        json.dumps(data).encode(), {"Content-Type": "application/json"})
    return json.load(urllib.request.urlopen(r, timeout=40))["result"]

offset = 0
while True:
    for u in api("getUpdates", offset=offset, timeout=25):
        offset = u["update_id"] + 1
        m = u.get("message")
        if m and m.get("text"):
            api("sendMessage", chat_id=m["chat"]["id"], text="You wrote: " + m["text"])
`;
function Start({ b, token }: { b: Bot; token: string }) {
  const t = useT(), [py, setPy] = useState(false), code = (py ? PY : JS)(token || "TOKEN"), file = py ? "bot.py" : "bot.mjs", run = (py ? "python3 " : "node ") + file;
  const save = () => { const a = document.createElement("a"), u = URL.createObjectURL(new Blob([code], { type: "text/plain" })); a.href = u; a.download = file; a.click(); setTimeout(() => URL.revokeObjectURL(u), 5000); };
  return (
    <Card title={t("bt_run")}><p className="dim small">{t("bt_run_d")}</p>
      <div className="seg" role="radiogroup" aria-label={t("bt_run")}>{["JavaScript", "Python"].map((n, i) => <button key={n} type="button" role="radio" aria-checked={py === !!i} onClick={() => setPy(!!i)}>{n}</button>)}</div>
      <pre className="bt-code" tabIndex={0}><code>{code}</code></pre>
      <div className="row"><button type="button" className="btn small" onClick={() => copy(code)}><Copy size={15} />{t("copy")}</button><button type="button" className="btn small" onClick={save}>{t("save")} {file}</button></div>
      <Row title={t("bt_run_cmd")} sub={<code>{run}</code>}><IconBtn label={t("copy")} onClick={() => copy(run)}><Copy size={16} /></IconBtn></Row>
      {!token && <p className="dim small">{t("bt_run_token")}</p>}
      <div className="bt-foot"><Live b={b} /><button type="button" className="btn primary small" onClick={() => go("/app/dm/" + b.login)}><MessageCircle size={15} />{t("message")}</button></div></Card>
  );
}

const DEMO = () => location.origin + "/miniapp-demo.html";
function One({ b, get }: { b: Bot; get: () => Promise<unknown> }) {
  const t = useT(), v = useStore((s) => s.ava[b.login]), [token, setToken] = useState(() => (fresh?.login === b.login ? fresh.token : "")), [name, setName] = useState(b.name), [about, setAbout] = useState(b.description), [cmds, setCmds] = useState<Cmd[]>(b.commands), [app, setApp] = useState(b.miniapp), [hook, setHook] = useState(b.webhook);
  useEffect(() => () => { fresh = null; }, []);
  const url = "/api/dev/bots/" + b.login, put = async (x: object, said = true) => { const ok = await act(api(url, x), said ? t("saved") : undefined); await get(); return ok; };
  const save = (x: object) => (e: FormEvent) => { e.preventDefault(); void put(x); };
  const photo = async () => { const f = await pickImage(); if (!f) return; let x: string; try { x = await cropped(f, 384); } catch { return fail(new ApiError("bad_image", 0, null)); } if (await put({ avatar: x })) useStore.setState((s) => ({ ava: { ...s.ava, [b.login]: Date.now() } })); };
  const list = cmds.map((c) => ({ command: c.command.trim(), description: c.description.trim() })).filter((c) => c.command), same = JSON.stringify(list) === JSON.stringify(b.commands);
  const set = (i: number, p: Partial<Cmd>) => setCmds((l) => l.map((c, j) => (j === i ? { ...c, ...p } : c)));
  const again = async () => { if (!(await confirm(t("bt_token_q"), t("bt_token_new")))) return; try { setToken((await api<{ token: string }>(url + "/token", {})).token); void get(); } catch (e) { fail(e); } };
  const gone = async () => { if (await confirm(t("bt_del_q", { name: b.name }), t("bt_del")) && await act(api(url, undefined, "DELETE"))) at(); };
  return (
    <>
      <button type="button" className="btn ghost small bt-back" onClick={() => at()}><ArrowLeft size={16} />{t("tab_bots")}</button>
      <div className="bt-top"><button type="button" className="ava-edit" aria-label={t("change_photo")} onClick={photo}><Avatar key={v} login={b.login} name={b.name} size={72} /><i><Camera size={20} /></i></button><span><b>{b.name}</b><small className="dim">&lrm;@{b.login}</small><Live b={b} /></span></div>
      {token && <Card title={t("bt_token")}><div className="bt-token"><code>{token}</code><IconBtn label={t("copy")} onClick={() => copy(token)}><Copy size={17} /></IconBtn></div><p className="dim small">{t("bt_token_d")}</p></Card>}
      {(token || !(b.webhook || running(b))) && <Start b={b} token={token} />}
      <Card title={t("profile")}><form className="stack" onSubmit={save({ name, description: about })}><Field label={t("bt_name")} value={name} maxLength={64} required onChange={(e) => setName(e.target.value)} /><textarea className="plain" rows={2} maxLength={280} value={about} placeholder={t("bt_about")} aria-label={t("bt_about")} onChange={(e) => setAbout(e.target.value)} /><div className="row end"><button className="btn primary small" disabled={!name.trim() || (name.trim() === b.name && about === b.description)}>{t("save")}</button></div></form></Card>
      <Card title={t("pf_commands")}><form className="stack" onSubmit={save({ commands: list })}><p className="dim small">{t("bt_cmds_d")}</p>{cmds.map((c, i) => <div key={i} className="bt-cmd"><span>/</span><input value={c.command} maxLength={32} placeholder="help" aria-label={t("bt_cmd")} autoCapitalize="none" spellCheck={false} onChange={(e) => set(i, { command: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "") })} /><input value={c.description} maxLength={120} placeholder={t("bt_cmd_d")} aria-label={t("bt_cmd_d")} onChange={(e) => set(i, { description: e.target.value })} /><IconBtn label={t("remove")} tip={false} className="small" onClick={() => setCmds((l) => l.filter((_, j) => j !== i))}><X size={16} /></IconBtn></div>)}
        <div className="row"><button type="button" className="btn ghost small" disabled={cmds.length >= 50} onClick={() => setCmds((l) => [...l, { command: "", description: "" }])}><Plus size={15} />{t("bt_cmd_add")}</button><button className="btn primary small bt-end" disabled={same}>{t("save")}</button></div></form></Card>
      <Card title={t("mapp")}><form className="stack" onSubmit={save({ miniapp: app })}><p className="dim small">{t("mapp_d")}</p><Field label={t("mapp_url")} type="url" value={app} maxLength={300} onChange={(e) => setApp(e.target.value)} /><div className="row">{app ? <button type="button" className="btn ghost small" disabled={!/^https:\/\/[^/]/i.test(app)} onClick={() => { if (URL.canParse(app)) void openMiniApp({ url: app, name: b.name, login: b.login }, true); }}>{t("mapp_try")}</button> : <button type="button" className="btn ghost small" onClick={() => setApp(DEMO())}>{t("mapp_demo")}</button>}<button className="btn primary small bt-end" disabled={app.trim() === b.miniapp}>{t("save")}</button></div></form></Card>
      <Card><Row title={t("bt_public")} sub={t("bt_public_d")}><Switch on={b.public} label={t("bt_public")} onChange={(on) => void act(api(`/api/bots/${b.login}/public`, { on })).then(get)} /></Row><Row title={t("bt_privacy")} sub={t("bt_privacy_d")}><Switch on={b.privacy} label={t("bt_privacy")} onChange={(privacy) => void put({ privacy }, false)} /></Row></Card>
      <Card title="Webhook"><form className="stack" onSubmit={save({ webhook: hook })}><p className="dim small">{t("bt_hook_d")}</p><Field label={t("bt_hook")} type="url" value={hook} maxLength={300} onChange={(e) => setHook(e.target.value)} />{b.webhook && b.secret && <Row title={t("bt_secret")} sub={<code>{b.secret}</code>}><IconBtn label={t("copy")} onClick={() => copy(b.secret)}><Copy size={16} /></IconBtn></Row>}<div className="row end"><button className="btn primary small" disabled={hook.trim() === b.webhook}>{t("save")}</button></div></form></Card>
      <Card><a className="set-btn" href="/bots" target="_blank" rel="noopener"><BookOpen size={18} />{t("bt_docs")}</a><button type="button" className="set-btn" onClick={again}><KeyRound size={18} />{t("bt_token_new")}</button><button type="button" className="set-btn danger" onClick={gone}><Trash2 size={18} />{t("bt_del")}</button></Card>
    </>
  );
}
