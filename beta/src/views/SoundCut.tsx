// Settings, Sound & calls: your own sounds, and the window that cuts them out of a song, a recording or a film.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AudioLines, ChevronDown, FileAudio, Play, RotateCcw, Scissors, Square, ZoomIn, ZoomOut } from "lucide-react";
import { useT, type Key } from "../lib/i18n";
import { toast } from "../lib/store";
import { audioCtx, listen } from "../lib/sound";
import { ALERTS, CALLS, dropClip, most, RINGS, saveClip, SLOTS, useClips, type Slot } from "../lib/clips";
import { clock, loudest, MB, MINUTES, peaksOf, ramp, readSound, unclock, wav, type Bad, type Peaks } from "../lib/cut";
import { devices } from "../call/engine";
import { Switch } from "../bencho/Switch";
import { cx, IconBtn, Sheet, Spinner } from "../ui/ui";
import { Card, Row } from "./Settings";

const NAME: Record<Slot, Key> = { ringtone: "snd_ring", ringback: "snd_ringback", message: "snd_msg", mention: "snd_mention", call_start: "cs_start", call_end: "cs_end", user_join: "cs_join", user_leave: "cs_leave", mic_on: "mic_on", mic_off: "mic_off", deafen_on: "deafen", deafen_off: "undeafen", camera_on: "cam_on", camera_off: "cam_off", screen_start: "share", screen_stop: "share_stop" };

export function OwnSounds() {
  const t = useT(), list = useClips((s) => s.list), [cut, setCut] = useState<Slot | null>(null), [more, setMore] = useState(false), [on, setOn] = useState<Slot | null>(null), stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);
  const hear = (s: Slot) => { const was = on; stop.current?.(); if (was === s) return; setOn(s); stop.current = listen(s, devices().spk, () => { setOn((x) => (x === s ? null : x)); }); };
  const row = (s: Slot) => { const c = list[s], l = t(NAME[s]); return (
    <Row key={s} title={l} sub={c ? <span className="cs-mine"><AudioLines size={13} /><span>{c.name}</span> <bdi>{clock(c.sec).slice(0, -3)}</bdi></span> : t("cs_default")}><span className="cs-acts">
      {c && <IconBtn label={`${t("cs_reset")}: ${l}`} data-tip={t("cs_reset")} className="small" onClick={() => { if (on === s) stop.current?.(); void dropClip(s); }}><RotateCcw size={15} /></IconBtn>}
      <IconBtn label={`${t(on === s ? "cs_stop" : "play")}: ${l}`} tip={false} className="small" onClick={() => hear(s)}>{on === s ? <Square size={14} /> : <Play size={15} />}</IconBtn>
      <button type="button" className="btn small" aria-label={`${t("cs_change")}: ${l}`} onClick={() => { stop.current?.(); setCut(s); }}><Scissors size={14} /> {t("cs_change")}</button></span></Row>); };
  return (
    <Card title={t("cs_title")}><p className="dim small">{t("cs_sub")}</p>{[...RINGS, ...ALERTS].map(row)}
      <button type="button" className="set-btn cs-more" aria-expanded={more} onClick={() => setMore(!more)}><ChevronDown size={17} />{t("cs_more")}</button>{more && CALLS.map(row)}
      <Sheet open={!!cut} onClose={() => setCut(null)} title={t("cs_cut")} wide className="cs-win">{cut && <Cutter first={cut} onDone={() => setCut(null)} />}</Sheet></Card>
  );
}

type Sound = { name: string; buf: AudioBuffer; peaks: Peaks };
const LEAST = 0.1, clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
type Span = { a: number; b: number }; type Look = { at: number; len: number };

function Cutter({ first, onDone }: { first: Slot; onDone: () => void }) {
  const t = useT(), list = useClips((s) => s.list), pick = useRef<HTMLInputElement>(null), [s, setS] = useState<Sound | null>(null), [busy, setBusy] = useState(false), [bad, setBad] = useState<Bad | "">(""), [over, setOver] = useState(false), turn = useRef(0);
  const [slot, setSlot] = useState(first), max = most(slot), [span, setSpan] = useState<Span>({ a: 0, b: 0 }), [look, setLook] = useState<Look>({ at: 0, len: 1 }), [soft, setSoft] = useState(true), [playing, setPlaying] = useState(false), [done, setDone] = useState(""), [saving, setSaving] = useState(false);
  const src = useRef<{ stop: () => void } | null>(null), head = useRef<HTMLElement>(null), dur = s?.buf.duration || 0;
  const hush = useCallback(() => { src.current?.stop(); src.current = null; }, []);
  useEffect(() => () => { turn.current++; hush(); }, []);

  // The piece must stay inside the file and under the limit: the side that isn't held comes along.
  const fit = (x: Span, held: "a" | "b", top = max): Span => { let { a, b } = x; if (held === "a") { a = clamp(a, 0, Math.max(0, dur - LEAST)); b = clamp(b, Math.min(dur, a + LEAST), Math.min(dur, a + top)); } else { b = clamp(b, Math.min(dur, LEAST), dur); a = clamp(a, Math.max(0, b - top), Math.max(0, b - LEAST)); } return { a, b }; };
  const put = (x: Span, held: "a" | "b") => { hush(); setDone(""); setSpan(fit(x, held)); };
  const slide = (a: number) => { const n = span.b - span.a; a = clamp(a, 0, dur - n); hush(); setDone(""); setSpan({ a, b: a + n }); };
  const view = (at: number, len: number) => { len = clamp(len, Math.min(dur, 0.5), dur); setLook({ at: clamp(at, 0, dur - len), len }); };
  const zoom = (k: number, mid?: number) => { const c = mid ?? clamp((span.a + span.b) / 2, look.at, look.at + look.len), len = clamp(look.len * k, Math.min(dur, 0.5), dur), q = (c - look.at) / look.len; view(mid === undefined && (span.b < look.at || span.a > look.at + look.len) ? (span.a + span.b) / 2 - len / 2 : c - q * len, len); };
  const frame = (x: Span, d = dur) => { const n = x.b - x.a, len = Math.min(d, Math.max(n * 2.5, 1)); setLook({ at: clamp(x.a - (len - n) / 2, 0, d - len), len }); };

  const take = async (f?: File | null) => {
    if (!f) return; const n = ++turn.current; hush(); setBusy(true); setBad(""); setDone("");
    try { const buf = await readSound(f); if (n !== turn.current) return; const x = { a: 0, b: Math.min(max, buf.duration) }; setS({ name: f.name.replace(/\.[^.]+$/, "").slice(0, 80) || f.name, buf, peaks: peaksOf(buf) }); setSpan(x); frame(x, buf.duration); }
    catch (e) { if (n === turn.current) setBad((e as { why?: Bad }).why || "none"); }
    if (n === turn.current) setBusy(false);
  };
  const choose = (k: Slot) => { setSlot(k); setDone(""); hush(); if (!s) return; const top = most(k), n = span.b - span.a, x = fit(n > top ? { a: span.a, b: span.a + top } : span, "a", top); setSpan(x); if ((x.b - x.a) / look.len < 0.12) frame(x); };
  const play = () => {
    if (playing) return hush(); const c = audioCtx(); if (!c || !s) return;
    const n = span.b - span.a, x = c.createBufferSource(), g = c.createGain(), r = ramp(n, soft), t0 = c.currentTime + 0.03; let id = 0;
    x.buffer = s.buf; g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(0.7, t0 + r); g.gain.setValueAtTime(0.7, t0 + n - r); g.gain.linearRampToValueAtTime(0, t0 + n); x.connect(g).connect(c.destination);
    const end = () => { cancelAnimationFrame(id); x.onended = null; if (src.current === me) { src.current = null; setPlaying(false); } head.current?.style.setProperty("--p", "-1"); }, me = { stop: () => { try { x.stop(); } catch { /* ended */ } end(); } };
    x.onended = end; x.start(t0, span.a, n); src.current = me; setPlaying(true);
    const f = () => { head.current?.style.setProperty("--p", String(clamp((c.currentTime - t0) / n, 0, 1))); id = requestAnimationFrame(f); }; f();
  };
  const save = async () => {
    if (!s) return; hush(); setSaving(true);
    try { await saveClip(slot, wav(s.buf, span.a, span.b, soft), s.name, span.b - span.a); setDone(t("cs_saved", { name: t(NAME[slot]) })); } catch { toast({ kind: "error", title: t("dl_no_space") }); }
    setSaving(false);
  };
  const file = <input ref={pick} type="file" accept={window.Android ? undefined : "audio/*,video/*,.mp3,.m4a,.ogg,.opus,.flac,.wav"} hidden onChange={(e) => { void take(e.target.files?.[0]); e.target.value = ""; }} />;
  const drop = { onDragOver: (e: React.DragEvent) => { e.preventDefault(); e.stopPropagation(); setOver(true); }, onDragLeave: () => setOver(false), onDrop: (e: React.DragEvent) => { e.preventDefault(); e.stopPropagation(); setOver(false); void take(e.dataTransfer.files[0]); } };
  const why = bad && <p className="note bad" role="alert">{bad === "big" ? t("e_file_too_big", { n: MB }) : bad === "long" ? t("cs_long", { n: MINUTES }) : t("cs_bad")}</p>;
  if (!s) return <div className="stack" {...drop}>{file}<button type="button" data-autofocus className={cx("cs-drop", over && "over")} disabled={busy} onClick={() => pick.current?.click()}>{busy ? <Spinner /> : <FileAudio size={30} />}<b>{t("cs_pick")}</b><span>{t("cs_drop")}</span></button>{why}</div>;
  const n = span.b - span.a;
  return (
    <div className="stack cs" {...drop}>{file}
      <div className="cs-file"><FileAudio size={18} /><span><b>{s.name}</b> <bdi>{clock(dur).slice(0, -3)}</bdi></span><button type="button" className="btn small" disabled={busy} onClick={() => pick.current?.click()}>{busy ? <Spinner /> : null}{t("cs_other")}</button></div>{why}
      <Wave s={s} span={span} look={look} onSpan={put} onSlide={slide} onLook={view} onZoom={zoom} head={head} />
      <div className="cs-tools"><button type="button" className="btn small" data-autofocus onClick={play}>{playing ? <Square size={14} /> : <Play size={14} />} {t(playing ? "cs_stop" : "play")}</button>
        <Time label={t("cs_from")} v={span.a} onSet={(v) => { const x = { a: v, b: Math.max(span.b, v + LEAST) }; put(x, "a"); if (v < look.at || v > look.at + look.len) frame(fit(x, "a")); }} /><Time label={t("cs_to")} v={span.b} onSet={(v) => { const x = { a: Math.min(span.a, v - LEAST), b: v }; put(x, "b"); if (v < look.at || v > look.at + look.len) frame(fit(x, "b")); }} />
        <span className="cs-zoom"><IconBtn label={t("cs_out")} className="small" disabled={look.len >= dur - 0.01} onClick={() => zoom(1.8)}><ZoomOut size={17} /></IconBtn><IconBtn label={t("cs_in")} className="small" disabled={look.len <= 0.51} onClick={() => zoom(1 / 1.8)}><ZoomIn size={17} /></IconBtn></span></div>
      <Row title={t("cs_for")} sub={t("cs_len", { n: clock(n).slice(0, -1), max: clock(max).slice(0, -3) })}><select value={slot} aria-label={t("cs_for")} onChange={(e) => choose(e.target.value as Slot)}>{SLOTS.map((k) => <option key={k} value={k}>{t(NAME[k])}{list[k] ? " ✓" : ""}</option>)}</select></Row>
      <Row title={t("cs_fade")}><Switch on={soft} label={t("cs_fade")} onChange={(v) => { hush(); setSoft(v); setDone(""); }} /></Row>
      <p className="cs-done" role="status">{done}</p>
      <div className="row end" style={{ marginTop: 0 }}><button type="button" className="btn ghost" onClick={onDone}>{t(done ? "done" : "cancel")}</button><button type="button" className="btn primary" disabled={saving || !!done || busy} onClick={() => void save()}>{t(done ? "saved" : "save")}</button></div>
    </div>
  );
}

function Time({ label, v, onSet }: { label: string; v: number; onSet: (v: number) => void }) {
  const [d, setD] = useState<string | null>(null), end = () => { const x = d === null ? null : unclock(d); setD(null); if (x !== null && Math.abs(x - v) > 0.004) onSet(x); };
  return <label className="cs-time"><small>{label}</small><input className="plain" dir="ltr" inputMode="decimal" value={d ?? clock(v)} onFocus={(e) => e.target.select()} onChange={(e) => setD(e.target.value)} onBlur={end} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); end(); } if (e.key === "Escape" && d !== null) { e.stopPropagation(); setD(null); } }} /></label>;
}

// Bars, drawn again when something changes. The chosen piece has the accent colour.
function paint(c: HTMLCanvasElement, s: Sound, look: Look, span: Span) {
  const w = c.clientWidth, h = c.clientHeight, k = Math.min(3, (devicePixelRatio || 1) * (c.getBoundingClientRect().width / w || 1)), x = c.getContext("2d"); if (!w || !x) return;
  const W = Math.round(w * k), H = Math.round(h * k); if (c.width !== W || c.height !== H) { c.width = W; c.height = H; } x.setTransform(W / w, 0, 0, H / h, 0, 0); x.clearRect(0, 0, w, h);
  const css = getComputedStyle(c), one = look.len / w;
  for (let i = 0; i < w; i += 3) { const from = look.at + i * one, mid = from + one; if (from >= s.buf.duration) break; const v = Math.max(1.5, loudest(s.buf, s.peaks, from, from + one * 3) * (h - 4)); x.fillStyle = mid >= span.a && mid <= span.b ? css.outlineColor : css.color; x.fillRect(i, (h - v) / 2, 2, v); }
}
function Wave({ s, span, look, onSpan, onSlide, onLook, onZoom, head }: { s: Sound; span: Span; look: Look; onSpan: (x: Span, held: "a" | "b") => void; onSlide: (a: number) => void; onLook: (at: number, len: number) => void; onZoom: (k: number, mid?: number) => void; head: React.RefObject<HTMLElement | null> }) {
  const t = useT(), box = useRef<HTMLDivElement>(null), big = useRef<HTMLCanvasElement>(null), map = useRef<HTMLCanvasElement>(null), dur = s.buf.duration, [, again] = useState(0), hold = useRef<{ what: "a" | "b" | "mid" | "pan"; x: number; from: number; moved: boolean } | null>(null);
  useLayoutEffect(() => { if (big.current) paint(big.current, s, look, span); if (map.current) paint(map.current, s, { at: 0, len: dur }, span); });
  useEffect(() => { const o = new ResizeObserver(() => again((n) => n + 1)); o.observe(box.current!); return () => o.disconnect(); }, []);
  const live = useRef({ look, onLook, onZoom }); live.current = { look, onLook, onZoom };
  useEffect(() => { const el = box.current!, f = (e: WheelEvent) => { e.preventDefault(); const { look: l, ...on } = live.current, r = el.getBoundingClientRect(); if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey) on.onLook(l.at + ((e.deltaX || e.deltaY) / r.width) * l.len, l.len); else on.onZoom(Math.exp(clamp(e.deltaY, -120, 120) / 350), l.at + ((e.clientX - r.left) / r.width) * l.len); }; el.addEventListener("wheel", f, { passive: false }); return () => el.removeEventListener("wheel", f); }, []);
  const at = (e: React.PointerEvent) => { const r = box.current!.getBoundingClientRect(); return look.at + ((e.clientX - r.left) / r.width) * look.len; };
  const down = (what: "a" | "b" | "mid" | "pan") => (e: React.PointerEvent<HTMLElement>) => { if (e.button) return; e.stopPropagation(); try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* synthetic */ } hold.current = { what, x: e.clientX, from: what === "a" ? at(e) - span.a : what === "b" ? at(e) - span.b : what === "mid" ? at(e) - span.a : look.at, moved: false }; };
  const move = (e: React.PointerEvent) => {
    const h = hold.current; if (!h) return; if (!h.moved && Math.abs(e.clientX - h.x) < 4) return; h.moved = true;
    if (h.what === "pan") return onLook(h.from - ((e.clientX - h.x) / box.current!.getBoundingClientRect().width) * look.len, look.len);
    const v = at(e) - h.from; if (h.what === "a") onSpan({ a: Math.min(v, span.b - LEAST), b: span.b }, "a"); else if (h.what === "b") onSpan({ a: span.a, b: Math.max(v, span.a + LEAST) }, "b"); else onSlide(v);
    const p = at(e); if (p < look.at) onLook(p, look.len); else if (p > look.at + look.len) onLook(p - look.len, look.len);   // past the edge: the picture follows
  };
  const up = (e: React.PointerEvent) => { const h = hold.current; hold.current = null; if (h?.what === "pan" && !h.moved && e.type === "pointerup") onSlide(at(e)); };
  const grip = { onPointerMove: move, onPointerUp: up, onPointerCancel: up, onLostPointerCapture: () => { hold.current = null; } };
  const keys = (k: "a" | "b") => (e: React.KeyboardEvent) => { const d = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key]; if (!d) return; e.preventDefault(); const v = span[k] + d * (e.shiftKey ? 1 : e.altKey ? 0.01 : 0.1); onSpan(k === "a" ? { a: Math.min(v, span.b - LEAST), b: span.b } : { a: span.a, b: Math.max(v, span.a + LEAST) }, k); };
  const pct = (v: number) => ((v - look.at) / look.len) * 100, L = pct(span.a), R = pct(span.b), jump = (e: React.PointerEvent<HTMLElement>) => { const r = e.currentTarget.getBoundingClientRect(); onLook(((e.clientX - r.left) / r.width) * dur - look.len / 2, look.len); };
  const side = (k: "a" | "b") => { const p = k === "a" ? L : R; return p > -0.5 && p < 100.5 && <b className="cs-grip" data-k={k} style={{ insetInlineStart: p + "%" }} role="slider" tabIndex={0} aria-label={t(k === "a" ? "cs_from" : "cs_to")} aria-valuemin={0} aria-valuemax={Math.round(dur)} aria-valuenow={Math.round(span[k] * 100) / 100} aria-valuetext={clock(span[k])} onKeyDown={keys(k)} onPointerDown={down(k)} {...grip} />; };
  // Time runs left to right in every language.
  return (
    <div className="cs-pic" dir="ltr">
      <div ref={box} className="cs-wave" onPointerDown={down("pan")} {...grip}><canvas ref={big} />
        {R > 0 && L < 100 && <span className="cs-span" style={{ insetInlineStart: Math.max(0, L) + "%", width: Math.min(100, R) - Math.max(0, L) + "%" }} onPointerDown={down("mid")} {...grip} />}
        <span className="cs-head" ref={head} style={{ "--l": L, "--r": R } as React.CSSProperties} />{side("a")}{side("b")}</div>
      <div className="cs-marks" aria-hidden="true"><small>{clock(look.at).slice(0, -1)}</small><small>{clock(look.at + look.len).slice(0, -1)}</small></div>
      <div className="cs-map" aria-hidden="true" onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); jump(e); }} onPointerMove={(e) => { if (e.buttons && e.currentTarget.hasPointerCapture(e.pointerId)) jump(e); }}><canvas ref={map} /><i style={{ insetInlineStart: (look.at / dur) * 100 + "%", width: (look.len / dur) * 100 + "%" }} /></div>
    </div>
  );
}
