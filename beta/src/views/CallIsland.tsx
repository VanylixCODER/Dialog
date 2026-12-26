// The call lives in one floating shape: ringing → a small pill while you do other things → the full
// stage. It is one element whose size springs between the three, so nothing jumps or reloads and
// video keeps playing.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Camera, CameraOff, Ear, EarOff, Lock, Maximize2, MessageSquare, Mic, MicOff, Minimize2, MonitorUp, MonitorX, Phone, PhoneOff, Scan, Settings2, SwitchCamera, UserX, VolumeX } from "lucide-react";
import { useStore } from "../lib/store";
import { go } from "../lib/router";
import { t as tr, useT } from "../lib/i18n";
import { dur } from "../lib/format";
import { zoom } from "../lib/theme";
import { answer, camOf, canShare, decline, devices, endCall, flipCam, mod, noise, noiseOn, ptt, screenTrackOf, setDeaf, setDevice, setMic, setPtt, setVolume, toggleCam, toggleScreen, volumeOf } from "../call/engine";
import { useCall, type Ring } from "../call/state";
import { Wave } from "../bencho/Wave";
import { Avatar, cx, openMenu, useMedia, usePhone, useTick, type Item } from "../ui/ui";

function useWindow() { const get = () => ({ w: innerWidth / zoom(), h: innerHeight / zoom() }), [s, set] = useState(get); useEffect(() => { const f = () => set(get()); addEventListener("resize", f); return () => removeEventListener("resize", f); }, []); return s; }
const SPRING = { type: "spring", stiffness: 330, damping: 34, mass: 0.9 } as const;

export function CallIsland() {
  const phase = useCall((s) => s.phase), ring = useCall((s) => s.ring), big = useCall((s) => s.big), win = useWindow(), phone = usePhone(), full = useFull();
  const mode = phase === "idle" ? (ring ? "ring" : "") : big ? "stage" : "pill", W = Math.min(win.w - 16, 400), rk = parseFloat(getComputedStyle(document.body).getPropertyValue("--rk")) || 0;
  const size = mode === "ring" ? { width: W, height: 84, borderRadius: 30 * rk } : mode === "pill" ? { width: Math.min(W, 340), height: 54, borderRadius: 27 * Math.min(1, rk * 3) } : full || phone ? { width: win.w, height: win.h, borderRadius: 0 } : { width: Math.min(win.w - 32, 1240), height: Math.min(win.h - 32, 820), borderRadius: 26 * rk };
  const top = mode === "stage" ? (full || phone ? 0 : 16) : 8;
  useEffect(() => { document.body.classList.toggle("has-pill", mode === "pill" || mode === "ring"); return () => document.body.classList.remove("has-pill"); }, [mode]);
  return (
    <>
      <AnimatePresence>{mode === "stage" && !full && !phone && <motion.div className="stage-veil" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => useCall.setState({ big: false })} />}</AnimatePresence>
      <div className="island-at" data-mode={mode} style={{ "--top": top + "px" } as React.CSSProperties}>
        <AnimatePresence>{mode && (
          <motion.section key="island" className="island" data-mode={mode} aria-label={tr("call")} initial={{ ...size, y: -90, opacity: 0, scale: 0.9 }} animate={{ ...size, y: 0, opacity: 1, scale: 1 }} exit={{ y: -90, opacity: 0, scale: 0.9, transition: { duration: 0.2 } }} transition={SPRING}>
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.div key={mode} className={"isl-" + mode} initial={{ opacity: 0 }} animate={{ opacity: 1, transition: { delay: 0.08, duration: 0.16 } }} exit={{ opacity: 0, transition: { duration: 0.08 } }}>
                {mode === "ring" ? <RingView r={ring!} /> : mode === "pill" ? <Pill /> : <Stage full={full} />}
              </motion.div>
            </AnimatePresence>
          </motion.section>)}
        </AnimatePresence>
        <AnimatePresence>{ring && phase !== "idle" && <motion.section key="second" className="island second" data-mode="ring" initial={{ y: -30, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -30, opacity: 0 }} transition={SPRING}><div className="isl-ring"><RingView r={ring} /></div></motion.section>}</AnimatePresence>
      </div>
    </>
  );
}
function RingView({ r }: { r: Ring }) {
  const t = useT();
  return (
    <div className="ring" role="alertdialog" aria-label={t("incoming_call")}>
      <span className="ring-ava"><Avatar login={r.group ? undefined : r.login} group={r.group ? r.room.slice(5) : undefined} name={r.title} size={52} /></span>
      <span className="ring-tx"><b>{r.title}</b><small>{r.group && r.name !== r.title ? t("incoming_group", { name: r.name }) : t("incoming_call")}</small></span>
      <button type="button" className="call-b bad" aria-label={t("decline")} onClick={() => decline(r)}><PhoneOff size={20} /></button><button type="button" className="call-b good" aria-label={t("answer")} onClick={() => answer(r)}><Phone size={20} /></button>
    </div>
  );
}
function Clock() { const at = useCall((s) => s.answeredAt), phase = useCall((s) => s.phase), kind = useCall((s) => s.kind), n = useCall((s) => s.peers.length), up = useCall((s) => s.peers.some((p) => p.conn === "connected")), t = useT(); useTick(1000, !!at); return <>{phase === "joining" ? t("connecting") : !at ? t(kind === "dm" ? "calling" : "call_alone") : n && !up ? t("connecting") : dur((Date.now() - at) / 1000)}</>; }

function Pill() {
  const t = useT(), s = useCall(), me = useStore((x) => x.me!), show = s.peers.slice(0, 3);
  return (
    <>
      <button type="button" className="pill-go" aria-label={t("expand")} onClick={() => useCall.setState({ big: true })}>
        <span className="pill-avas">{(show.length ? show : [{ login: me.login, name: me.name }]).map((p) => <Avatar key={p.login} login={p.login} name={p.name} size={32} />)}</span>
        <span className="pill-tx"><b>{s.title}</b><small><Clock /></small></span>{show[0] && <Wave login={show[0].login} />}
      </button>
      <button type="button" className="call-b tiny" data-off={!s.mic || undefined} aria-label={t(s.mic ? "mic_off" : "mic_on")} aria-pressed={!s.mic} onClick={() => setMic(!s.mic)}>{s.mic ? <Mic size={17} /> : <MicOff size={17} />}</button>
      <button type="button" className="call-b tiny bad" aria-label={t("hang_up")} onClick={() => endCall()}><PhoneOff size={17} /></button>
    </>
  );
}

const useFull = () => { const [f, set] = useState(!!document.fullscreenElement); useEffect(() => { const x = () => set(!!document.fullscreenElement); document.addEventListener("fullscreenchange", x); return () => document.removeEventListener("fullscreenchange", x); }, []); return f; };
type Tile = { key: string; login: string; name: string; screen: boolean };
// The biggest 16:9 box that lets n of them fit.
function fit(n: number, W: number, H: number, gap: number, ratio: number) { let best = { w: 0, h: 0, cols: 1 }; for (let c = 1; c <= n; c++) { const r = Math.ceil(n / c), w = Math.min((W - gap * (c - 1)) / c, ((H - gap * (r - 1)) / r) * ratio); if (w > best.w) best = { w, h: w / ratio, cols: c }; } return best; }
type Rect = { x: number; y: number; w: number; h: number };
function layout(tiles: Tile[], focus: string, W: number, H: number, phone: boolean): Record<string, Rect> {
  const gap = 10, out: Record<string, Rect> = {}, grid = (l: Tile[], X: number, Y: number, w: number, h: number, ratio: number) => { if (!l.length) return; const f = fit(l.length, w, h, gap, ratio), rows = Math.ceil(l.length / f.cols), top = Y + (h - rows * f.h - (rows - 1) * gap) / 2; l.forEach((x, i) => { const r = Math.floor(i / f.cols), inRow = r === rows - 1 ? l.length - r * f.cols : f.cols, left = X + (w - inRow * f.w - (inRow - 1) * gap) / 2; out[x.key] = { x: left + (i % f.cols) * (f.w + gap), y: top + r * (f.h + gap), w: f.w, h: f.h }; }); };
  if (!W || !H) return out;
  const main = tiles.find((x) => x.key === focus);
  if (!main) {
    // Two on a phone: the other person fills the screen, you sit in the corner.
    if (phone && tiles.length === 2) { const [me, other] = tiles; out[other.key] = { x: 0, y: 0, w: W, h: H }; out[me.key] = { x: W - 118, y: H - 168, w: 108, h: 158 }; return out; }
    grid(tiles, 0, 0, W, H, phone && H > W && tiles.length < 5 ? 1 : 16 / 9); return out;
  }
  const rest = tiles.filter((x) => x !== main), side = !phone && W > 760;
  if (!rest.length) out[main.key] = { x: 0, y: 0, w: W, h: H };
  else if (side) { const w = 200; out[main.key] = { x: 0, y: 0, w: W - w - gap, h: H }; const h = Math.min(w * 0.5625, (H - gap * (rest.length - 1)) / rest.length); rest.forEach((x, i) => { out[x.key] = { x: W - w, y: i * (h + gap), w, h }; }); }
  else { const h = 92, w = Math.min(130, (W - gap * (rest.length - 1)) / rest.length); out[main.key] = { x: 0, y: 0, w: W, h: H - h - gap }; rest.forEach((x, i) => { out[x.key] = { x: i * (w + gap), y: H - h, w, h }; }); }
  return out;
}

function Stage({ full }: { full: boolean }) {
  const t = useT(), s = useCall(), me = useStore((x) => x.me!), phone = usePhone(), touch = useMedia("(pointer: coarse)"), area = useRef<HTMLDivElement>(null), [box, setBox] = useState({ w: 0, h: 0 }), [focus, setFocus] = useState(""), link = useStore((x) => x.chats.find((c) => c.room === s.room)?.link), root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { const el = area.current!, f = () => setBox({ w: el.clientWidth, h: el.clientHeight }); f(); const o = new ResizeObserver(f); o.observe(el); return () => o.disconnect(); }, []);
  useEffect(() => { root.current?.focus({ preventScroll: true }); return () => { if (document.fullscreenElement) void document.exitFullscreen(); }; }, []);
  const tiles = useMemo((): Tile[] => [{ key: me.login, login: me.login, name: t("you"), screen: false }, ...s.peers.map((p) => ({ key: p.login, login: p.login, name: p.name, screen: false })), ...(s.sharing ? [{ key: "s:" + me.login, login: me.login, name: t("your_screen"), screen: true }] : []), ...s.peers.filter((p) => p.screen).map((p) => ({ key: "s:" + p.login, login: p.login, name: t("screen_of", { name: p.name }), screen: true }))], [s.peers, s.sharing, me.login, t]);
  // A newly shared screen takes the big spot; choosing another tile by hand wins after that.
  const screens = tiles.filter((x) => x.screen).map((x) => x.key).join(), seen = useRef("");
  useEffect(() => { const now = screens.split(",").filter(Boolean), fresh = now.find((k) => !seen.current.split(",").includes(k) && k !== "s:" + me.login); if (fresh) setFocus(fresh); seen.current = screens; }, [screens, me.login]);
  const on = tiles.some((x) => x.key === focus) ? focus : "", at = layout(tiles, on, box.w, box.h, phone), pip = phone && !on && tiles.length === 2;
  const shrink = () => { if (document.fullscreenElement) void document.exitFullscreen(); useCall.setState({ big: false }); };
  return (
    <div className="stage" ref={root} tabIndex={-1} onKeyDown={(e) => { if (e.key === "Escape") shrink(); }}>
      <header className="stage-head"><span><b>{s.locked && <Lock size={14} />}{s.title}</b><small><Clock />{s.declinedBy ? " · " + t("call_declined", { name: s.declinedBy }) : ""}</small></span>
        {link && <CB label={t("message")} onClick={() => { shrink(); go(link); }}><MessageSquare size={18} /></CB>}{!phone && document.fullscreenEnabled && <CB label={t("fullscreen")} onClick={() => (full ? document.exitFullscreen() : document.documentElement.requestFullscreen().catch(() => {}))}>{full ? <Scan size={18} /> : <Maximize2 size={18} />}</CB>}<CB label={t("shrink")} onClick={shrink}><Minimize2 size={18} /></CB></header>
      <div className="tiles" ref={area} data-pip={pip || undefined}><AnimatePresence>{tiles.map((x, i) => at[x.key] && <TileView key={x.key} x={x} r={at[x.key]} pip={pip && i === 0} focused={on === x.key} onFocus={() => setFocus(on === x.key ? "" : x.key)} />)}</AnimatePresence></div>
      <footer className="stage-bar">
        <CB label={t(s.mic ? "mic_off" : "mic_on")} off={!s.mic} onClick={() => setMic(!s.mic)}>{s.mic ? <Mic size={21} /> : <MicOff size={21} />}</CB>
        <CB label={t(s.cam ? "cam_off" : "cam_on")} on={s.cam} onClick={() => void toggleCam()}>{s.cam ? <Camera size={21} /> : <CameraOff size={21} />}</CB>
        {s.cam && touch && <CB label={t("flip_cam")} onClick={() => void flipCam()}><SwitchCamera size={21} /></CB>}
        {canShare && <CB label={t(s.sharing ? "share_stop" : "share")} on={s.sharing} onClick={(e) => (s.sharing ? void toggleScreen() : openMenu(e.currentTarget, [{ icon: <MonitorUp size={17} />, label: t("share"), run: () => void toggleScreen(false) }, { icon: <Ear size={17} />, label: t("share_sound"), run: () => void toggleScreen(true) }]))}>{s.sharing ? <MonitorX size={21} /> : <MonitorUp size={21} />}</CB>}
        <CB label={t(s.deaf ? "undeafen" : "deafen")} off={s.deaf} onClick={() => setDeaf(!s.deaf)}>{s.deaf ? <EarOff size={21} /> : <Ear size={21} />}</CB>
        <CB label={t("call_settings")} onClick={(e) => void settings(e.currentTarget)}><Settings2 size={21} /></CB>
        <CB label={t("hang_up")} className="bad wide" onClick={() => endCall()}><PhoneOff size={22} /></CB>
      </footer>
    </div>
  );
}
function CB({ label, on, off, className, children, onClick }: { label: string; on?: boolean; off?: boolean; className?: string; children: ReactNode; onClick: (e: React.MouseEvent<HTMLButtonElement>) => void }) { return <button type="button" className={cx("call-b", className)} data-on={on || undefined} data-off={off || undefined} aria-label={label} data-tip={label} onClick={onClick}>{children}</button>; }

async function settings(el: HTMLElement) {
  const all = await navigator.mediaDevices.enumerateDevices().catch(() => []), cur = devices(), s = useCall.getState(), owner = useStore.getState().chats.find((c) => c.room === s.room)?.owner && s.kind === "group";
  const list = (kind: MediaDeviceKind, k: "mic" | "spk" | "cam"): Item[] => [{ label: tr("default_dev"), checked: !cur[k], run: () => void setDevice(k, "") }, ...all.filter((d) => d.kind === kind && d.deviceId && d.deviceId !== "default").map((d) => ({ label: d.label || kind, checked: cur[k] === d.deviceId, run: () => void setDevice(k, d.deviceId) }))];
  openMenu(el, [{ icon: <Mic size={17} />, label: tr("microphone"), sub: list("audioinput", "mic") }, ...("setSinkId" in HTMLMediaElement.prototype ? [{ icon: <Ear size={17} />, label: tr("speaker"), sub: list("audiooutput", "spk") }] : []), { icon: <Camera size={17} />, label: tr("camera"), sub: list("videoinput", "cam") }, "-",
    { label: tr("noise"), checked: noiseOn(), run: () => void noise(!noiseOn()) }, { label: tr("ptt"), checked: ptt(), run: () => setPtt(!ptt()) },
    ...(owner ? ["-", { icon: <VolumeX size={17} />, label: tr("mute_all"), run: () => mod("mute-all") }, { label: tr("mute_entry"), checked: s.muteOnEntry, run: () => mod(s.muteOnEntry ? "moe-off" : "moe-on") }, { label: tr("lock_call"), checked: s.locked, run: () => mod(s.locked ? "unlock" : "lock") }] as Item[] : [])]);
}
function Vol({ login, name }: { login: string; name: string }) { const t = useT(), [v, set] = useState(() => volumeOf(login)); return <label className="vol"><span>{name}</span><input type="range" min={0} max={1} step={0.05} value={v} aria-label={`${t("volume")}: ${name}`} onChange={(e) => { const n = Number(e.target.value); set(n); setVolume(login, n); }} /><small>{Math.round(v * 100)}%</small></label>; }

function TileView({ x, r, pip, focused, onFocus }: { x: Tile; r: Rect; pip: boolean; focused: boolean; onFocus: () => void }) {
  const t = useT(), me = useStore((s) => s.me!.login), rev = useCall((s) => s.rev), p = useCall((s) => s.peers.find((y) => y.login === x.login)), mic = useCall((s) => s.mic), self = x.login === me, muted = self ? !mic : p?.mic === false;
  const track = x.screen ? screenTrackOf(x.login) : camOf(x.login), show = track && track.readyState === "live" && (self || !track.muted) ? track : null, small = Math.min(r.w, r.h) < 130;
  const menu = (e: React.MouseEvent) => {
    e.preventDefault(); if (self || x.screen) return; const s = useCall.getState(), owner = s.kind === "group" && useStore.getState().chats.find((c) => c.room === s.room)?.owner;
    openMenu(e, [{ icon: <MessageSquare size={17} />, label: t("message"), run: () => { useCall.setState({ big: false }); go("/beta/dm/" + x.login); } }, ...(owner ? [{ icon: <MicOff size={17} />, label: t("mute_person", { name: x.name }), run: () => mod("mute", x.login) }, { icon: <UserX size={17} />, label: t("kick_call"), danger: true, run: () => mod("kick", x.login) }] as Item[] : [])], <Vol login={x.login} name={x.name} />);
  };
  return (
    <motion.div className="tile" data-rev={rev} data-screen={x.screen || undefined} data-pip={pip || undefined} data-video={!!show || undefined} data-focus={focused || undefined} initial={{ opacity: 0, scale: 0.85, x: r.x, y: r.y, width: r.w, height: r.h }} animate={{ opacity: 1, scale: 1, x: r.x, y: r.y, width: r.w, height: r.h }} exit={{ opacity: 0, scale: 0.8 }} transition={SPRING} onContextMenu={menu}>
      <button type="button" className="tile-go" aria-label={x.name} aria-pressed={focused} onClick={onFocus} />
      {show ? <Video track={show} mirror={self && !x.screen} /> : <span className="tile-ava"><Avatar login={x.login} name={x.name} size={Math.max(36, Math.min(120, Math.min(r.w, r.h) * 0.42))} /></span>}
      <span className="tile-name">{muted && !x.screen && <MicOff size={13} aria-label={t("mic_off")} />}{!x.screen && !muted && <Wave login={x.login} />}{!small && <span>{x.name}</span>}</span>
      {p && p.conn !== "connected" && <span className="tile-wait">{t(p.conn === "failed" ? "e_network" : "connecting")}</span>}
    </motion.div>
  );
}
function Video({ track, mirror }: { track: MediaStreamTrack; mirror: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => { const v = ref.current!; v.srcObject = new MediaStream([track]); void v.play().catch(() => {}); return () => { v.srcObject = null; }; }, [track]);
  return <video ref={ref} autoPlay playsInline muted data-mirror={mirror || undefined} />;
}
