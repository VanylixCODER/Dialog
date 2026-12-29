import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ArrowLeft, Bell, Bot, Bug, Camera, ChevronDown, ChevronRight, CircleHelp, Copy, Download, Flag, Gauge, ImageIcon, ImagePlus, KeyRound, Languages, LayoutGrid, Lightbulb, LogOut, Medal, MessageSquareHeart, Mic, MonitorSmartphone, Paintbrush, Palette, Play, Plus, Search, Shield, SlidersHorizontal, Smartphone, Trash2, UserRound, UserRoundPlus, UsersRound, Volume2, X } from "lucide-react";
import { PLACES, setPlace, usePlace, type Place } from "../call/state";
import { accountGone, accounts, loadAccounts, MAX_ACCOUNTS, act, boot, dropAccount, fail, setStatus, showAlerts, signedOut, signOut, switchAccount, toast, useStore } from "../lib/store";
import { api, ApiError, upload } from "../lib/api";
import { back, go, useUnder } from "../lib/router";
import { getLang, LANGS, setLang, errText, t as t0, useT, type Key, type Lang } from "../lib/i18n";
import { fullDate, size, when } from "../lib/format";
import { preview, setSoundPrefs, soundPrefs, type SoundPrefs, type VolKey } from "../lib/sound";
import { devices, level, noise, noiseOn, ptt, setDevice, setPtt, testMic } from "../call/engine";
import { pushOff, pushOn, pushState } from "../lib/push";
import { android, appVersion, autoUpdates, checkUpdate, desktop, useUpdate, type ShellPrefs } from "../lib/native";
import type { Prefs, Push } from "../lib/types";
import { Switch } from "../bencho/Switch";
import { Field } from "../bencho/Field";
import { Code } from "../bencho/Code";
import { Avatar, confirm, cx, IconBtn, Sheet, usePhone } from "../ui/ui";
import { Glide } from "../ui/Glide";
import { SkRows } from "../ui/Skeleton";
import { cropped, pickImage } from "../ui/image";
import { REASONS } from "./Dialogs";
import { Look, Motion, Scale, Sizes } from "./Look";
import { Medals } from "./Medals";
import { copy } from "./Message";
import { callBuddy } from "./buddy-open";
import { Bots } from "./Bots";
import { ActSettings } from "./Activity";
import { turn, useOffline } from "../lib/offline";
import { possible } from "../lib/copy";
import { OwnSounds } from "./SoundCut";

type Tab = "general" | "prefs" | "profile" | "medals" | "account" | "look" | "sound" | "notifications" | "privacy" | "devices" | "bots" | "feedback";
const TABS: [Tab, Key, typeof Bell, number][] = [["general", "tab_general", LayoutGrid, 210], ["prefs", "tab_prefs", SlidersHorizontal, 100], ["profile", "tab_profile", UserRound, 160], ["medals", "tab_medals", Medal, 60], ["account", "tab_account", KeyRound, 40], ["look", "tab_look", Palette, 285], ["sound", "tab_sound", Volume2, 330], ["notifications", "tab_notifications", Bell, 4], ["privacy", "tab_privacy", Shield, 130], ["devices", "tab_devices", MonitorSmartphone, 235], ["bots", "tab_bots", Bot, 190], ["feedback", "tab_feedback", MessageSquareHeart, 350]];
// What the search box knows: a setting's name and the page it is on.
const FIND: [Tab, Key[]][] = [["general", ["language", "shortcuts", "k_buddy", "old_ui"]], ["prefs", ["ui_scale", "text_size", "dense", "ava_shape", "motion", "pv_group", "pv_auto", "pv_friend", "pv_dm", "pv_receipts", "offl", "rp_title", "ring_place", "snd_all"]], ["profile", ["change_photo", "change_banner", "display_name", "about", "activity"]], ["medals", ["md_shown", "md_inv", "md_code", "md_locked"]], ["account", ["accounts", "add_account", "change_password", "change_email", "twofa", "export", "del_acc"]], ["look", ["theme", "studio", "workshop", "wallpaper"]],
  ["sound", ["snd_all", "snd_ui", "snd_msg", "snd_mention", "snd_ring", "snd_call", "cs_title", "cs_cut", "microphone", "speaker", "camera", "ring_place", "noise", "ptt"]], ["notifications", ["nt_push", "nt_dm", "nt_group", "nt_mention", "nt_call", "nt_preview", "nt_quiet", "alerts_show"]], ["privacy", ["blocked", "rp_hide"]], ["devices", ["devices_others"]], ["bots", ["new_bot", "mapp"]], ["feedback", ["fb_idea", "fb_problem", "fb_question", "fb_person"]]];
const PANES = { general: General, prefs: Preferences, profile: Profile, medals: Medals, account: Account, look: Look, sound: Sound, notifications: Notifications, privacy: Privacy, devices: Devices, bots: Bots, feedback: Feedback };
const open = (tab: string, replace = false) => go("/app/settings/" + tab, { replace });
const leave = async () => { if (await confirm(t0("sign_out_q"), t0("sign_out"))) void signOut(); };

// On a computer: a window over the chats. On a phone: a page, sections first.
export function Settings({ tab, onClose }: { tab: string; onClose?: () => void }) {
  const t = useT(), phone = !onClose, known = TABS.find((x) => x[0] === tab.split("-")[0]), cur = known ? known[0] : phone ? "" : "general", V = cur ? PANES[cur] : null, body = useRef<HTMLDivElement>(null), [hit, setHit] = useState("");
  useEffect(() => {   // found by search → point at it
    if (!hit) return; const i = setTimeout(() => { const el = [...(body.current?.querySelectorAll<HTMLElement>(".set-row b, .set h4, .set-btn") || [])].find((x) => x.textContent?.trim().startsWith(hit)), row = el?.closest<HTMLElement>(".set-row, .set"); row?.scrollIntoView({ block: "center" }); row?.classList.add("found"); setHit(""); setTimeout(() => row?.classList.remove("found"), 1800); }, 260);
    return () => clearTimeout(i);
  }, [hit, cur]);
  const nav = <Nav cur={cur} phone={phone} onHit={setHit} />, pane = V && <div className="set-body" data-pane={cur} key={cur} ref={body}><V /></div>;
  if (!phone) return <div className="set-wrap">{nav}<div className="set-main"><header><h3>{t(known ? known[1] : "tab_general")}</h3></header>{pane}</div></div>;
  return (
    <section className="page panel settings">
      <header className="page-head">{known && <IconBtn label={t("back")} tip={false} onClick={() => back("/app/settings")}><ArrowLeft size={21} /></IconBtn>}<h1>{known ? t(known[1]) : t("settings")}</h1></header>
      <div className="set-wrap">{known ? pane : <><Who />{nav}</>}</div>
    </section>
  );
}
export function SettingsWindow({ tab, open: on }: { tab: string; open: boolean }) {
  const t = useT(), keep = useRef(tab); if (on) keep.current = tab;
  return <Sheet open={on} onClose={() => back("/app")} title={t("settings")} className="setwin"><Settings tab={keep.current} onClose={() => back("/app")} /></Sheet>;
}
function Nav({ cur, phone, onHit }: { cur: string; phone: boolean; onHit: (s: string) => void }) {
  const t = useT(), [q, setQ] = useState(""), admin = useStore((s) => s.me!.admin), todo = useStore((s) => s.todo), x = q.trim().toLowerCase();
  const hits = x ? FIND.flatMap(([tab, keys]) => keys.filter((k) => t(k).toLowerCase().includes(x) || t(TABS.find((y) => y[0] === tab)![1]).toLowerCase().includes(x)).map((k) => [tab, k] as const)).slice(0, 14) : [];
  const pick = (tab: string, k: Key) => { open(tab, !phone); onHit(t(k)); if (phone) setQ(""); };
  return (
    <nav className="set-nav" aria-label={t("settings")}>{!phone && <Glide of="[aria-current]" />}
      <label className="find-in"><Search size={16} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("set_find")} aria-label={t("set_find")} onKeyDown={(e) => { if (e.key === "Enter" && hits[0]) pick(...hits[0]); if (e.key === "Escape" && q) { e.stopPropagation(); setQ(""); } }} />{q && <IconBtn label={t("close")} tip={false} className="small" onClick={() => setQ("")}><X size={15} /></IconBtn>}</label>
      {x ? (hits.length ? hits.map(([tab, k]) => { const [, l, Icon, h] = TABS.find((y) => y[0] === tab)!; return <button type="button" key={tab + k} onClick={() => pick(tab, k)}><Tile h={h}><Icon size={16} /></Tile><span>{t(k)}<small>{t(l)}</small></span></button>; }) : <p className="dim">{t("nothing_found")}</p>) : <>
        {TABS.map(([k, l, Icon, h]) => <a key={k} href={"/app/settings/" + k} aria-current={cur === k ? "page" : undefined} data-autofocus={cur === k || undefined} onClick={(e) => { e.preventDefault(); open(k, !phone); }}><Tile h={h}><Icon size={16} /></Tile><span>{t(l)}</span>{phone && <ChevronRight size={17} />}</a>)}
        {admin && <a href="/app/admin" onClick={(e) => { e.preventDefault(); go("/app/admin", { replace: !phone }); }}><Tile h={265}><Gauge size={16} /></Tile><span>{t("admin")}</span>{todo > 0 && <b className="badge">{todo}</b>}</a>}
        <button type="button" className="bad" onClick={leave}><Tile h={0}><LogOut size={16} /></Tile><span>{t("sign_out")}</span></button></>}
    </nav>
  );
}
export const Tile = ({ h, children }: { h: number; children: ReactNode }) => <i className="tile-ic" style={{ "--h": h } as React.CSSProperties}>{children}</i>;
// Phones: your card and the accounts on this device come first (on a computer they are behind your name).
function Who() {
  const t = useT(), me = useStore((s) => s.me!), [list, setList] = useState(accounts); useEffect(() => { void loadAccounts().then(setList); }, []);
  return (
    <div className="set-who"><button type="button" className="person-go" onClick={() => open("profile")}><Avatar login={me.login} name={me.name} size={62} status={me.status} /><span><b>{me.name}</b><small>&lrm;@{me.login}</small></span><ChevronRight size={18} /></button>
      <div className="acc-row" aria-label={t("switch_account")}>{list.filter((a) => a.login !== me.login).map((a) => <button key={a.login} type="button" onClick={() => void switchAccount(a.login)}><Avatar login={a.login} name={a.name} size={46} /><small>{a.name}</small></button>)}{list.length < MAX_ACCOUNTS && <button type="button" onClick={() => signedOut()}><i><Plus size={20} /></i><small>{t("add_account")}</small></button>}</div></div>
  );
}

// Keeping the latest chats on this device. On unless somebody turns it off.
function OfflineCard() {
  const t = useT(), o = useOffline(), ok = possible();
  const sub = !ok ? t("offl_no") : !o.on ? t("offl_d") : `${t("offl_have", { n: o.msgs, s: size(o.bytes) || "0 B" })} · ${o.busy ? t("offl_busy") : o.at ? t("offl_at", { t: when(o.at) }) : t("offl_busy")}`;
  return <Card title={t("offl_title")}><Row title={t("offl")} sub={sub}><Switch on={o.on} disabled={!ok} label={t("offl")} onChange={(on) => void turn(on)} /></Row>{o.on && <button type="button" className="set-btn" onClick={() => go("/app/downloads?tab=media")}><ImageIcon size={18} />{t("mt_open")}<ChevronRight size={17} /></button>}</Card>;
}
function Language() {
  const t = useT(), [lang, setL] = useState(getLang);
  return <div className="set lang-row"><Languages size={20} /><b>{t("language")}</b><label className="lang-pick"><select value={lang} aria-label={t("language")} onChange={(e) => { const k = e.target.value as Lang; setL(k); void setLang(k); }}>{(Object.entries(LANGS) as [Lang, string][]).map(([k, n]) => <option key={k} value={k} lang={k}>{n}</option>)}</select><ChevronDown size={17} /></label></div>;
}
// One page with what people change most, the way the old design had it. Everything here is also where it belongs by topic.
function Preferences() {
  const t = useT(), place = usePlace((s) => s.at), [snd, setSnd] = useState(() => soundPrefs().sound);
  return (
    <>
      <Sizes />
      <Card><Motion /><Row title={t("snd_all")}><Switch on={snd} label={t("snd_all")} onChange={(sound) => { setSoundPrefs({ sound }); setSnd(sound); }} /></Row><Row title={t("ring_place")}><select value={place} aria-label={t("ring_place")} onChange={(e) => setPlace(e.target.value as Place)}>{PLACES.map((k) => <option key={k} value={k}>{t(("ring_" + k) as Key)}</option>)}</select></Row></Card>
      <Reach />
      <OfflineCard />
      <ActSettings />
    </>
  );
}
const APPS = "/download";
function General() {
  const t = useT(), phone = usePhone(), me = useStore((s) => s.me!), [ban, setBan] = useState(true), [snd, setSnd] = useState(() => soundPrefs().sound), up = useUpdate();
  const tiles: [Key, typeof Bell, number, () => void][] = [["studio", Paintbrush, 285, () => open("look-studio", !phone)], ["test_mic", Mic, 330, () => open("sound", !phone)], ["tab_notifications", Bell, 4, () => open("notifications", !phone)], ["switch_account", UsersRound, 40, () => open("account", !phone)], ["tab_devices", MonitorSmartphone, 235, () => open("devices", !phone)], ["tab_feedback", MessageSquareHeart, 350, () => open("feedback", !phone)], ["find_people", UserRoundPlus, 160, () => go("/app/people")], ["k_buddy", CircleHelp, 100, () => { if (!phone) back("/app"); callBuddy(); }], ...(appVersion ? [] : [["sc_apps", Download, 210, () => window.open(APPS, "_blank", "noopener")] as [Key, typeof Bell, number, () => void]])];
  const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl";
  return (
    <>
      <Language />
      {!phone && <div className="hero"><span className="hero-ban">{ban && <img src={`/api/banner/${me.login}`} alt="" onLoad={(e) => { if (e.currentTarget.naturalWidth <= 1) setBan(false); }} onError={() => setBan(false)} />}</span><Avatar login={me.login} name={me.name} size={76} /><span className="hero-tx"><b>{me.name}</b><small>&lrm;@{me.login}</small></span><button type="button" className="btn small" onClick={() => open("profile", true)}>{t("edit_profile")}</button></div>}
      {up.version && <div className="set update"><Row title={t("update_ready", { v: up.version })} sub={up.state === "downloading" ? t("up_down", { n: up.pct }) : up.state === "installing" ? t("up_inst") : up.state === "needperm" ? t("up_perm") : up.state === "error" ? t("up_fail") : undefined}><button type="button" className="btn primary small" disabled={up.state === "downloading"} onClick={() => android?.installUpdate?.(up.apk)}>{t("update_now")}</button></Row></div>}
      <Card title={t("status")}><div className="seg" role="radiogroup" aria-label={t("status")}>{(["online", "dnd", "invisible"] as const).map((s) => <button key={s} type="button" role="radio" aria-checked={me.status === s} onClick={() => setStatus(s)}><i className="st in" data-st={s === "invisible" ? "offline" : s} />{t(s)}</button>)}</div></Card>
      <Card title={t("shortcuts")}><div className="tiles-g">{tiles.map(([k, Icon, h, run]) => <button key={k} type="button" onClick={run}><Tile h={h}><Icon size={19} /></Tile><span>{t(k)}</span></button>)}</div></Card>
      <OfflineCard />
      <Card title={t("quick")}><Scale /><Row title={t("snd_all")}><Switch on={snd} label={t("snd_all")} onChange={(sound) => { setSoundPrefs({ sound }); setSnd(sound); }} /></Row><Row title={t("old_ui")} sub={t("old_ui_d")}><button type="button" className="btn small" onClick={async () => { if (await act(api("/api/v2/ui", { classic: true }))) location.href = "/app"; }}>{t("old_ui_go")}</button></Row></Card>
      {!phone && <Card title={t("keys")}>{([["k_search", mod + " K"], ["settings", mod + " ,"], ["k_buddy", mod + " B"], ["k_edit", "↑"], ["k_close", "Esc"]] as [Key, string][]).map(([k, x]) => <Row key={k} title={t(k)}><span className="row">{x.split(" ").map((y) => <kbd key={y}>{y}</kbd>)}</span></Row>)}</Card>}
      <Card title="Dialog">{appVersion && <Row title={t("version", { v: appVersion })} sub={autoUpdates() ? t("up_auto") : undefined}><button type="button" className="btn small" onClick={() => void checkUpdate(true)}>{t("check_update")}</button></Row>}<a className="set-btn" href="/help" target="_blank" rel="noopener"><CircleHelp size={18} />{t("buddy_more")}</a></Card>
    </>
  );
}

const FB = [["idea", Lightbulb, 45], ["problem", Bug, 4], ["question", CircleHelp, 210], ["person", Flag, 330]] as const;
type Sent = { id: number; kind: string; text: string; status: string; reply: string | null; at: number };
function Feedback() {
  const t = useT(), [kind, setKind] = useState<(typeof FB)[number][0]>("idea"), [text, setText] = useState(""), [shot, setShot] = useState<File | null>(null), [url, setUrl] = useState(""), [who, setWho] = useState(""), [why, setWhy] = useState(""), [busy, setBusy] = useState(false), [list, setList] = useState<Sent[] | null>(null), under = useUnder();
  const get = () => api<{ items: Sent[] }>("/api/v2/feedback").then((r) => setList(r.items), () => setList([])); useEffect(() => { void get(); }, []);
  useEffect(() => { if (!shot) return setUrl(""); const u = URL.createObjectURL(shot); setUrl(u); return () => URL.revokeObjectURL(u); }, [shot]);
  const person = kind === "person", ready = person ? !!who.trim() && !!why : text.trim().length > 2;
  const send = async (e: FormEvent) => {
    e.preventDefault(); if (!ready || busy) return; setBusy(true);
    try {
      if (person) await api("/api/report", { target: who.trim().replace(/^@/, "").toLowerCase(), reason: why, description: text });
      else { const up = shot ? await upload(shot, { name: shot.name }).done : null; await api("/api/v2/feedback", { kind, text, upload: up?.id, where: under.view + (appVersion ? " · app " + appVersion : "") }); void get(); }
      toast({ kind: "ok", title: t(person ? "report_sent" : "fb_sent") }); setText(""); setShot(null); setWho(""); setWhy("");
    } catch (x) { fail(x); } setBusy(false);
  };
  return (
    <>
      <div className="fb-kinds" role="radiogroup" aria-label={t("tab_feedback")}>{FB.map(([k, Icon, h]) => <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)}><Tile h={h}><Icon size={20} /></Tile><span>{t(("fb_" + k) as Key)}</span></button>)}</div>
      <form className="set fb" onSubmit={send}>
        {person && <><Field label={t("username")} value={who} maxLength={25} autoCapitalize="none" spellCheck={false} onChange={(e) => setWho(e.target.value)} /><div className="radios" role="radiogroup" aria-label={t("report")}>{REASONS.map((r) => <label key={r}><input type="radio" name="why" checked={why === r} onChange={() => setWhy(r)} /><span>{t(("r_" + r) as Key)}</span></label>)}</div></>}
        <textarea className="plain" rows={5} maxLength={person ? 1000 : 4000} value={text} placeholder={t(person ? "report_ph" : (("fb_ph_" + kind) as Key))} aria-label={t("tab_feedback")} onChange={(e) => setText(e.target.value)} onPaste={(e) => { const f = [...e.clipboardData.files].find((x) => x.type.startsWith("image/")); if (f && !person) { e.preventDefault(); setShot(f); } }} />
        <div className="row fb-end">{!person && (shot ? <span className="fb-shot"><img src={url} alt="" /><button type="button" aria-label={t("remove")} onClick={() => setShot(null)}><X size={13} /></button></span> : <button type="button" className="btn ghost small" onClick={async () => { const f = await pickImage(); if (f) setShot(f); }}><ImagePlus size={16} /> {t("fb_shot")}</button>)}<button className={cx("btn", person ? "danger" : "primary")} disabled={!ready || busy}>{t(person ? "report" : "send")}</button></div>
      </form>
      {list === null ? <SkRows n={2} /> : list.length > 0 && <Card title={t("fb_mine")}>{list.map((f) => <article key={f.id} className="fb-it"><span><b>{t(("fb_" + f.kind) as Key)}</b><time>{when(f.at)}</time><i className="pill" data-s={f.status}>{t(("fb_" + f.status) as Key)}</i></span><p className="pre">{f.text}</p>{f.reply && <blockquote><small>{t("fb_answer")}</small>{f.reply}</blockquote>}</article>)}</Card>}
    </>
  );
}
export const Row = ({ title, sub, children }: { title: ReactNode; sub?: ReactNode; children?: ReactNode }) => <div className="set-row"><span><b>{title}</b>{sub && <small>{sub}</small>}</span>{children}</div>;
export const Card = ({ title, children }: { title?: string; children: ReactNode }) => <div className="set">{title && <h4>{title}</h4>}{children}</div>;

function Profile() {
  const t = useT(), me = useStore((s) => s.me!), v = useStore((s) => s.ava[me.login]), [name, setName] = useState(me.name), [about, setAbout] = useState(me.description), [activity, setAct] = useState(me.activity || ""), [ban, setBan] = useState(true);
  const save = async (e: FormEvent) => { e.preventDefault(); if (await act(api("/api/profile", { name, description: about, activity }), t("saved"))) void boot(); };
  const photo = async (k: "avatar" | "banner") => { const f = await pickImage(); if (!f) return; let x: string; try { x = k === "avatar" ? await cropped(f, 384) : await cropped(f, 1200, 400); } catch { return fail(new ApiError("bad_image", 0, null)); } if (await act(api("/api/profile", { [k]: x }), t("saved"))) { setBan(true); useStore.setState((s) => ({ ava: { ...s.ava, [me.login]: Date.now() } })); } };
  const clear = async (k: "avatar" | "banner") => { if (await act(api("/api/profile", { [k]: "" }))) { setBan(k !== "banner"); useStore.setState((s) => ({ ava: { ...s.ava, [me.login]: Date.now() } })); } };
  const dirty = name.trim() !== me.name || about !== me.description || activity !== (me.activity || "");
  return (
    <>
      <div className="me-card"><button type="button" className="me-ban" aria-label={t("change_banner")} onClick={() => photo("banner")}>{ban && <img src={`/api/banner/${me.login}?v=${v || 0}`} alt="" onLoad={(e) => { if (e.currentTarget.naturalWidth <= 1) setBan(false); }} onError={() => setBan(false)} />}<i><ImageIcon size={18} /></i></button>
        <button type="button" className="ava-edit" aria-label={t("change_photo")} onClick={() => photo("avatar")}><Avatar login={me.login} name={me.name} size={92} /><i><Camera size={20} /></i></button><span><b>{me.name}</b><small className="dim">&lrm;@{me.login}</small></span></div>
      <div className="row"><button type="button" className="btn ghost small" onClick={() => clear("avatar")}><Trash2 size={14} /> {t("remove_photo")}</button><button type="button" className="btn ghost small" onClick={() => clear("banner")}><Trash2 size={14} /> {t("remove_banner")}</button></div>
      <form onSubmit={save} className="stack"><Field label={t("display_name")} value={name} maxLength={32} required onChange={(e) => setName(e.target.value)} /><textarea className="plain" rows={3} maxLength={280} value={about} placeholder={t("about_ph")} aria-label={t("about")} onChange={(e) => setAbout(e.target.value)} /><Field label={t("activity")} value={activity} maxLength={80} onChange={(e) => setAct(e.target.value)} /><div className="row end"><button className="btn primary" disabled={!dirty || !name.trim()}>{t("save")}</button></div></form>
    </>
  );
}

function Account() {
  const t = useT(), me = useStore((s) => s.me!), [pw, setPw] = useState({ a: "", b: "", c: "" }), [mail, setMail] = useState(""), [list, setList] = useState(accounts); useEffect(() => { void loadAccounts().then(setList); }, []);
  const password = async (e: FormEvent) => { e.preventDefault(); if (pw.b !== pw.c) return; if (await act(api("/api/account/password", { current: pw.a, password: pw.b }), t("password_changed"))) setPw({ a: "", b: "", c: "" }); };
  return (
    <>
      <Card title={`${t("accounts")} ${list.length}/${MAX_ACCOUNTS}`}>{list.map((a) => <div key={a.login} className="person"><button type="button" className="person-go" disabled={a.login === me.login} onClick={() => void switchAccount(a.login)}><Avatar login={a.login} name={a.name} size={40} /><span><b>{a.name}</b><small>&lrm;@{a.login}{a.login === me.login ? " · " + t("now") : ""}</small></span></button>{a.login !== me.login && <IconBtn label={t("sign_out")} onClick={async () => { await dropAccount(a.login); setList(accounts()); }}><LogOut size={17} /></IconBtn>}</div>)}<button type="button" className="set-btn" disabled={list.length >= MAX_ACCOUNTS} onClick={() => signedOut()}><Plus size={18} /> {t(list.length >= MAX_ACCOUNTS ? "accounts_full" : "add_account")}</button></Card>
      <Card title={t("change_password")}><form className="stack" onSubmit={password}><input type="text" hidden autoComplete="username" defaultValue={me.login} /><Field label={t("current_password")} type="password" autoComplete="current-password" required value={pw.a} onChange={(e) => setPw({ ...pw, a: e.target.value })} /><Field label={t("new_password")} type="password" autoComplete="new-password" required minLength={6} value={pw.b} onChange={(e) => setPw({ ...pw, b: e.target.value })} /><Field label={t("password_again")} type="password" autoComplete="new-password" required value={pw.c} error={pw.c && pw.b !== pw.c ? t("password_mismatch") : undefined} onChange={(e) => setPw({ ...pw, c: e.target.value })} /><div className="row end"><button className="btn primary" disabled={!pw.a || !pw.b || pw.b !== pw.c}>{t("save")}</button></div></form></Card>
      <Card title={t("change_email")}><form className="stack" onSubmit={async (e) => { e.preventDefault(); if (await act(api("/api/account/email", { email: mail }), t("email_sent"))) setMail(""); }}><Field label={t("email")} type="email" autoComplete="email" required value={mail} onChange={(e) => setMail(e.target.value)} /><div className="row end"><button className="btn primary" disabled={!mail}>{t("save")}</button></div></form></Card>
      <TwoFa />
      <Card><a className="set-btn" href="/api/export" download><Download size={18} /> {t("export")}</a>{!me.admin && <DeleteAccount />}</Card>
      <p className="legal dim small">{([["/terms", "l_terms"], ["/privacy", "l_privacy"], ["/guidelines", "l_rules"]] as [string, Key][]).map(([h, k]) => <a key={h} href={h} target="_blank" rel="noopener">{t(k)}</a>)}</p>
    </>
  );
}
function DeleteAccount() {
  const t = useT(), [open, setOpen] = useState(false), [pw, setPw] = useState(""), [code, setCode] = useState<string | null>(null), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  const close = () => { if (busy) return; setOpen(false); setPw(""); setCode(null); setErr(""); };
  const submit = async (e: FormEvent) => {
    e.preventDefault(); if (busy) return; setBusy(true); setErr("");
    try { await api("/api/account/delete", { password: pw, ...(code ? { code: code.trim() } : {}) }); await accountGone(); }
    catch (x) { const c = x instanceof ApiError ? x.code : "server_error"; if (c === "totp_required") setCode(""); else setErr(c); setBusy(false); }
  };
  const codeBad = err === "totp_invalid";
  return (
    <><button type="button" className="set-btn danger" onClick={() => setOpen(true)}><Trash2 size={18} /> {t("del_acc")}</button>
      <Sheet open={open} onClose={close} title={t("del_acc")}><form className="stack" onSubmit={submit}><p><b>{t("del_acc_d")}</b></p><ul className="del-list"><li>{t("del_acc_1")}</li><li>{t("del_acc_2")}</li><li>{t("del_acc_3")}</li></ul><a className="btn small" href="/api/export" download><Download size={16} /> {t("export")}</a>
        <Field label={t("current_password")} type="password" autoComplete="current-password" required value={pw} onChange={(e) => { setPw(e.target.value); setErr(""); }} error={err && !codeBad ? errText(err) : undefined} />
        {code !== null && <Field label={t("del_acc_code")} inputMode="numeric" autoComplete="one-time-code" maxLength={6} required autoFocus value={code} onChange={(e) => { setCode(e.target.value); setErr(""); }} error={codeBad ? errText(err) : undefined} />}
        <div className="row end"><button type="button" className="btn" disabled={busy} onClick={close}>{t("cancel")}</button><button className="btn danger" disabled={!pw || busy || code === ""}>{busy ? <span className="spin" /> : t("del_acc")}</button></div></form></Sheet></>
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

function Sound() {
  const t = useT(), place = usePlace((s) => s.at), [p, setP] = useState(soundPrefs), [d, setD] = useState<MediaDeviceInfo[]>([]), [cur, setCur] = useState(devices), [nz, setNz] = useState(noiseOn), [hold, setHold] = useState(ptt), [test, setTest] = useState(false), bar = useRef<HTMLElement>(null), stop = useRef<(() => void) | null>(null);
  const put = (x: Partial<SoundPrefs>) => { setSoundPrefs(x); setP(soundPrefs()); };
  useEffect(() => { const f = () => navigator.mediaDevices?.enumerateDevices().then(setD, () => {}); void f(); navigator.mediaDevices?.addEventListener("devicechange", f); return () => { navigator.mediaDevices?.removeEventListener("devicechange", f); stop.current?.(); }; }, []);
  useEffect(() => { if (!test) return; let r = 0; const f = () => { if (bar.current) bar.current.style.transform = `scaleX(${Math.max(0.02, level("~test"))})`; r = requestAnimationFrame(f); }; f(); return () => cancelAnimationFrame(r); }, [test]);
  const tryMic = async () => { stop.current?.(); stop.current = await testMic(() => setCur(devices())); setTest(!!stop.current); if (stop.current) setD(await navigator.mediaDevices.enumerateDevices()); };
  const vols: [VolKey, Key][] = [["volMsg", "snd_msg"], ["volMention", "snd_mention"], ["volRing", "snd_ring"], ["volRingback", "snd_ringback"], ["volCall", "snd_call"]];
  const dev = (k: "mic" | "spk" | "cam", kind: MediaDeviceKind, l: Key) => { const list = d.filter((x) => x.kind === kind && x.deviceId && x.deviceId !== "default"); return <Row title={t(l)}><select value={list.some((x) => x.deviceId === cur[k]) ? cur[k] : ""} aria-label={t(l)} onChange={(e) => { void setDevice(k, e.target.value); setCur({ ...cur, [k]: e.target.value }); if (k === "mic" && stop.current) void tryMic(); }}><option value="">{t("default_dev")}</option>{list.map((x) => <option key={x.deviceId} value={x.deviceId}>{x.label || t(l)}</option>)}</select></Row>; };
  return (
    <>
      <Card title={t("snd_all")}><Row title={t("snd_all")}><Switch on={p.sound} label={t("snd_all")} onChange={(sound) => put({ sound })} /></Row>{vols.map(([k, l]) => <Row key={k} title={t(l)}><span className="range"><input type="range" min={0} max={1} step={0.05} disabled={!p.sound} value={p[k]} aria-label={t(l)} onChange={(e) => put({ [k]: Number(e.target.value) })} /><IconBtn label={t("play")} tip={false} className="small" onClick={() => void preview(k)}><Play size={15} /></IconBtn></span></Row>)}<Row title={t("snd_ui")} sub={t("snd_ui_d")}><Switch on={p.sndUi} label={t("snd_ui")} onChange={(sndUi) => put({ sndUi })} /></Row><Row title={t("snd_open")}><Switch on={p.sndOpenChat} label={t("snd_open")} onChange={(sndOpenChat) => put({ sndOpenChat })} /></Row><Row title={t("snd_quiet_call")}><Switch on={p.sndQuietInCall} label={t("snd_quiet_call")} onChange={(sndQuietInCall) => put({ sndQuietInCall })} /></Row></Card>
      <OwnSounds />
      <Card title={t("tab_sound")}>{dev("mic", "audioinput", "microphone")}{"setSinkId" in HTMLMediaElement.prototype && dev("spk", "audiooutput", "speaker")}{dev("cam", "videoinput", "camera")}
        <div className="mic-test"><button type="button" className="btn small" onClick={() => { if (!stop.current) return void tryMic(); stop.current(); stop.current = null; setTest(false); }}>{t(test ? "test_stop" : "test_mic")}</button><span><i ref={bar} /></span></div>
        <Row title={t("ring_place")}><select value={place} aria-label={t("ring_place")} onChange={(e) => setPlace(e.target.value as Place)}>{PLACES.map((k) => <option key={k} value={k}>{t(("ring_" + k) as Key)}</option>)}</select></Row><Row title={t("noise")}><Switch on={nz} label={t("noise")} onChange={(v) => { setNz(v); void noise(v); }} /></Row><Row title={t("ptt")}><Switch on={hold} label={t("ptt")} onChange={(v) => { setHold(v); setPtt(v); }} /></Row></Card>
    </>
  );
}

const phoneState = () => { try { return { on: true, full: true, ...JSON.parse(android?.notifState?.() || "{}") } as { on: boolean; full: boolean }; } catch { return { on: true, full: true }; } };
function Notifications() {
  const t = useT(), p = useStore((s) => s.push), key = useStore((s) => s.pushKey), [st, setSt] = useState<"on" | "off" | "blocked" | "none">("off"), [busy, setBusy] = useState(false), q = p.quiet || { on: false, from: "23:00", to: "08:00", tz: 0 };
  useEffect(() => { void pushState().then(setSt); }, []);
  const put = async (x: Partial<Push>) => { try { useStore.setState({ push: (await api<{ push: Push }>("/api/v2/push", x)).push }); } catch (e) { fail(e); } };
  const quiet = (x: object) => put({ quiet: { ...q, ...x, tz: new Date().getTimezoneOffset() } });
  const kinds: ["dm" | "group" | "mention" | "call" | "friend" | "invite", Key][] = [["dm", "nt_dm"], ["group", "nt_group"], ["mention", "nt_mention"], ["call", "nt_call"], ["friend", "nt_friend"], ["invite", "nt_invite"]];
  const [sp, setSp] = useState<ShellPrefs | null>(null), [ph, setPh] = useState(phoneState); useEffect(() => { void desktop?.prefs?.().then(setSp); const f = () => setPh(phoneState()); addEventListener("focus", f); document.addEventListener("visibilitychange", f); return () => { removeEventListener("focus", f); document.removeEventListener("visibilitychange", f); }; }, []);
  const shell = async (x: Partial<ShellPrefs>) => setSp((await desktop?.setPrefs?.(x)) || null);
  return (
    <>
      {desktop ? sp && <Card><Row title={t("nt_desktop")}><Switch on={sp.notify} label={t("nt_desktop")} onChange={(notify) => shell({ notify })} /></Row><Row title={t("nt_startup")}><Switch on={sp.startup} label={t("nt_startup")} onChange={(startup) => shell({ startup })} /></Row><Row title={t("nt_tray")}><Switch on={sp.tray} label={t("nt_tray")} onChange={(tray) => shell({ tray })} /></Row><Row title={t("nt_test")}><button type="button" className="btn small" disabled={!sp.notify} onClick={() => desktop?.test?.()}><Play size={14} /> {t("play")}</button></Row></Card>
        : android ? <Card><Row title={t("nt_push")} sub={t(ph.on ? "nt_push_d" : "nt_app_off")}>{ph.on ? <span className="pill" data-s="done">{t("twofa_on")}</span> : <button type="button" className="btn primary small" onClick={() => android?.openNotifSettings?.("app")}>{t("allow")}</button>}</Row>{!ph.full && <Row title={t("nt_full")} sub={t("nt_full_d")}><button type="button" className="btn primary small" onClick={() => android?.openNotifSettings?.("full")}>{t("allow")}</button></Row>}</Card>
        : <Card><Row title={t("nt_push")} sub={t(st === "blocked" ? "nt_blocked" : !key || st === "none" ? "nt_unsupported" : "nt_push_d")}><Switch on={st === "on"} disabled={busy || st === "blocked" || st === "none" || !key} label={t("nt_push")} onChange={async (v) => { setBusy(true); try { if (v) await pushOn(key); else await pushOff(); } catch (e) { fail(e); } setSt(await pushState()); setBusy(false); }} /></Row></Card>}
      <Card>{kinds.map(([k, l]) => <Row key={k} title={t(l)}><Switch on={p[k] !== false} label={t(l)} onChange={(v) => put({ [k]: v })} /></Row>)}<Row title={t("nt_preview")}><Switch on={p.preview !== false} label={t("nt_preview")} onChange={(preview) => put({ preview })} /></Row></Card>
      <Card><Row title={t("nt_quiet")}><Switch on={q.on} label={t("nt_quiet")} onChange={(on) => quiet({ on })} /></Row>{q.on && <div className="row times"><label>{t("from")} <input type="time" className="plain" value={q.from} onChange={(e) => e.target.value && quiet({ from: e.target.value })} /></label><label>{t("to")} <input type="time" className="plain" value={q.to} onChange={(e) => e.target.value && quiet({ to: e.target.value })} /></label></div>}</Card>
      <Card><Row title={t("alerts_show")} sub={t("alerts_show_d")}><Switch on={p.alerts !== false} label={t("alerts_show")} onChange={(v) => void showAlerts(v)} /></Row></Card>
    </>
  );
}
// Who can reach me, and how. In Preferences and in Privacy.
function Reach() {
  const t = useT(), p = useStore((s) => s.prefs), put = async (x: Partial<Prefs>) => { try { useStore.setState({ prefs: (await api<{ prefs: Prefs }>("/api/prefs", x)).prefs }); } catch (e) { fail(e); } };
  return <Card title={t("pv_who")}><Row title={t("pv_friend")}><select value={p.friendReq} aria-label={t("pv_friend")} onChange={(e) => put({ friendReq: e.target.value as Prefs["friendReq"] })}><option value="everyone">{t("pv_everyone")}</option><option value="fof">{t("pv_fof")}</option><option value="nobody">{t("pv_nobody")}</option></select></Row><Row title={t("pv_group")}><Switch on={p.groupAdd} label={t("pv_group")} onChange={(groupAdd) => put({ groupAdd })} /></Row><Row title={t("pv_auto")} sub={t("pv_auto_d")}><Switch on={p.groupAuto !== false} disabled={!p.groupAdd} label={t("pv_auto")} onChange={(groupAuto) => put({ groupAuto })} /></Row><Row title={t("pv_dm")}><Switch on={p.dmOpen} label={t("pv_dm")} onChange={(dmOpen) => put({ dmOpen })} /></Row><Row title={t("pv_receipts")} sub={t("pv_receipts_d")}><Switch on={p.readReceipts} label={t("pv_receipts")} onChange={(readReceipts) => put({ readReceipts })} /></Row></Card>;
}
function Privacy() {
  const t = useT();
  return (
    <>
      <Reach />
      <ActSettings />
      <Card><button type="button" className="set-btn" onClick={() => go("/app/people/blocked")}>{t("blocked")}<ChevronRight size={17} /></button></Card>
    </>
  );
}
type Session = { id: string; current: boolean; ua: string; ip: string; lastSeen: number; createdAt: number };
const device = (ua: string) => { const os = /iPhone|iPad/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac OS/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "", app = /Electron/i.test(ua) || /DialogApp/.test(ua) ? "Dialog" : /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : ""; return [app, os].filter(Boolean).join(" · ") || ua.slice(0, 40) || "?"; };
function Devices() {
  const t = useT(), [l, setL] = useState<Session[] | null>(null), get = () => api<{ sessions: Session[] }>("/api/sessions").then((r) => setL(r.sessions.sort((a, b) => Number(b.current) - Number(a.current) || b.lastSeen - a.lastSeen)), fail);
  useEffect(() => { void get(); }, []);
  return (
    <Card>{!l && <SkRows n={3} />}{(l || []).map((s) => <div key={s.id} className="person">{/Android|iPhone|iPad/.test(s.ua) ? <Smartphone size={22} /> : <MonitorSmartphone size={22} />}<span><b>{device(s.ua)}</b><small>{s.current ? t("devices_this") : t("devices_last", { t: s.lastSeen ? when(s.lastSeen) : fullDate(s.createdAt) })}{s.ip ? " · " + s.ip : ""}</small></span>{!s.current && <button type="button" className="btn small" onClick={async () => { await act(api("/api/sessions/revoke", { id: s.id })); void get(); }}>{t("revoke")}</button>}</div>)}
      {(l?.length || 0) > 1 && <button type="button" className={cx("set-btn", "bad")} onClick={async () => { if (await confirm(t("devices_others") + "?", t("sign_out"))) { await act(api("/api/sessions/revoke", { others: true })); void get(); } }}><LogOut size={18} /> {t("devices_others")}</button>}</Card>
  );
}
