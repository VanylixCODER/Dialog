// Hold to record, slide left to cancel, slide up (or just tap) to keep recording hands-free.
import { micError, openMic } from "../call/mic";
import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { ChevronLeft, ChevronUp, Lock, Mic, SendHorizontal, Trash2 } from "lucide-react";
import { emit, toast } from "../lib/store";
import { audioCtx } from "../lib/sound";
import { devices } from "../call/engine";
import { mirrored, useT } from "../lib/i18n";
import { dur } from "../lib/format";
import { OneSwitch } from "./Once";

const MIN = 500, MAX = 15 * 60e3;
const TYPE = () => ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"].find((x) => window.MediaRecorder?.isTypeSupported(x)) || "";
type Rec = { mr: MediaRecorder; st: MediaStream; parts: Blob[]; at: number; an?: AnalyserNode; src?: MediaStreamAudioSourceNode };

const way = () => mirrored() ? -1 : 1;   // sideways moves go the other way in a mirrored language
export function useRecorder(onDone: (b: Blob, ms: number) => void) {
  const t = useT(), [state, setState] = useState<"" | "asking" | "hold" | "locked">(""), rec = useRef<Rec | null>(null), start = useRef({ x: 0, y: 0, at: 0, held: false }), [pull, setPull] = useState({ x: 0, y: 0 }), run = useRef(0), st = useRef(state);
  st.current = state;
  const end = (keep: boolean) => {
    run.current++; const r = rec.current; rec.current = null; setState(""); setPull({ x: 0, y: 0 }); emit("typing", false); if (!r) return;
    const ms = Date.now() - r.at; r.src?.disconnect();
    r.mr.onstop = () => { r.st.getTracks().forEach((x) => x.stop()); if (!keep) return; if (ms < MIN) return toast({ kind: "info", title: t("rec_short") }); const b = new Blob(r.parts, { type: r.mr.mimeType.split(";")[0] || "audio/webm" }); if (b.size) onDone(b, ms); };
    try { r.mr.stop(); } catch { r.st.getTracks().forEach((x) => x.stop()); }
  };
  async function begin(locked: boolean) {
    if (st.current) return; const id = ++run.current; setState("asking"); start.current.held = !locked;
    let s: MediaStream; const mic = devices().mic;
    try { s = await openMic(mic, { noiseSuppression: true }); }
    catch (e) { if (id === run.current) setState(""); toast({ kind: "error", title: t(micError(e)) }); return; }
    if (id !== run.current) return s.getTracks().forEach((x) => x.stop());
    const type = TYPE(), mr = new MediaRecorder(s, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: 64000 }), r: Rec = { mr, st: s, parts: [], at: Date.now() };
    mr.ondataavailable = (e) => { if (e.data.size) r.parts.push(e.data); };
    const c = audioCtx(); if (c) { r.src = c.createMediaStreamSource(s); r.an = c.createAnalyser(); r.an.fftSize = 256; r.src.connect(r.an); }
    s.getAudioTracks()[0].onended = () => { if (rec.current === r) end(true); };   // device unplugged: keep what we have
    mr.start(1000); rec.current = r; emit("typing", "voice"); setState(start.current.held ? "hold" : "locked");
  }
  useEffect(() => { if (state !== "hold" && state !== "locked") return; const i = setInterval(() => { emit("typing", "voice"); if (rec.current && Date.now() - rec.current.at > MAX) end(true); }, 3000); return () => clearInterval(i); }, [state]);
  useEffect(() => () => { if (rec.current || st.current) end(false); }, []);
  const mic = {
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => { if (e.button || st.current) return; try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* synthetic */ } start.current = { x: e.clientX, y: e.clientY, at: Date.now(), held: true }; void begin(false); },
    onPointerMove: (e: React.PointerEvent) => { if (st.current !== "hold" || !start.current.held) return; const x = Math.min(0, (e.clientX - start.current.x) * way()), y = Math.min(0, e.clientY - start.current.y); if (x < -110) { start.current.held = false; end(false); } else if (y < -80) { start.current.held = false; setPull({ x: 0, y: 0 }); setState("locked"); } else setPull({ x, y }); },
    onPointerUp: () => { if (!start.current.held) return; start.current.held = false; setPull({ x: 0, y: 0 }); if (Date.now() - start.current.at < 350 || st.current === "asking") { if (st.current === "hold") setState("locked"); } else if (st.current === "hold") end(true); },
    onPointerCancel: () => { if (start.current.held) { start.current.held = false; if (st.current === "hold") setState("locked"); } },
    onKeyDown: (e: React.KeyboardEvent) => { if ((e.key === "Enter" || e.key === " ") && !e.repeat) { e.preventDefault(); void begin(true); } },
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  };
  return { state, pull, mic, end, rec };
}
type R = ReturnType<typeof useRecorder>;
export function RecBar({ r, one }: { r: R; one?: { on: boolean; set: (v: boolean) => void } }) {
  const t = useT(), time = useRef<HTMLTimeElement>(null), bars = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let id = 0, n = 0; const buf = new Uint8Array(new ArrayBuffer(128));
    const f = () => {
      id = requestAnimationFrame(f); const x = r.rec.current; if (!x) return; if (time.current) time.current.textContent = dur((Date.now() - x.at) / 1000);
      if (!x.an || n++ % 5 || !bars.current) return; x.an.getByteTimeDomainData(buf); let p = 0; for (const v of buf) p = Math.max(p, Math.abs(v - 128)); const b = bars.current.firstElementChild as HTMLElement; b.style.height = Math.max(8, Math.min(100, p * 1.6)) + "%"; bars.current.append(b);
    }; f(); return () => cancelAnimationFrame(id);
  }, []);
  return (
    <motion.div className="rec" data-locked={r.state === "locked" || undefined} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onKeyDown={(e) => { if (e.key === "Escape") r.end(false); }}>
      {r.state === "locked" ? <button type="button" className="ib rec-del" autoFocus aria-label={t("cancel")} onClick={() => r.end(false)}><Trash2 size={19} /></button> : <i className="rec-dot" />}
      <time ref={time} role="timer">0:00</time><span className="rec-bars" ref={bars} aria-hidden="true">{Array.from({ length: 34 }, (_, i) => <i key={i} />)}</span>
      {one && r.state === "locked" && <OneSwitch {...one} />}
      {r.state === "hold" && <span className="rec-hint" style={{ transform: `translateX(${(r.pull.x / 2) * way()}px)`, opacity: 1 + r.pull.x / 110 }}><ChevronLeft size={15} /> {t("rec_cancel")}</span>}
      {r.state === "hold" && <span className="rec-lock" style={{ transform: `translateY(${r.pull.y / 2}px)` }} title={t("rec_lock")}><Lock size={15} /><ChevronUp size={14} /></span>}
    </motion.div>
  );
}
export function MicButton({ r }: { r: R }) {
  const t = useT();
  return r.state === "locked" ? <button type="button" className="ib send" aria-label={t("send")} onClick={() => r.end(true)}><SendHorizontal size={20} /></button>
    : <button type="button" className="ib mic" data-rec={r.state === "hold" || undefined} aria-label={t("hold_voice")} data-tip={r.state ? undefined : t("hold_voice")} style={{ transform: r.state === "hold" ? `translate(${(r.pull.x / 3) * way()}px, ${r.pull.y / 3}px) scale(1.25)` : undefined }} {...r.mic}><Mic size={20} /></button>;
}
