// Voice messages: the bars are the recording itself, decoded when the message comes into view.
import { useEffect, useRef, useState } from "react";
import { CaptionsOff, Captions, Copy, Pause, Play, RotateCcw } from "lucide-react";
import { canSpeech, glance, showText, toText, useSpeech } from "../lib/speech";
import { copy } from "./Message";
import { useT } from "../lib/i18n";
import { dur } from "../lib/format";

const N = 36, cache = new Map<string, { bars: number[]; secs: number }>();
let decoder: OfflineAudioContext | null = null;
async function read(src: string) {
  const had = cache.get(src); if (had) return had;
  const buf = await (await fetch(src)).arrayBuffer(); if (buf.byteLength > 12e6) throw new Error("long");
  decoder ||= new OfflineAudioContext(1, 1, 16000);
  const a = await decoder.decodeAudioData(buf), d = a.getChannelData(0), step = Math.max(1, Math.floor(d.length / N)), bars: number[] = [];
  for (let i = 0; i < N; i++) { let s = 0, n = 0; for (let j = i * step; j < (i + 1) * step && j < d.length; j += 8) { s += d[j] * d[j]; n++; } bars.push(Math.sqrt(s / (n || 1))); }
  const top = Math.max(...bars, 0.01), out = { bars: bars.map((b) => Math.max(0.1, b / top)), secs: a.duration };
  cache.set(src, out); return out;
}
let playing: HTMLAudioElement | null = null;
export function Voice({ src, id }: { src: string; id: number }) {
  const t = useT(), box = useRef<HTMLDivElement>(null), el = useRef<HTMLAudioElement | null>(null), [w, setW] = useState(cache.get(src) || null), [on, setOn] = useState(false), [at, setAt] = useState(0), [rate, setRate] = useState(1), secs = w?.secs || (Number.isFinite(el.current?.duration) ? el.current!.duration : 0);
  useEffect(() => {
    if (w) return; let live = true;
    const o = new IntersectionObserver(([e]) => { if (e.isIntersecting) { o.disconnect(); read(src).then((x) => live && setW(x), () => {}); } }, { rootMargin: "200px" });
    o.observe(box.current!); return () => { live = false; o.disconnect(); };
  }, [src]);
  useEffect(() => () => { el.current?.pause(); }, []);
  useEffect(() => { if (!on) return; let r = 0; const f = () => { setAt(el.current?.currentTime || 0); r = requestAnimationFrame(f); }; f(); return () => cancelAnimationFrame(r); }, [on]);
  const audio = () => {
    if (!el.current) { const a = (el.current = new Audio(src)); a.preload = "auto"; a.onplay = () => setOn(true); a.onpause = () => setOn(false); a.onended = () => { setOn(false); setAt(0); a.currentTime = 0; next(); }; }
    return el.current;
  };
  // One voice at a time; when it ends the next one below starts.
  const next = () => { const all = [...document.querySelectorAll<HTMLElement>(".voice")], n = all[all.indexOf(box.current!) + 1], m = box.current?.closest(".msg")?.nextElementSibling; if (n && m?.contains(n)) n.querySelector<HTMLButtonElement>(".v-play")?.click(); };
  const toggle = () => { const a = audio(); if (!a.paused) return a.pause(); if (playing && playing !== a) playing.pause(); playing = a; a.playbackRate = rate; void a.play().catch(() => setOn(false)); };
  const seek = (p: number) => { const a = audio(); if (secs) { a.currentTime = Math.max(0, Math.min(1, p)) * secs; setAt(a.currentTime); } };
  const part = secs ? at / secs : 0;
  return (
    <><div className="voice" ref={box} data-voice={id}>
      <button type="button" className="v-play" aria-label={t(on ? "pause" : "play")} onClick={toggle}>{on ? <Pause size={19} fill="currentColor" /> : <Play size={19} fill="currentColor" />}</button>
      <div className="v-bars" role="slider" tabIndex={0} aria-label={t("voice_msg")} aria-valuemin={0} aria-valuemax={Math.round(secs)} aria-valuenow={Math.round(at)} aria-valuetext={dur(at)}
        onPointerDown={(e) => { const r = e.currentTarget.getBoundingClientRect(); seek((e.clientX - r.left) / r.width); }} onKeyDown={(e) => { if (e.key === "ArrowRight") seek((at + 3) / secs); if (e.key === "ArrowLeft") seek((at - 3) / secs); }}>
        {Array.from({ length: N }, (_, i) => <i key={i} data-on={i / N < part || undefined} style={{ height: `${(w?.bars[i] ?? 0.12) * 100}%` }} />)}
      </div>
      <span className="v-end"><time>{dur(on || at ? at : secs)}</time>{(on || at > 0) && <button type="button" onClick={() => { const r = rate === 1 ? 1.5 : rate === 1.5 ? 2 : 1; setRate(r); if (el.current) el.current.playbackRate = r; }}>{rate}×</button>}</span>
      <ToText src={src} />
    </div><Words src={src} /></>
  );
}
// The button that turns it into text, and the text under it.
function ToText({ src }: { src: string }) {
  const t = useT(), said = useSpeech((s) => s.said[src]), got = useSpeech((s) => s.got), box = useRef<HTMLButtonElement>(null), busy = !!said?.run, open = !!said?.open && !busy;
  useEffect(() => { const o = new IntersectionObserver(([e]) => { if (e.isIntersecting) { o.disconnect(); void glance(src); } }); o.observe(box.current!); return () => o.disconnect(); }, [src]);
  if (!canSpeech) return null; const I = open ? CaptionsOff : Captions;
  return <button ref={box} type="button" className="v-text" aria-label={t(open ? "vt_hide" : "vt_show")} title={t(open ? "vt_hide" : "vt_show")} aria-busy={busy || undefined} disabled={busy || got !== null} onClick={() => (said && !said.bad ? showText(src, !said.open) : void toText(src))}><I size={18} /></button>;
}
function Words({ src }: { src: string }) {
  const t = useT(), said = useSpeech((s) => s.said[src]), got = useSpeech((s) => s.got); if (!said?.open) return null;
  return <div className="v-words" aria-live="polite">{said.text ? <p dir="auto">{said.text}{said.run && "…"}</p> : <p className="dim">{t(said.bad ? "vt_bad" : said.run ? "vt_run" : "vt_none")}</p>}{said.run && <i className="v-prog"><b style={{ width: Math.max(4, (got ?? said.done ?? 0) * 100) + "%" }} /></i>}{!said.run && <span>{said.text && <button type="button" aria-label={t("copy")} title={t("copy")} onClick={() => copy(said.text)}><Copy size={14} /></button>}<button type="button" aria-label={t("vt_again")} title={t("vt_again")} onClick={() => void toText(src, true)}><RotateCcw size={14} /></button></span>}</div>;
}
