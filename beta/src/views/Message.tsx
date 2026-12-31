import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Check, CheckCheck, Clock, Copy, CornerUpLeft, Download, Ellipsis, EyeOff, FileText, Flag, Forward, Link2, Lock, Pencil, Phone, PhoneMissed, PhoneOff, Pin, PinOff, Puzzle, RotateCw, SmilePlus, Star, StarOff, Trash2, Video, X, ImageIcon, Sticker, Wand2 } from "lucide-react";
import { act, discard, emit, hideForMe, on, patchRoom, preview, retry, toast, useStore } from "../lib/store";
import { api } from "../lib/api";
import { go } from "../lib/router";
import { mirrored, t, useT } from "../lib/i18n";
import { clock, exact, format, size } from "../lib/format";
import { bigEmoji, emo, Lone, loneEmoji, useEmoji } from "../lib/emoji";
import { decrypt } from "../lib/e2e";
import { ui } from "../lib/sound";
import type { Msg } from "../lib/types";
import { Chips, ReactionBar } from "../bencho/Reactions";
import { Avatar, closeMenu, confirm, cx, openMenu, useHold, type Item } from "../ui/ui";
import { ShareCard } from "./ShareCard";
import { note } from "../files/swarm";
import { addTorrent } from "../files/torrents";
import { Voice } from "./Voice";
import { OnceTile } from "./Once";
import { embedOf } from "../lib/embed";
import { aboutEmbed, EmbedCard, type Info } from "./Embed";
import { openDialog } from "./Dialogs";
import { openMedia } from "./Lightbox";
import { heavy, smallOf } from "../lib/picture";
import { openEmoji } from "./Emoji";
import { canEdit } from "../edit/open";
import { editSent, fileOf, makeSticker } from "../edit/ways";
import { isFav, loadStickers, setFav, useStickers } from "../lib/stickers";
import type { Mode } from "./Composer";
import { menuOf, plain as forPlugin, usePlug } from "../plugins/hooks";
import { Notes } from "../plugins/Slot";

export function SysLine({ m, k }: { m: Msg; k: string }) {
  const t = useT(), Icon = m.type === "call_missed" ? PhoneMissed : m.type === "call_ended" ? PhoneOff : m.type === "call_started" ? Phone : null;
  const text = m.type === "join" ? t("sys_join", { name: m.name }) : m.type === "leave" ? t("sys_leave", { name: m.name }) : m.type === "call_started" ? (m.fromLogin === useStore.getState().me?.login ? t("sys_call_you") : t("sys_call_started", { name: m.name })) : m.type === "call_missed" ? t("sys_call_missed") : t("sys_call_ended", { t: m.text });
  return <div className="sys" data-k={k} data-id={m.id} data-bad={m.type === "call_missed" || undefined}>{Icon && <Icon size={14} />}<span>{text}</span><time>{clock(m.ts)}</time></div>;
}

type P = { k: string; m: Msg; room: string; first: boolean; last: boolean; group: boolean; color?: string; mine: boolean; fav: boolean; seen: number; setMode: (m: Mode) => void };
export function Bubble({ k, m, room, first, last, group, color, mine, fav, seen, setMode }: P) {
  const t = useT(), me = useStore((s) => s.me!), row = useRef<HTMLDivElement>(null), swipe = useRef<{ x: number; y: number; on: boolean } | null>(null);
  const [born] = useState(() => !m.id || Date.now() - m.ts < 2500);
  const react = (e: string) => { closeMenu(); ui("react"); emit("msg-react", { id: m.id, emoji: e }); };
  const star = async () => { if (await act(api("/api/fav-message", { room, id: m.id, on: !fav }))) patchRoom(room, (r) => ({ favs: fav ? r.favs.filter((x) => x !== m.id) : [...r.favs, m.id] })); };
  const reply = () => setMode({ kind: "reply", m });
  // A webhook bot has no profile, only a card with its name and picture.
  const who = () => openDialog(m.hook ? { kind: "hook", id: m.id, hook: m.hook, name: m.name } : { kind: "profile", login: m.fromLogin! });
  function menu(e: { clientX: number; clientY: number } | HTMLElement) {
    if (!m.id) return; if (m.type === "sticker" && !useStickers.getState().mine) void loadStickers().catch(() => {});
    const r = useStore.getState().rooms[room], pinned = r?.pinned?.id === m.id, sel = String(getSelection() || ""), plain = m.type === "text", hook = !!m.hook && (r?.can.hooks || r?.hooks?.some((h) => h.id === m.hook)), all = mine || (r?.kind === "server" && r.can.moderate) || hook;
    const items: Item[] = [
      ...(r?.can.post ? [{ icon: <CornerUpLeft size={17} />, label: t("reply"), run: reply }] : []),
      ...(m.text && m.type !== "e2e" ? [{ icon: <Copy size={17} />, label: t("copy_text"), run: () => copy(sel || m.text) }] : []),
      ...((mine || hook) && plain ? [{ icon: <Pencil size={17} />, label: t("edit"), run: () => setMode({ kind: "edit", m }) }] : []),
      ...(m.type !== "e2e" && m.type !== "once" ? [{ icon: <Forward size={17} />, label: t("forward"), run: () => openDialog({ kind: "forward", m }) }] : []),
      ...(["image", "video"].includes(m.type) && m.media?.startsWith("/uploads/") && !/\.(gif|svg)$/i.test(m.media) && canEdit({ type: m.type + "/x" }) ? [...(r?.can.post ? [{ icon: <Wand2 size={17} />, label: t("ed_send"), run: () => void editSent(m, room) }] : []), ...(m.type === "image" ? [{ icon: <Sticker size={17} />, label: t("stk_make"), run: () => void fileOf(m.media!, m.mediaName || "photo.jpg").then(makeSticker, () => toast({ kind: "error", title: t("ed_bad") })) }] : [])] : []),
      ...(m.type === "sticker" && m.media?.startsWith("/uploads/") ? [{ icon: <Sticker size={17} />, label: t(isFav(m.media) ? "stk_unfav" : "stk_fav"), run: () => void setFav(m.media!, m.mediaName || "", !isFav(m.media!)) }] : []),
      { icon: fav ? <StarOff size={17} /> : <Star size={17} />, label: t(fav ? "unstar" : "star"), run: star },
      ...(r?.can.pin ? [{ icon: pinned ? <PinOff size={17} /> : <Pin size={17} />, label: t(pinned ? "unpin_msg" : "pin_msg"), run: () => act(api("/api/pin", { room, id: pinned ? null : m.id })) }] : []),
      // A DM's address is "the other person", so it would point somewhere else for whoever gets it.
      ...(group && r ? [{ icon: <Link2 size={17} />, label: t("copy_link"), run: () => copy(`${location.origin}${r.link.replace("/app/", "/go/")}?m=${m.id}`) }] : []),
      ...(m.type === "e2e" ? [] : menuOf("message").map((x) => ({ icon: <Puzzle size={17} />, label: x.text, run: () => x.run(forPlugin(m, me.login)) }))),
      "-", ...(!mine && m.fromLogin ? [{ icon: <Flag size={17} />, label: t("report"), danger: true, run: () => openDialog({ kind: "report", login: m.fromLogin!, name: m.name, room, m }) }] : []),
      { icon: <EyeOff size={17} />, label: t("del_me"), danger: true, run: async () => { if (await confirm(t("del_me_q"), t("del"))) { ui("del"); void hideForMe(room, m.id); } } },
      ...(all ? [{ icon: <Trash2 size={17} />, label: t("del_all"), danger: true, run: async () => { if (await confirm(t("del_confirm"), t("del"))) { ui("del"); emit("msg-delete", { id: m.id }); } } }] : []),
    ];
    openMenu(e, items, <ReactionBar mine={Object.entries(m.reactions || {}).filter(([, l]) => l.includes(me.login)).map(([x]) => x)} onPick={react} onMore={() => { closeMenu(); openEmoji(row.current!.querySelector<HTMLElement>(".bub") || row.current!, react); }} />);
  }
  const hold = useHold(menu);
  // Swipe right to reply (touch); left in a mirrored language.
  const drag = (dx: number) => { const el = row.current?.querySelector<HTMLElement>(".bub-wrap"); if (el) { el.style.transition = dx ? "none" : ""; el.style.translate = dx ? (mirrored() ? -dx : dx) + "px" : ""; el.toggleAttribute("data-ready", dx > 54); } };
  const touch = {
    onTouchStart: (e: React.TouchEvent) => { const p = e.touches[0]; swipe.current = { x: p.clientX, y: p.clientY, on: false }; },
    onTouchMove: (e: React.TouchEvent) => { const s = swipe.current, p = e.touches[0]; if (!s || !m.id) return; const dx = (p.clientX - s.x) * (mirrored() ? -1 : 1), dy = Math.abs(p.clientY - s.y); if (!s.on && dy > 10) { swipe.current = null; return; } if (dx > 14 && dx > dy * 2) s.on = true; if (s.on) drag(Math.min(76, Math.max(0, dx - 14) * 0.7)); },
    onTouchEnd: () => { const s = swipe.current; swipe.current = null; if (!s?.on) return; const ready = row.current?.querySelector(".bub-wrap")?.hasAttribute("data-ready"); drag(0); if (ready && useStore.getState().rooms[room]?.can.post) { navigator.vibrate?.(8); reply(); } },
    onTouchCancel: () => { swipe.current = null; drag(0); },
  };
  const mark = usePlug((s) => (m.id ? s.marks[m.id] : undefined)), changed = mark?.text !== undefined && mark.text !== m.text; if (mark?.hide) return null;
  const bare = m.type === "sticker" || (m.type === "text" && !m.replyTo && !m.fwdName && bigEmoji(m.text)), media = ["image", "video", "gif"].includes(m.type);
  return (
    <div ref={row} className={cx("msg", mine && "mine", first && "first", last && "last", born && "born")} data-k={k} data-id={m.id || undefined} data-type={m.type} style={mark?.color ? ({ "--plg": mark.color } as React.CSSProperties) : undefined} data-plg={mark?.color ? "" : undefined}>
      {group && !mine && <span className="msg-ava">{last && <button type="button" tabIndex={-1} aria-label={m.name} onClick={who}><Avatar login={m.fromLogin || undefined} hook={m.hook} name={m.name} size={34} /></button>}</span>}
      <div className="bub-wrap" {...touch}>
        <div className={cx("bub", bare && "bare", media && "media", media && !m.text && !m.replyTo && !m.fwdName && "only")} {...hold}>
          {group && !mine && first && <button type="button" className="who" data-role={color ? "" : undefined} style={{ "--h": hue(m.fromLogin || m.name), "--rc": color } as React.CSSProperties} onClick={who}>{m.name}{m.hook && <em className="tag">{t("sv_tag")}</em>}</button>}
          {m.fwdName && <span className="fwd"><Forward size={13} /> {t("forwarded", { name: m.fwdName })}</span>}
          {!!m.replyTo && <button type="button" className="quote" onClick={() => { const l = useStore.getState().rooms[room]?.link; if (l && m.replyType) go(`${l}?m=${m.replyTo}`, { replace: true }); }}><b>{m.replyName || "…"}</b><span>{m.replyType ? emo(preview({ type: m.replyType, text: m.replyText })) : t("quote_gone")}</span></button>}
          <Body m={changed ? { ...m, text: mark.text! } : m} me={me.login} room={room} big={bare} />{mark?.notes && <Notes l={mark.notes} />}
          <span className="meta" title={m.id ? exact(m.ts) : undefined}>{changed && <span className="plg-by" title={mark.by}><Puzzle size={11} aria-label={t("pl_changed", { name: mark.by })} /></span>}{fav && <Star size={11} fill="currentColor" aria-label={t("favourites")} />}{m.edited && <i>{t("edited")}</i>}<time>{clock(m.ts)}</time>{mine && <Ticks state={m.state} seen={seen} />}</span>
        </div>
        {m.id > 0 && <div className="bub-tools"><button type="button" aria-label={t("react")} onClick={(e) => openEmoji(e.currentTarget, react)}><SmilePlus size={16} /></button><button type="button" aria-label={t("reply")} onClick={reply}><CornerUpLeft size={16} /></button><button type="button" aria-label={t("more")} onClick={(e) => menu(e.currentTarget)}><Ellipsis size={16} /></button></div>}
        <span className="swipe-ic" aria-hidden="true"><CornerUpLeft size={17} /></span>
      </div>
      {m.state === "failed" && <div className="failed" role="alert"><span>{m.error || t("msg_failed")}</span><button type="button" onClick={() => retry(m.localId!)}><RotateCw size={14} /> {t("retry")}</button><button type="button" onClick={() => discard(m.localId!)}><Trash2 size={14} /> {t("remove")}</button></div>}
      {m.buttons && <Buttons m={m} />}
      {m.reactions && <Chips reactions={m.reactions} me={me.login} names={(l) => useStore.getState().rooms[room]?.members?.find((x) => x.login === l)?.name || (l === me.login ? me.name : useStore.getState().rooms[room]?.login === l ? useStore.getState().rooms[room].name : l)} onToggle={react} />}
    </div>
  );
}
const hue = (n: string) => [...n].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
export function copy(s: string) { navigator.clipboard.writeText(s).then(() => toast({ kind: "ok", title: t("copied") }), () => toast({ kind: "error", title: t("e_server_error") })); }
function Ticks({ state, seen }: { state?: string; seen: number }) {
  const t = useT();
  if (state === "failed") return <X size={14} aria-label={t("msg_failed")} />;
  if (state === "sending" || !seen) return <Clock size={12} aria-label={t("sending")} />;
  return seen === 1 ? <Check size={15} aria-label={t("sent")} /> : <CheckCheck size={15} className={seen === 3 ? "seen" : undefined} aria-label={t(seen === 3 ? "seen" : "delivered")} />;
}

function Body({ m, me, room, big }: { m: Msg; me: string; room: string; big: boolean }): ReactNode {
  useEmoji((s) => s.set); const t = useT(), src = m.blob || m.media || "", cap = m.text ? <div className="txt">{format(m.text, me)}</div> : null;
  const up = m.state === "sending" && m.progress !== undefined ? <Progress p={m.progress} id={m.localId!} /> : null;
  switch (m.type) {
    case "once": return <><OnceTile m={m} mine={m.fromLogin === me} />{up}</>;
    case "e2e": return <Secret env={m.text} me={me} />;
    case "image": case "gif": return <><div className="pic"><button type="button" aria-label={t("photo")} onClick={() => openMedia(room, m.id || 0, src)}><Photo m={m} src={src} /></button>{up}</div>{cap}</>;
    case "sticker": return <button type="button" className="stick-go" aria-label={m.mediaName || t("sticker")} onClick={() => openDialog({ kind: "sticker", m })}><img className="stick" src={src} alt={m.mediaName || t("sticker")} loading="lazy" /></button>;
    case "video": return <><div className="pic"><Clip m={m} src={src} />{up}</div>{cap}</>;
    case "audio": return m.mediaName === "voice" ? <><Voice src={src} id={m.id} />{up}</> : <><div className="song"><b>{m.mediaName}</b><audio src={src} controls preload="none" />{up}</div>{cap}</>;
    case "text": return <><div className={cx("txt", big && "big")}>{big && loneEmoji(m.text) ? <Lone e={m.text.trim()} /> : format(m.text, me)}</div>{!big && m.id > 0 && <LinkCard text={m.text} id={m.id} />}</>;
    default: if (src.startsWith("share:")) return <><ShareCard m={m} room={room} mine={m.fromLogin === me} />{cap}</>;
      return <><div className="doc">{up || <a className="doc-ic" href={src} onClick={() => note(m, useStore.getState().rooms[room]?.link || "")} download={m.mediaName || "file"} aria-label={`${t("download")} ${m.mediaName || ""}`}><FileText size={22} className="a" /><Download size={20} className="b" /></a>}<span><b>{m.mediaName || t("file")}</b><small>{size(m.mediaSize)}{up && (m.mediaSize || 0) > useStore.getState().maxFile && ` · ${t("big_prep")} ${Math.round((m.progress || 0) * 100)}%`}</small>{m.id > 0 && /\.torrent$/i.test(m.mediaName || "") && <button type="button" className="btn small" onClick={() => addTorrent({ url: src })}>{t("tor_open")}</button>}</span></div>{cap}</>;
  }
}
// A heavy picture shows its smaller copy. Without one (sent by something else) it waits for a press.
function Photo({ m, src }: { m: Msg; src: string }) {
  const t = useT(), [none, setNone] = useState(false), alt = m.mediaName || t("photo"), live = useStore((s) => s.live), big = heavy(m); useEffect(() => { if (live) setNone(false); }, [live]); if (m.blob) return <img src={src} alt={alt} loading="lazy" decoding="async" />;
  return none ? <span className="pic-big"><ImageIcon size={26} />{size(m.mediaSize)}</span> : <img src={big ? smallOf(m) : src} alt={alt} loading="lazy" decoding="async" onError={() => setNone(true)} />;
}
// Videos are not kept for offline: without a connection a card says so instead of a player that loads forever.
function Clip({ m, src }: { m: Msg; src: string }) {
  const [bad, setBad] = useState(false), live = useStore((s) => s.live); useEffect(() => { if (live) setBad(false); }, [live]);
  return bad && !live ? <span className="pic-big"><Video size={26} />{size(m.mediaSize)}</span> : <video src={src} controls preload="metadata" playsInline onError={() => setBad(true)} />;
}
function Progress({ p, id }: { p: number; id: string }) {
  const t = useT(), r = 17, c = 2 * Math.PI * r;
  return <button type="button" className="prog" aria-label={`${t("upload_cancel")} (${Math.round(p * 100)}%)`} onClick={() => discard(id)}><svg viewBox="0 0 40 40"><circle cx="20" cy="20" r={r} /><circle cx="20" cy="20" r={r} style={{ strokeDasharray: c, strokeDashoffset: c * (1 - Math.max(0.03, p)) }} /></svg><X size={16} /></button>;
}
function Secret({ env, me }: { env: string; me: string }) {
  const t = useT(), [s, set] = useState<string | null | undefined>(undefined);
  useEffect(() => { let on = true; decrypt(env).then((x) => on && set(x), () => on && set(null)); return () => { on = false; }; }, [env]);
  return <div className="txt secret">{s === undefined ? <span className="dim">…</span> : s === null ? <span className="dim"><EyeOff size={14} /> {t("secret_locked")}</span> : <>{format(s, me)}<Lock size={11} className="lk" aria-label={t("encrypted")} /></>}</div>;
}

// A small card for the first outside link; the server fetches the page, not this device.
type Card = { title?: string; description?: string; site?: string; image?: string };
const cards = new Map<string, Promise<Card>>();
function LinkCard({ text, id }: { text: string; id: number }) {
  const url = /https?:\/\/[^\s<>"']+/.exec(text)?.[0].replace(/[.,!?;:)\]]+$/, ""), [c, set] = useState<Card | null>(null), [inf, setInf] = useState<Info | null>(null), em = useMemo(() => (url ? embedOf(url) : null), [url]), ref = useRef<HTMLSpanElement>(null), ours = !url || url.startsWith(location.origin);
  useEffect(() => {
    if (ours || !ref.current) return; let live = true;
    const o = new IntersectionObserver(([e]) => { if (!e.isIntersecting) return; o.disconnect(); if (em) return void aboutEmbed(em.key).then((x) => { if (!live) return; if (x.title) setInf(x); else plain(); }); plain(); }, { rootMargin: "300px" });
    const plain = () => { let p = cards.get(url!); if (!p) cards.set(url!, (p = api<Card>("/api/link-preview?url=" + encodeURIComponent(url!)).catch(() => ({})))); void p.then((x) => { if (live && x.title) set(x); }); };
    o.observe(ref.current); return () => { live = false; o.disconnect(); };
  }, [url, ours, em]);
  if (ours) return null; if (em && inf) return <EmbedCard e={em} i={inf} url={url!} id={id} />;
  return c ? <a className="card" href={url} target="_blank" rel="noopener noreferrer"><small>{c.site}</small><b>{c.title}</b>{c.description && <span>{c.description}</span>}</a> : <span ref={ref} />;
}

// Inline keyboards from bots.
let waiting: (() => void) | null = null;
on("cb-answer", (a) => { waiting?.(); waiting = null; if (a?.text) toast({ kind: "info", title: String(a.text) }); });
function Buttons({ m }: { m: Msg }) {
  const [busy, setBusy] = useState("");
  return <div className="kb">{m.buttons!.map((r, i) => <div key={i}>{r.map((b, j) => b.u ? <a key={j} className="btn small" href={/^https?:\/\//i.test(b.u) ? b.u : undefined} target="_blank" rel="noopener noreferrer">{b.t}</a> : <button key={j} type="button" className="btn small" disabled={busy === b.d} onClick={() => { setBusy(b.d!); waiting = () => setBusy(""); setTimeout(() => setBusy(""), 6000); emit("callback-query", { id: m.id, data: b.d }); }}>{b.t}</button>)}</div>)}</div>;
}
