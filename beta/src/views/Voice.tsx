// Voice messages: the bars are the recording itself, decoded when the message comes into view.
import { useEffect, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";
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
    <div className="voice" ref={box} data-voice={id}>
      <button type="button" className="v-play" aria-label={t(on ? "pause" : "play")} onClick={toggle}>{on ? <Pause size={19} fill="currentColor" /> : <Play size={19} fill="currentColor" />}</button>
      <div className="v-bars" role="slider" tabIndex={0} aria-label={t("voice_msg")} aria-valuemin={0} aria-valuemax={Math.round(secs)} aria-valuenow={Math.round(at)} aria-valuetext={dur(at)}
        onPointerDown={(e) => { const r = e.currentTarget.getBoundingClientRect(); seek((e.clientX - r.left) / r.width); }} onKeyDown={(e) => { if (e.key === "ArrowRight") seek((at + 3) / secs); if (e.key === "ArrowLeft") seek((at - 3) / secs); }}>
        {Array.from({ length: N }, (_, i) => <i key={i} data-on={i / N < part || undefined} style={{ height: `${(w?.bars[i] ?? 0.12) * 100}%` }} />)}
      </div>
      <span className="v-end"><time>{dur(on || at ? at : secs)}</time>{(on || at > 0) && <button type="button" onClick={() => { const r = rate === 1 ? 1.5 : rate === 1.5 ? 2 : 1; setRate(r); if (el.current) el.current.playbackRate = r; }}>{rate}×</button>}</span>
    </div>
  );
}
