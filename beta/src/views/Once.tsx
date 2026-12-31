// Pictures, films and voice messages that can be looked at once (server: once.js). The press asks for them with a key made up
// here; the server gives them to that key only, and deletes them when the last person is done.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { Pause, Play, RotateCw, X } from "lucide-react";
import { create } from "zustand";
import { api, ApiError } from "../lib/api";
import { useT, errText, type Key } from "../lib/i18n";
import { on, patchMsg } from "../lib/store";
import { desktop, android } from "../lib/native";
import { dur } from "../lib/format";
import type { Msg } from "../lib/types";
import { guard } from "../plugins/hooks";
import { cx, IconBtn, Spinner } from "../ui/ui";

const KIND: Record<string, Key> = { image: "photo", video: "video", audio: "voice_msg" };
export const One = ({ size = 18 }: { size?: number }) => <i className="one" style={{ width: size, height: size, fontSize: size * 0.58 }} aria-hidden="true">1</i>;
export function OneSwitch({ on: is, set, className }: { on: boolean; set: (v: boolean) => void; className?: string }) {
  const t = useT(); return <button type="button" role="switch" aria-checked={is} aria-label={t("once")} title={t("once_d")} className={cx("one-sw", className)} onClick={() => set(!is)}><One size={20} /><span>{t("once")}</span></button>;
}

const useOnce = create<{ m: Msg | null }>(() => ({ m: null })), keys = new Map<number, string>();
on("once", (x: { id: number; room: string; seen?: boolean; by?: { login: string; name: string } }) => patchMsg(x.id, (m) => ({ once: x.by ? { ...m.once, by: [...(m.once?.by || []).filter((p) => p.login !== x.by!.login), x.by] } : { ...m.once, seen: true } })));

export function OnceTile({ m, mine }: { m: Msg; mine: boolean }) {
  const t = useT(), o = m.once || {}, by = o.by || [], over = mine || o.seen || o.gone, me = useOnce((s) => s.m?.id === m.id);
  const sub = mine ? (by.length ? t("once_by", { names: by.map((p) => p.name).join(", ") }) : t(o.gone ? "once_gone" : "once_wait")) : o.seen ? t("once_seen") : t(o.gone ? "once_gone" : "once_open");
  const inside = <><span className="once-ic"><One size={38} /></span><span><b>{t(KIND[m.mediaName || ""] || "photo")}</b><small>{sub}</small></span></>;
  return over || !m.id ? <div className="once" data-over={o.seen || o.gone || by.length > 0 || undefined}>{inside}</div> : <button type="button" className="once" disabled={me} onClick={() => useOnce.setState({ m })}>{inside}</button>;
}

export function OnceViewer() { const m = useOnce((s) => s.m); return createPortal(<AnimatePresence>{m && <Box key={m.id} m={m} />}</AnimatePresence>, document.body); }
function Box({ m }: { m: Msg }) {
  const t = useT(), root = useRef<HTMLDivElement>(null), el = useRef<HTMLMediaElement | null>(null), [x, setX] = useState<{ url: string; kind: string; text: string } | null>(null), [bad, setBad] = useState<{ text: string; again: boolean } | null>(null), [run, setRun] = useState(false), [at, setAt] = useState([0, 0]), live = useRef(true), told = useRef(false);
  const close = () => useOnce.setState({ m: null }), key = keys.get(m.id) || (() => { const k = crypto.randomUUID(); keys.set(m.id, k); return k; })();
  async function load() {
    setBad(null);
    try {
      const i = await api<{ kind: string; text: string }>(`/api/v2/once/${m.id}/open`, { key }), r = await fetch(`/api/v2/once/${m.id}/file?key=${key}`, { cache: "no-store" });
      if (!r.ok) throw new ApiError((await r.json().catch(() => ({}))).error || "network", r.status, null); const url = URL.createObjectURL(await r.blob()); if (!live.current) return URL.revokeObjectURL(url); setX({ url, ...i });
    } catch (e) { const c = e instanceof ApiError ? e.code : "network"; if (live.current) setBad({ text: errText(c), again: !/^once/.test(c) }); if (c === "once_seen") patchMsg(m.id, (y) => ({ once: { ...y.once, seen: true } })); if (c === "once_gone") patchMsg(m.id, (y) => ({ once: { ...y.once, gone: true } })); }
  }
  // It is on the screen: from now on the server has nothing to give any more.
  const shown = () => { if (told.current) return; told.current = true; void api(`/api/v2/once/${m.id}/done`, { key }).catch(() => {}); patchMsg(m.id, (y) => ({ once: { ...y.once, seen: true } })); };
  useEffect(() => {
    live.current = true; const back = document.activeElement as HTMLElement | null, free = guard(); root.current?.focus(); desktop?.secure?.(true); android?.secure?.(true); void load();
    const hide = () => { if (document.hidden) el.current?.pause(); }; document.addEventListener("visibilitychange", hide);
    return () => { live.current = false; free(); desktop?.secure?.(false); android?.secure?.(false); document.removeEventListener("visibilitychange", hide); back?.focus?.({ preventScroll: true }); };
  }, []);
  useEffect(() => () => { if (x) URL.revokeObjectURL(x.url); }, [x]);
  const press = () => { const a = el.current; if (!a) return; if (a.paused) void a.play().catch(() => {}); else a.pause(); };
  const media = { ref: (e: HTMLMediaElement | null) => { el.current = e; }, src: x?.url, autoPlay: true, onLoadedData: shown, onPlay: () => setRun(true), onPause: () => setRun(false), onEnded: close, onTimeUpdate: (e: React.SyntheticEvent<HTMLMediaElement>) => setAt([e.currentTarget.currentTime, Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0]), onError: () => setBad({ text: t("dl_cant_play"), again: false }) };
  return (
    <motion.div ref={root} className="lb once-box" role="dialog" aria-modal="true" aria-label={t("once")} tabIndex={-1} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }} onContextMenu={(e) => e.preventDefault()} onDragStart={(e) => e.preventDefault()} onKeyDown={(e) => { if (e.key === "Escape") close(); if (e.key === " " && x && x.kind !== "image") { e.preventDefault(); press(); } }}>
      <header><One size={26} /><span><b>{m.name}</b><small>{t("once_d")}</small></span><IconBtn label={t("close")} tip={false} onClick={close}><X size={21} /></IconBtn></header>
      {bad ? <div className="once-bad"><p>{bad.text}</p>{bad.again && <button type="button" className="btn" onClick={() => void load()}><RotateCw size={16} /> {t("retry")}</button>}</div> : !x ? <Spinner />
        : x.kind === "image" ? <img src={x.url} alt={t("photo")} draggable={false} onLoad={shown} onError={() => setBad({ text: t("dl_cant_play"), again: false })} />
        : <>{x.kind === "video" ? <video {...media} playsInline disablePictureInPicture onClick={press} /> : <audio {...media} />}
          {(x.kind === "audio" || !run) && <button type="button" className="once-go" data-run={run || undefined} aria-label={t(run ? "pause" : "play")} onClick={press}>{run ? <Pause size={34} fill="currentColor" /> : <Play size={34} fill="currentColor" />}</button>}
          <div className="once-at"><i style={{ width: (at[1] ? (at[0] / at[1]) * 100 : 0) + "%" }} /><time>{dur(at[0])}</time></div></>}
      {x?.text && !bad && <p className="once-cap" dir="auto">{x.text}</p>}
    </motion.div>
  );
}
