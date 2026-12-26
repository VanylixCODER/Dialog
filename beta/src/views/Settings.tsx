import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ArrowLeft, Bell, Camera, ChevronRight, Copy, Download, FlaskConical, ImageIcon, LogOut, MonitorSmartphone, Palette, Play, Plus, Shield, Smartphone, Trash2, UserRound, Volume2, KeyRound } from "lucide-react";
import { PLACES, setPlace, usePlace, type Place } from "../call/state";
import { accounts, loadAccounts, MAX_ACCOUNTS, act, boot, dropAccount, fail, signedOut, signOut, switchAccount, useStore } from "../lib/store";
import { api, ApiError } from "../lib/api";
import { back, go } from "../lib/router";
import { useT, type Key } from "../lib/i18n";
import { fullDate, when } from "../lib/format";
import { applyDisplay, applyTheme, currentTheme, THEMES, type Tokens, zoom } from "../lib/theme";
import { preview, setSoundPrefs, soundPrefs, type SoundPrefs, type VolKey } from "../lib/sound";
import { devices, level, noise, noiseOn, ptt, setDevice, setPtt, testMic } from "../call/engine";
import { pushOff, pushOn, pushState } from "../lib/push";
import type { Prefs, Push } from "../lib/types";
import { Switch } from "../bencho/Switch";
import { Field } from "../bencho/Field";
import { Code } from "../bencho/Code";
import { Avatar, confirm, cx, IconBtn, Sheet, usePhone } from "../ui/ui";
import { LangPicker } from "../ui/LangPicker";
import { cropped, pickImage } from "../ui/image";
import { copy } from "./Message";

const TABS: [string, Key, typeof Bell][] = [["profile", "tab_profile", UserRound], ["account", "tab_account", KeyRound], ["look", "tab_look", Palette], ["sound", "tab_sound", Volume2], ["notifications", "tab_notifications", Bell], ["privacy", "tab_privacy", Shield], ["devices", "tab_devices", MonitorSmartphone]];
export function Settings({ tab }: { tab: string }) {
  const t = useT(), phone = usePhone(), known = TABS.find((x) => x[0] === tab), cur = known ? tab : phone ? "" : "profile", V = { profile: Profile, account: Account, look: Look, sound: Sound, notifications: Notifications, privacy: Privacy, devices: Devices }[cur as "profile"];
  const title = phone && known ? t(known[1]) : t("settings");
  return (
    <section className="page panel settings">
      <header className="page-head">{phone && known && <IconBtn label={t("back")} tip={false} onClick={() => back("/beta/settings")}><ArrowLeft size={21} /></IconBtn>}<h1>{title}</h1></header>
      <div className="set-wrap">
        {(!phone || !known) && <nav className="set-nav" aria-label={t("settings")}>{TABS.map(([k, l, Icon]) => <a key={k} href={"/beta/settings/" + k} aria-current={cur === k ? "page" : undefined} onClick={(e) => { e.preventDefault(); go("/beta/settings/" + k, { replace: !phone }); }}><Icon size={18} /><span>{t(l)}</span>{phone && <ChevronRight size={17} />}</a>)}<a className="bad" href="#" onClick={async (e) => { e.preventDefault(); if (await confirm(t("sign_out_q"), t("sign_out"))) void signOut(); }}><LogOut size={18} /><span>{t("sign_out")}</span></a></nav>}
        {V && <div className="set-body" key={cur}><V /></div>}
      </div>
    </section>
  );
}
const Row = ({ title, sub, children }: { title: ReactNode; sub?: ReactNode; children?: ReactNode }) => <div className="set-row"><span><b>{title}</b>{sub && <small>{sub}</small>}</span>{children}</div>;
const Card = ({ title, children }: { title?: string; children: ReactNode }) => <div className="set">{title && <h4>{title}</h4>}{children}</div>;

function Profile() {
  const t = useT(), me = useStore((s) => s.me!), v = useStore((s) => s.ava[me.login]), [name, setName] = useState(me.name), [about, setAbout] = useState(me.description), [activity, setAct] = useState(me.activity || ""), [ban, setBan] = useState(true);
  const save = async (e: FormEvent) => { e.preventDefault(); if (await act(api("/api/profile", { name, description: about, activity }), t("saved"))) void boot(); };
  const photo = async (k: "avatar" | "banner") => { const f = await pickImage(); if (!f) return; let x: string; try { x = k === "avatar" ? await cropped(f, 384) : await cropped(f, 1200, 400); } catch { return fail(new ApiError("bad_image", 0, null)); } if (await act(api("/api/profile", { [k]: x }), t("saved"))) { setBan(true); useStore.setState((s) => ({ ava: { ...s.ava, [me.login]: Date.now() } })); } };
  const clear = async (k: "avatar" | "banner") => { if (await act(api("/api/profile", { [k]: "" }))) { setBan(k !== "banner"); useStore.setState((s) => ({ ava: { ...s.ava, [me.login]: Date.now() } })); } };
  const dirty = name.trim() !== me.name || about !== me.description || activity !== (me.activity || "");
  return (
    <>
      <div className="me-card"><button type="button" className="me-ban" aria-label={t("change_banner")} onClick={() => photo("banner")}>{ban && <img src={`/api/banner/${me.login}?v=${v || 0}`} alt="" onLoad={(e) => { if (e.currentTarget.naturalWidth <= 1) setBan(false); }} onError={() => setBan(false)} />}<i><ImageIcon size={18} /></i></button>
        <button type="button" className="ava-edit" aria-label={t("change_photo")} onClick={() => photo("avatar")}><Avatar login={me.login} name={me.name} size={92} /><i><Camera size={20} /></i></button><span><b>{me.name}</b><small className="dim">@{me.login}</small></span></div>
      <div className="row"><button type="button" className="btn ghost small" onClick={() => clear("avatar")}><Trash2 size={14} /> {t("remove_photo")}</button><button type="button" className="btn ghost small" onClick={() => clear("banner")}><Trash2 size={14} /> {t("remove_banner")}</button></div>
      <form onSubmit={save} className="stack"><Field label={t("display_name")} value={name} maxLength={32} required onChange={(e) => setName(e.target.value)} /><textarea className="plain" rows={3} maxLength={280} value={about} placeholder={t("about_ph")} aria-label={t("about")} onChange={(e) => setAbout(e.target.value)} /><Field label={t("activity")} value={activity} maxLength={80} onChange={(e) => setAct(e.target.value)} /><div className="row end"><button className="btn primary" disabled={!dirty || !name.trim()}>{t("save")}</button></div></form>
    </>
  );
}

function Account() {
  const t = useT(), me = useStore((s) => s.me!), beta = useStore((s) => s.betaDefault), [pw, setPw] = useState({ a: "", b: "", c: "" }), [mail, setMail] = useState(""), [list, setList] = useState(accounts); useEffect(() => { void loadAccounts().then(setList); }, []);
  const password = async (e: FormEvent) => { e.preventDefault(); if (pw.b !== pw.c) return; if (await act(api("/api/account/password", { current: pw.a, password: pw.b }), t("password_changed"))) setPw({ a: "", b: "", c: "" }); };
  return (
    <>
      <Card title={`${t("accounts")} ${list.length}/${MAX_ACCOUNTS}`}>{list.map((a) => <div key={a.login} className="person"><button type="button" className="person-go" disabled={a.login === me.login} onClick={() => void switchAccount(a.login)}><Avatar login={a.login} name={a.name} size={40} /><span><b>{a.name}</b><small>@{a.login}{a.login === me.login ? " · " + t("now") : ""}</small></span></button>{a.login !== me.login && <IconBtn label={t("sign_out")} onClick={async () => { await dropAccount(a.login); setList(accounts()); }}><LogOut size={17} /></IconBtn>}</div>)}<button type="button" className="set-btn" disabled={list.length >= MAX_ACCOUNTS} onClick={() => signedOut()}><Plus size={18} /> {t(list.length >= MAX_ACCOUNTS ? "accounts_full" : "add_account")}</button></Card>
      <Card title={t("change_password")}><form className="stack" onSubmit={password}><input type="text" hidden autoComplete="username" defaultValue={me.login} /><Field label={t("current_password")} type="password" autoComplete="current-password" required value={pw.a} onChange={(e) => setPw({ ...pw, a: e.target.value })} /><Field label={t("new_password")} type="password" autoComplete="new-password" required minLength={6} value={pw.b} onChange={(e) => setPw({ ...pw, b: e.target.value })} /><Field label={t("password_again")} type="password" autoComplete="new-password" required value={pw.c} error={pw.c && pw.b !== pw.c ? t("password_mismatch") : undefined} onChange={(e) => setPw({ ...pw, c: e.target.value })} /><div className="row end"><button className="btn primary" disabled={!pw.a || !pw.b || pw.b !== pw.c}>{t("save")}</button></div></form></Card>
      <Card title={t("change_email")}><form className="stack" onSubmit={async (e) => { e.preventDefault(); if (await act(api("/api/account/email", { email: mail }), t("email_sent"))) setMail(""); }}><Field label={t("email")} type="email" autoComplete="email" required value={mail} onChange={(e) => setMail(e.target.value)} /><div className="row end"><button className="btn primary" disabled={!mail}>{t("save")}</button></div></form></Card>
      <TwoFa />
      <Card title={t("beta_title")}><Row title={t("beta_default")} sub={t("beta_default_d")}><Switch on={beta} label={t("beta_default")} onChange={async (v) => { if (await act(api("/api/v2/ui", { beta: v }))) useStore.setState({ betaDefault: v }); }} /></Row><p className="dim small"><FlaskConical size={14} /> {t("beta_missing")}</p><button type="button" className="set-btn" onClick={async () => { await act(api("/api/v2/ui", { beta: false })); location.href = "/app"; }}>{t("beta_back")}</button></Card>
      <Card><a className="set-btn" href="/api/export" download><Download size={18} /> {t("export")}</a></Card>
    </>
  );
}
function TwoFa() {
  const t = useT(), [on, setOn] = useState<boolean | null>(null), [set, setSet] = useState<{ secret: string; uri: string } | null>(null), [off, setOff] = useState(false), [pw, setPw] = useState(""), [bad, setBad] = useState(0);
  useEffect(() => { api<{ enabled: boolean }>("/api/2fa").then((r) => setOn(r.enabled), () => {}); }, []);
  const enable = async (code: string) => { try { await api("/api/2fa/enable", { code }); setOn(true); setSet(null); } catch (e) { fail(e); setBad((n) => n + 1); } };
  return (
    <Card title={t("twofa")}><Row title={on === null ? "…" : t(on ? "twofa_on" : "twofa_off")}>{on !== null && <button type="button" className="btn small" onClick={async () => { if (on) return setOff(true); try { setSet(await api("/api/2fa/setup", {})); } catch (e) { fail(e); } }}>{t(on ? "twofa_disable" : "twofa_setup")}</button>}</Row>
      <Sheet open={!!set} onClose={() => setSet(null)} title={t("twofa")}><p>{t("twofa_scan")}</p><div className="link-box"><code>{set?.secret.replace(/(.{4})/g, "$1 ")}</code><IconBtn label={t("copy")} onClick={() => copy(set!.secret)}><Copy size={17} /></IconBtn></div><a className="btn small" href={set?.uri}>{t("open")}</a><Code label={t("code_title")} wrong={bad} onDone={enable} /></Sheet>
      <Sheet open={off} onClose={() => setOff(false)} title={t("twofa_disable")}><form className="stack" onSubmit={async (e) => { e.preventDefault(); if (await act(api("/api/2fa/disable", { password: pw }))) { setOn(false); setOff(false); setPw(""); } }}><p>{t("twofa_password")}</p><Field label={t("password")} type="password" autoComplete="current-password" required value={pw} onChange={(e) => setPw(e.target.value)} /><div className="row end"><button className="btn danger" disabled={!pw}>{t("twofa_disable")}</button></div></form></Sheet></Card>
  );
}

type Theme = { id: number; name: string; owner: string; tokens: Partial<Tokens>; published?: boolean };
function Look() {
  const t = useT(), [cur, setCur] = useState(currentTheme()), [mine, setMine] = useState<Theme[]>([]), [shop, setShop] = useState<Theme[] | null>(null), [scale, setScale] = useState(() => Math.round(zoom() * 100)), [auto, setAuto] = useState(!localStorage.getItem("dialog_ui_scale")), [shape, setShape] = useState(localStorage.getItem("dialog_ava_shape") || "theme"), [mot, setMot] = useState(localStorage.getItem("dialog_beta_motion") !== "0"), [wp, setWp] = useState(!!localStorage.getItem("dialog_bg_global"));
  useEffect(() => { api<{ themes: Theme[] }>("/api/themes").then((r) => setMine(r.themes), () => {}); api<{ themes: Theme[] }>("/api/themes/workshop").then((r) => setShop(r.themes), () => setShop([])); }, []);
  const use = (k: string, tk?: Partial<Tokens>) => { applyTheme(k, tk, true); setCur(k); };
  const T = ({ th, by }: { th: Theme; by?: boolean }) => <button type="button" className="theme" onClick={async () => { if (by) void api(`/api/themes/${th.id}/install`, {}).catch(() => {}); use("user", th.tokens); }}><i style={{ background: `linear-gradient(135deg, ${safe(th.tokens.bg)} 0 50%, ${safe(th.tokens.primary)} 50% 78%, ${safe(th.tokens.secondary)} 78%)` }} /><b>{th.name}</b>{by && <small>{t("workshop_by", { name: th.owner })}</small>}</button>;
  const background = async () => { const f = await pickImage(); if (!f) return; try { const b = await createImageBitmap(f), k = Math.min(1, 1600 / Math.max(b.width, b.height)); localStorage.setItem("dialog_bg_global", await cropped(f, Math.round(b.width * k), Math.round(b.height * k))); setWp(true); } catch { fail(new ApiError("bad_image", 0, null)); } };
  return (
    <>
      <Card title={t("language")}><LangPicker /></Card>
      <Card title={t("theme")}><div className="themes">{THEMES.map((x) => <button key={x.key} type="button" className="theme" aria-pressed={cur === x.key} onClick={() => use(x.key)}><i style={{ background: `linear-gradient(135deg, ${x.swatch[0]} 0 50%, ${x.swatch[1]} 50% 78%, ${x.swatch[2]} 78%)` }} /><b>{t(x.name)}</b></button>)}</div></Card>
      {mine.length > 0 && <Card title={t("my_themes")}><div className="themes">{mine.map((x) => <T key={x.id} th={x} />)}</div></Card>}
      <Card title={t("workshop")}>{shop?.length ? <div className="themes">{shop.map((x) => <T key={x.id} th={x} by />)}</div> : <p className="dim">{shop ? t("workshop_empty") : t("loading")}</p>}<p className="dim small">{t("studio_d")}</p></Card>
      <Card><Row title={t("wallpaper")} sub={t("wallpaper_d")}><span className="row">{wp && <button type="button" className="btn ghost small" onClick={() => { localStorage.removeItem("dialog_bg_global"); setWp(false); }}>{t("remove")}</button>}<button type="button" className="btn small" onClick={background}>{t("choose")}</button></span></Row>
        <Row title={t("ui_scale")}><span className="range"><input type="range" min={80} max={200} step={5} value={scale} aria-label={t("ui_scale")} onChange={(e) => setScale(Number(e.target.value))} onPointerUp={() => size()} onKeyUp={() => size()} /><small>{scale}%</small><button type="button" className="btn small ghost" aria-pressed={auto} onClick={() => { localStorage.removeItem("dialog_ui_scale"); applyDisplay(); setScale(Math.round(zoom() * 100)); setAuto(true); dispatchEvent(new Event("resize")); }}>{t("auto")}</button></span></Row>
        <Row title={t("ava_shape")}><select value={shape} aria-label={t("ava_shape")} onChange={(e) => { setShape(e.target.value); localStorage.setItem("dialog_ava_shape", e.target.value); applyDisplay(); }}>{(["theme", "circle", "rounded", "square"] as const).map((k) => <option key={k} value={k}>{t(("av_" + k) as Key)}</option>)}</select></Row>
        <Row title={t("motion")} sub={t("motion_d")}><Switch on={mot} label={t("motion")} onChange={(v) => { localStorage.setItem("dialog_beta_motion", v ? "1" : "0"); setMot(v); applyDisplay(); }} /></Row></Card>
    </>
  );
  function size() { setAuto(false); localStorage.setItem("dialog_ui_scale", String(scale / 100)); applyDisplay(); dispatchEvent(new Event("resize")); }
}
const safe = (c?: string) => (/^#[0-9a-f]{3,8}$/i.test(c || "") ? c : "#000");

function Sound() {
  const t = useT(), place = usePlace((s) => s.at), [p, setP] = useState(soundPrefs), [d, setD] = useState<MediaDeviceInfo[]>([]), [cur, setCur] = useState(devices), [nz, setNz] = useState(noiseOn), [hold, setHold] = useState(ptt), [test, setTest] = useState(false), bar = useRef<HTMLElement>(null), stop = useRef<(() => void) | null>(null);
  const put = (x: Partial<SoundPrefs>) => { setSoundPrefs(x); setP(soundPrefs()); };
  useEffect(() => { const f = () => navigator.mediaDevices?.enumerateDevices().then(setD, () => {}); void f(); navigator.mediaDevices?.addEventListener("devicechange", f); return () => { navigator.mediaDevices?.removeEventListener("devicechange", f); stop.current?.(); }; }, []);
  useEffect(() => { if (!test) return; let r = 0; const f = () => { if (bar.current) bar.current.style.transform = `scaleX(${Math.max(0.02, level("~test"))})`; r = requestAnimationFrame(f); }; f(); return () => cancelAnimationFrame(r); }, [test]);
  const vols: [VolKey, Key][] = [["volMsg", "snd_msg"], ["volMention", "snd_mention"], ["volRing", "snd_ring"], ["volRingback", "snd_ringback"], ["volCall", "snd_call"]];
  const dev = (k: "mic" | "spk" | "cam", kind: MediaDeviceKind, l: Key) => { const list = d.filter((x) => x.kind === kind && x.deviceId && x.deviceId !== "default"); return <Row title={t(l)}><select value={list.some((x) => x.deviceId === cur[k]) ? cur[k] : ""} aria-label={t(l)} onChange={(e) => { void setDevice(k, e.target.value); setCur({ ...cur, [k]: e.target.value }); }}><option value="">{t("default_dev")}</option>{list.map((x) => <option key={x.deviceId} value={x.deviceId}>{x.label || t(l)}</option>)}</select></Row>; };
  return (
    <>
      <Card title={t("snd_all")}><Row title={t("snd_all")}><Switch on={p.sound} label={t("snd_all")} onChange={(sound) => put({ sound })} /></Row>{vols.map(([k, l]) => <Row key={k} title={t(l)}><span className="range"><input type="range" min={0} max={1} step={0.05} disabled={!p.sound} value={p[k]} aria-label={t(l)} onChange={(e) => put({ [k]: Number(e.target.value) })} /><IconBtn label={t("play")} tip={false} className="small" onClick={() => void preview(k)}><Play size={15} /></IconBtn></span></Row>)}<Row title={t("snd_open")}><Switch on={p.sndOpenChat} label={t("snd_open")} onChange={(sndOpenChat) => put({ sndOpenChat })} /></Row><Row title={t("snd_quiet_call")}><Switch on={p.sndQuietInCall} label={t("snd_quiet_call")} onChange={(sndQuietInCall) => put({ sndQuietInCall })} /></Row></Card>
      <Card title={t("tab_sound")}>{dev("mic", "audioinput", "microphone")}{"setSinkId" in HTMLMediaElement.prototype && dev("spk", "audiooutput", "speaker")}{dev("cam", "videoinput", "camera")}
        <div className="mic-test"><button type="button" className="btn small" onClick={async () => { if (stop.current) { stop.current(); stop.current = null; setTest(false); return; } stop.current = await testMic(); if (stop.current) { setTest(true); setD(await navigator.mediaDevices.enumerateDevices()); } }}>{t(test ? "test_stop" : "test_mic")}</button><span><i ref={bar} /></span></div>
        <Row title={t("ring_place")}><select value={place} aria-label={t("ring_place")} onChange={(e) => setPlace(e.target.value as Place)}>{PLACES.map((k) => <option key={k} value={k}>{t(("ring_" + k) as Key)}</option>)}</select></Row><Row title={t("noise")}><Switch on={nz} label={t("noise")} onChange={(v) => { setNz(v); void noise(v); }} /></Row><Row title={t("ptt")}><Switch on={hold} label={t("ptt")} onChange={(v) => { setHold(v); setPtt(v); }} /></Row></Card>
    </>
  );
}

function Notifications() {
  const t = useT(), p = useStore((s) => s.push), key = useStore((s) => s.pushKey), [st, setSt] = useState<"on" | "off" | "blocked" | "none">("off"), [busy, setBusy] = useState(false), q = p.quiet || { on: false, from: "23:00", to: "08:00", tz: 0 };
  useEffect(() => { void pushState().then(setSt); }, []);
  const put = async (x: Partial<Push>) => { try { useStore.setState({ push: (await api<{ push: Push }>("/api/v2/push", x)).push }); } catch (e) { fail(e); } };
  const quiet = (x: object) => put({ quiet: { ...q, ...x, tz: new Date().getTimezoneOffset() } });
  const kinds: ["dm" | "group" | "mention" | "call" | "friend" | "invite", Key][] = [["dm", "nt_dm"], ["group", "nt_group"], ["mention", "nt_mention"], ["call", "nt_call"], ["friend", "nt_friend"], ["invite", "nt_invite"]];
  return (
    <>
      <Card><Row title={t("nt_push")} sub={t(st === "blocked" ? "nt_blocked" : !key || st === "none" ? "nt_unsupported" : "nt_push_d")}><Switch on={st === "on"} disabled={busy || st === "blocked" || st === "none" || !key} label={t("nt_push")} onChange={async (v) => { setBusy(true); try { if (v) await pushOn(key); else await pushOff(); } catch (e) { fail(e); } setSt(await pushState()); setBusy(false); }} /></Row></Card>
      <Card>{kinds.map(([k, l]) => <Row key={k} title={t(l)}><Switch on={p[k] !== false} label={t(l)} onChange={(v) => put({ [k]: v })} /></Row>)}<Row title={t("nt_preview")}><Switch on={p.preview !== false} label={t("nt_preview")} onChange={(preview) => put({ preview })} /></Row></Card>
      <Card><Row title={t("nt_quiet")}><Switch on={q.on} label={t("nt_quiet")} onChange={(on) => quiet({ on })} /></Row>{q.on && <div className="row times"><label>{t("from")} <input type="time" className="plain" value={q.from} onChange={(e) => e.target.value && quiet({ from: e.target.value })} /></label><label>{t("to")} <input type="time" className="plain" value={q.to} onChange={(e) => e.target.value && quiet({ to: e.target.value })} /></label></div>}</Card>
    </>
  );
}
function Privacy() {
  const t = useT(), p = useStore((s) => s.prefs), put = async (x: Partial<Prefs>) => { try { useStore.setState({ prefs: (await api<{ prefs: Prefs }>("/api/prefs", x)).prefs }); } catch (e) { fail(e); } };
  return (
    <>
      <Card><Row title={t("pv_friend")}><select value={p.friendReq} aria-label={t("pv_friend")} onChange={(e) => put({ friendReq: e.target.value as Prefs["friendReq"] })}><option value="everyone">{t("pv_everyone")}</option><option value="fof">{t("pv_fof")}</option><option value="nobody">{t("pv_nobody")}</option></select></Row><Row title={t("pv_group")}><Switch on={p.groupAdd} label={t("pv_group")} onChange={(groupAdd) => put({ groupAdd })} /></Row><Row title={t("pv_dm")}><Switch on={p.dmOpen} label={t("pv_dm")} onChange={(dmOpen) => put({ dmOpen })} /></Row><Row title={t("pv_receipts")} sub={t("pv_receipts_d")}><Switch on={p.readReceipts} label={t("pv_receipts")} onChange={(readReceipts) => put({ readReceipts })} /></Row></Card>
      <Card><button type="button" className="set-btn" onClick={() => go("/beta/people/blocked")}>{t("blocked")}<ChevronRight size={17} /></button></Card>
    </>
  );
}
type Session = { id: string; current: boolean; ua: string; ip: string; lastSeen: number; createdAt: number };
const device = (ua: string) => { const os = /iPhone|iPad/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac OS/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "", app = /Electron/i.test(ua) || /DialogApp/.test(ua) ? "Dialog" : /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : ""; return [app, os].filter(Boolean).join(" · ") || ua.slice(0, 40) || "?"; };
function Devices() {
  const t = useT(), [l, setL] = useState<Session[] | null>(null), get = () => api<{ sessions: Session[] }>("/api/sessions").then((r) => setL(r.sessions.sort((a, b) => Number(b.current) - Number(a.current) || b.lastSeen - a.lastSeen)), fail);
  useEffect(() => { void get(); }, []);
  return (
    <Card>{(l || []).map((s) => <div key={s.id} className="person">{/Android|iPhone|iPad/.test(s.ua) ? <Smartphone size={22} /> : <MonitorSmartphone size={22} />}<span><b>{device(s.ua)}</b><small>{s.current ? t("devices_this") : t("devices_last", { t: s.lastSeen ? when(s.lastSeen) : fullDate(s.createdAt) })}{s.ip ? " · " + s.ip : ""}</small></span>{!s.current && <button type="button" className="btn small" onClick={async () => { await act(api("/api/sessions/revoke", { id: s.id })); void get(); }}>{t("revoke")}</button>}</div>)}
      {(l?.length || 0) > 1 && <button type="button" className={cx("set-btn", "bad")} onClick={async () => { if (await confirm(t("devices_others") + "?", t("sign_out"))) { await act(api("/api/sessions/revoke", { others: true })); void get(); } }}><LogOut size={18} /> {t("devices_others")}</button>}</Card>
  );
}
