// "Playing Portal 2, 1:24:03" and "Listening to Spotify": the cards on a profile, the short line in lists,
// the question asked once in the computer app, and the settings.
import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Clapperboard, ExternalLink, Gamepad2, Music2, Pencil, Plus, Trash2 } from "lucide-react";
import { getLang, useT } from "../lib/i18n";
import { aboutGame, actLine, clock, doing, getShare, setAct, setShare, shell, songLink, useAct, type Act, type Game, type Share } from "../lib/activity";
import { fail, useStore } from "../lib/store";
import { Avatar, IconBtn, Sheet, useTick } from "../ui/ui";
import { Card, Row } from "./Settings";
import { Switch } from "../bencho/Switch";

const ICON = { playing: Gamepad2, listening: Music2, watching: Clapperboard };
// Beside a name in a list: just the sign, with the whole line as its hint.
export function ActSign({ login }: { login?: string }) { const l = useAct(doing(login)), t = useT(), a = l[0]; if (!a) return null; const I = ICON[a.type]; return <span className="act-sign" data-type={a.type} title={l.map(actLine).join("\n")} aria-label={a.type === "listening" ? t("rp_listening", { name: actLine(a) }) : actLine(a)} role="img"><I size={14} /></span>; }
export function ActLine({ a }: { a: Act }) { const I = ICON[a.type]; return <span className="act-line" data-type={a.type}><I size={13} aria-hidden="true" /><span>{actLine(a)}</span></span>; }

function Pic({ a }: { a: Act }) {
  const src = a.steam ? `https://cdn.cloudflare.steamstatic.com/steam/apps/${a.steam}/header.jpg` : a.cover ? `https://i.scdn.co/image/${a.cover}` : "", [bad, setBad] = useState(""), I = ICON[a.type];
  return <span className="act-pic" data-type={a.type}>{src && bad !== src ? <img src={src} alt="" referrerPolicy="no-referrer" loading="lazy" draggable={false} onError={() => setBad(src)} /> : <I size={26} />}</span>;
}
// `still`: only an example, nothing to open or to ask about.
export function ActCard({ a, still }: { a: Act; still?: boolean }) {
  const t = useT(); useTick(1000);
  const gone = Date.now() - a.since, song = a.type === "listening", len = a.len || 0, to = a.type === "listening" && !still ? songLink(a) : null, lang = getLang(), [g, setG] = useState<Game | null>(null);
  useEffect(() => { if (a.type !== "playing" || still) return; let on = true; setG(null); void aboutGame(a).then((x) => on && setG(x)); return () => { on = false; }; }, [a.type, a.name, a.steam, lang, still]);
  const steam = a.steam || g?.steam, body = <>
      <Pic a={steam && !a.steam ? { ...a, steam } : a} />
      <span className="act-text">
        <small>{song ? (a.name && a.name !== "Music" ? t("rp_listening", { name: a.name }) : t("rp_music")) : t(a.type === "playing" ? "rp_play" : "rp_watch")}</small>
        <b>{song ? a.detail || a.name : a.name}</b>
        {(song ? a.by : a.detail) && <span>{song ? a.by : a.detail}</span>}
        {len > 0 ? <span className="act-bar"><i><u style={{ width: Math.min(100, (gone / len) * 100) + "%" }} /></i><em>{clock(Math.min(gone, len))}</em><em>{clock(len)}</em></span> : !song && <em className="act-time">{clock(gone)}</em>}
      </span></>;
  if (to) return <a className="act-card act-go" data-type={a.type} href={to.url} target="_blank" rel="noopener noreferrer" title={t("em_open", { name: to.site })}>{body}<ExternalLink className="act-out" size={17} aria-label={t("em_open", { name: to.site })} /></a>;
  return <div className="act-card" data-type={a.type}>{body}{!still && a.type === "playing" && (g?.text || steam) && <div className="act-more">{g?.text && <p>{g.text}{g.from === "Wikipedia" && <small> {g.from}</small>}</p>}{steam && <a className="btn small" href={"https://store.steampowered.com/app/" + steam} target="_blank" rel="noopener noreferrer"><ExternalLink size={15} />{t(g?.free ? "game_free" : "game_steam")}</a>}</div>}</div>;
}
export function ActCards({ login }: { login: string }) {
  const l = useAct(doing(login));
  return <AnimatePresence initial={false}>{l.map((a) => <motion.div key={a.type} className="act-wrap" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.22 }}><ActCard a={a} /></motion.div>)}</AnimatePresence>;
}

// Once, in the computer app. Nothing is looked at before the answer.
export function ActAsk() {
  const t = useT(), open = useAct((s) => s.ask), [ago] = useState(() => Date.now() - 4983e3);
  const answer = (on: boolean) => { useAct.setState({ ask: false }); void setAct("set", { asked: true, games: on, music: on }); if (on) void setShare({ on: true }).catch(fail); };
  return (
    <Sheet open={open} onClose={() => answer(false)} title={t("rp_ask")} className="ask act-ask">
      <ActCard a={{ type: "playing", name: "Portal 2", since: ago, steam: 620 }} still />
      <p>{t("rp_ask_d")}</p>
      <div className="row end"><button type="button" className="btn ghost" onClick={() => answer(false)}>{t("not_now")}</button><button type="button" data-autofocus className="btn primary" onClick={() => answer(true)}>{t("rp_yes")}</button></div>
    </Sheet>
  );
}

export function ActSettings() {
  const t = useT(), p = useAct((s) => s.prefs), friends = useStore((s) => s.people.friends), [sh, setSh] = useState<Share | null>(null);
  useEffect(() => { let on = true; getShare().then((x) => on && setSh(x), () => {}); return () => { on = false; }; }, []);
  const put = async (x: Parameters<typeof setShare>[0], next: Share) => { const old = sh; setSh(next); try { await setShare(x); } catch (e) { setSh(old); fail(e); } };
  if (!sh) return null; const people = friends.filter((f) => !f.bot);
  return (
    <Card title={t("rp_title")}>
      <Row title={t("rp_on")} sub={shell ? undefined : t("rp_app")}><Switch on={sh.on} label={t("rp_on")} onChange={(on) => put({ on }, { ...sh, on })} /></Row>
      {sh.on && shell && p && <>
        <Row title={t("rp_games")} sub={t("rp_games_d")}><Switch on={p.games} label={t("rp_games")} onChange={(games) => setAct("set", { games, asked: true })} /></Row>
        <Row title={t("rp_songs")} sub={t("rp_songs_d")}><Switch on={p.music} label={t("rp_songs")} onChange={(music) => setAct("set", { music, asked: true })} /></Row>
        {p.games && <><Row title={t("rp_mine")} sub={t("rp_mine_d")}><button type="button" className="btn small" onClick={() => void setAct("add")}><Plus size={15} />{t("rp_add")}</button></Row>
          {p.mine.map((g) => <Mine key={g.exe} g={g} />)}</>}
      </>}
      {sh.on && people.length > 0 && <><Row title={t("rp_hide")} sub={t("rp_hide_d")} /><div className="act-hide">{people.map((f) => { const off = sh.hidden.includes(f.login); return <button key={f.login} type="button" className="chip" aria-pressed={off} onClick={() => put({ target: f.login, hidden: !off }, { ...sh, hidden: off ? sh.hidden.filter((x) => x !== f.login) : [...sh.hidden, f.login] })}><Avatar login={f.login} name={f.name} size={24} />{f.name}</button>; })}</div></>}
    </Card>
  );
}
function Mine({ g }: { g: { exe: string; name: string } }) {
  const t = useT(), [name, setName] = useState<string | null>(null), save = () => { if (name?.trim() && name.trim() !== g.name) void setAct("rename", { exe: g.exe, name: name.trim() }); setName(null); };
  return <div className="person act-mine"><Gamepad2 size={20} />{name === null ? <span><b>{g.name}</b><small>{g.exe}</small></span> : <input className="plain" autoFocus value={name} maxLength={64} aria-label={t("rename")} onChange={(e) => setName(e.target.value)} onBlur={save} onKeyDown={(e) => { if (e.key === "Enter") save(); if (e.key === "Escape") { e.stopPropagation(); setName(null); } }} />}<IconBtn label={t("rename")} onClick={() => setName(g.name)}><Pencil size={16} /></IconBtn><IconBtn label={t("remove")} onClick={() => void setAct("drop", g.exe)}><Trash2 size={16} /></IconBtn></div>;
}
