// The camera inside Dialog: a photo or a film, which then opens in the editor.
import { useCallback, useEffect, useRef, useState } from "react";
import { CameraOff, Image as Pictures, SwitchCamera, X, Zap, ZapOff } from "lucide-react";
import { toast } from "../lib/store";
import { useT } from "../lib/i18n";
import { dur } from "../lib/format";
import { devices } from "../call/engine";
import { cx, IconBtn, Spinner } from "../ui/ui";
import { editable, openStudio, type Job } from "./open";
import { trap } from "./trap";

const MOST = 5 * 60;   // a film from here is at most this long, in seconds
const TYPES = ["video/mp4;codecs=avc1.42E01F,mp4a.40.2", "video/mp4;codecs=avc1.42E01F,opus", "video/webm;codecs=h264,opus", "video/webm;codecs=vp8,opus", "video/mp4", "video/webm"];
const stamp = () => { const d = new Date(), p = (n: number) => String(n).padStart(2, "0"); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`; };

export function Camera({ job, onClose }: { job: Job; onClose: () => void }) {
  const t = useT(), only = job.kind === "sticker", [film, setFilm] = useState(false), [face, setFace] = useState<"user" | "environment">(() => (localStorage.getItem("dialog_cam_face") === "environment" ? "environment" : "user")), [state, setState] = useState<"" | "on" | "none">(""), [many, setMany] = useState(false), [light, setLight] = useState<boolean | null>(null), [rec, setRec] = useState(0), [now, setNow] = useState(0), [blink, setBlink] = useState(false);
  const [dev, setDev] = useState(() => devices().cam), touch = matchMedia("(pointer: coarse)").matches, video = useRef<HTMLVideoElement>(null), st = useRef<MediaStream | null>(null), mr = useRef<MediaRecorder | null>(null), root = useRef<HTMLDivElement>(null), pick = useRef<HTMLInputElement>(null), run = useRef(0), silent = useRef(false);
  const off = useCallback(() => { run.current++; st.current?.getTracks().forEach((x) => x.stop()); st.current = null; }, []);
  const start = useCallback(async () => {
    off(); const id = run.current; setState(""); setLight(null); const d = devices(), cam = dev && !touch ? { deviceId: { ideal: dev } } : { facingMode: { ideal: face } };
    const pic: MediaTrackConstraints = { ...cam, ...(film ? { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } } : { width: { ideal: 2560 }, height: { ideal: 1440 } }) }; let s: MediaStream; silent.current = false;
    try { s = await navigator.mediaDevices.getUserMedia({ video: pic, audio: film ? { ...(d.mic && { deviceId: { ideal: d.mic } }), echoCancellation: false, noiseSuppression: true } : false }); }
    catch { if (id !== run.current) return; if (!film) return setState("none"); try { s = await navigator.mediaDevices.getUserMedia({ video: pic }); silent.current = true; } catch { return id === run.current && setState("none"); } }   // no microphone: a film without sound
    if (id !== run.current) return s.getTracks().forEach((x) => x.stop());
    st.current = s; const v = video.current!; v.srcObject = s; await v.play().catch(() => {}); if (id !== run.current) return; setState("on");
    s.getVideoTracks()[0].onended = () => { if (st.current === s && !mr.current) setState("none"); };
    if ((s.getVideoTracks()[0].getCapabilities?.() as { torch?: boolean })?.torch) setLight(false);
    void navigator.mediaDevices.enumerateDevices().then((l) => setMany(l.filter((x) => x.kind === "videoinput").length > 1));
  }, [film, face, dev, off]);
  useEffect(() => { void start(); }, [start]);
  useEffect(() => { root.current?.focus(); return () => { const r = mr.current; mr.current = null; if (r && r.state !== "inactive") r.stop(); off(); }; }, []);
  useEffect(() => { if (!rec) return; const i = setInterval(() => { const s = (Date.now() - rec) / 1000; setNow(s); if (s >= MOST) stop(); }, 250); return () => clearInterval(i); }, [rec]);
  // The app was left for a moment: phones take the camera away then.
  useEffect(() => { const f = () => { if (!document.hidden && !mr.current && st.current?.getVideoTracks()[0]?.readyState !== "live") void start(); }; document.addEventListener("visibilitychange", f); return () => document.removeEventListener("visibilitychange", f); }, [start]);

  const next = (file: File, cam = true) => { off(); openStudio({ ...job, kind: only ? "sticker" : file.type.startsWith("video/") ? "video" : "photo", file, cam }); };
  const mirror = face === "user" && !(st.current?.getVideoTracks()[0]?.getSettings().facingMode === "environment");
  const shoot = () => {
    const v = video.current!; if (state !== "on" || !v.videoWidth) return; const c = document.createElement("canvas"); c.width = v.videoWidth; c.height = v.videoHeight; const g = c.getContext("2d")!;
    if (mirror) { g.translate(c.width, 0); g.scale(-1, 1); } g.drawImage(v, 0, 0); setBlink(true); navigator.vibrate?.(10);   // as it was seen on the screen
    c.toBlob((b) => (b ? next(new File([b], `photo_${stamp()}.jpg`, { type: "image/jpeg" })) : setBlink(false)), "image/jpeg", 0.94);
  };
  const record = () => {
    const s = st.current; if (state !== "on" || !s) return; const type = TYPES.find((x) => window.MediaRecorder?.isTypeSupported(x)); if (!type) return toast({ kind: "error", title: t("ed_browser") });
    if (silent.current) toast({ kind: "info", title: t("cam_silent") });
    const parts: Blob[] = [], r = new MediaRecorder(s, { mimeType: type, videoBitsPerSecond: 5_000_000, audioBitsPerSecond: 128000 }); mr.current = r; r.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
    r.onstop = () => { if (mr.current !== r) return; mr.current = null; setRec(0); const b = new Blob(parts), base = type.split(";")[0]; if (b.size) next(new File([b], `video_${stamp()}.${base === "video/mp4" ? "mp4" : "webm"}`, { type: base })); };
    r.start(1000); setNow(0); setRec(Date.now());
  };
  const stop = () => { const r = mr.current; if (r && r.state !== "inactive") r.stop(); };
  const torch = async () => { const x = st.current?.getVideoTracks()[0]; if (!x) return; try { await x.applyConstraints({ advanced: [{ torch: !light } as MediaTrackConstraintSet] }); setLight(!light); } catch { setLight(null); } };
  const turn = async () => {
    if (!touch) { const l = (await navigator.mediaDevices.enumerateDevices()).filter((x) => x.kind === "videoinput"), i = l.findIndex((x) => x.deviceId === st.current?.getVideoTracks()[0]?.getSettings().deviceId); return setDev(l[(i + 1) % l.length]?.deviceId || ""); }
    const f = face === "user" ? "environment" : "user"; localStorage.setItem("dialog_cam_face", f); setFace(f);
  };
  const take = async (f?: File) => { if (!f) return; if (await editable(f) && (!only || f.type.startsWith("image/"))) next(f, false); else toast({ kind: "error", title: t("ed_bad") }); };
  return (
    <div ref={root} className="ed cam" role="dialog" aria-modal="true" aria-label={t("camera")} tabIndex={-1} onKeyDown={(e) => { trap(e); if (e.key === "Escape") { e.stopPropagation(); rec ? stop() : onClose(); } if (e.key === " " && e.target === root.current) { e.preventDefault(); film ? (rec ? stop() : record()) : shoot(); } }}>
      <header className="ed-top">{!rec && <IconBtn label={t("close")} tip={false} onClick={onClose}><X size={22} /></IconBtn>}<span className="ed-gap" />{!!rec && <time className="cam-time" role="timer"><i />{dur(now)}</time>}<span className="ed-gap" />{light !== null && <IconBtn label={t("cam_light")} aria-pressed={light} onClick={() => void torch()}>{light ? <Zap size={21} /> : <ZapOff size={21} />}</IconBtn>}</header>
      <div className="cam-view" data-blink={blink || undefined}>
        <video ref={video} muted playsInline autoPlay data-mirror={mirror || undefined} style={{ visibility: state === "on" ? "visible" : "hidden" }} />
        {!state && <Spinner />}{state === "none" && <div className="cam-none" role="alert"><CameraOff size={34} /><p>{t("cam_none")}</p><button type="button" className="btn" onClick={() => void start()}>{t("retry")}</button></div>}
      </div>
      <footer className="cam-foot">
        {!only && !rec && <div className="cam-kinds" role="radiogroup" aria-label={t("camera")}>{([false, true] as const).map((k) => <button key={String(k)} type="button" role="radio" aria-checked={film === k} onClick={() => setFilm(k)}>{t(k ? "video" : "photo")}</button>)}</div>}
        <div className="cam-row"><span>{!rec && <IconBtn label={t(only ? "photo" : "attach_media")} onClick={() => pick.current?.click()}><Pictures size={24} /></IconBtn>}</span>
          <button type="button" className={cx("cam-shot", film && "film")} data-rec={!!rec || undefined} disabled={state !== "on"} aria-label={t(!film ? "cam_take" : rec ? "cam_stop" : "cam_rec")} onClick={film ? (rec ? stop : record) : shoot}><i /></button>
          <span>{many && !rec && <IconBtn label={t("flip_cam")} onClick={() => void turn()}><SwitchCamera size={24} /></IconBtn>}</span></div>
      </footer>
      <input ref={pick} type="file" hidden accept={only ? "image/*" : "image/*,video/*"} onChange={(e) => { void take(e.target.files?.[0]); e.target.value = ""; }} />
    </div>
  );
}
