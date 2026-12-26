// A call has three looks. On a computer it sits in its own column between the chats and the open
// chat ("dock"), can fill the window ("full"), or shrink to a bar above the bottom tabs ("mini").
// A phone goes straight to "full". Dock and full are one element, so video never restarts.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Camera, CameraOff, Ear, EarOff, Lock, Maximize2, MessageSquare, Mic, MicOff, Minimize2, Minus, MonitorUp, MonitorX, Move, Phone, PhoneOff, Scan, Settings2, SwitchCamera, UserX, VolumeX } from "lucide-react";
import { useStore } from "../lib/store";
import { go } from "../lib/router";
import { t as tr, useT, type Key } from "../lib/i18n";
import { dur } from "../lib/format";
import { answer, camOf, canShare, decline, devices, endCall, flipCam, mod, noise, noiseOn, ptt, screenTrackOf, setDeaf, setDevice, setMic, setPtt, setVolume, toggleCam, toggleScreen, volumeOf } from "../call/engine";
import { PLACES, setPlace, useCall, usePlace, type Ring } from "../call/state";
import { Wave } from "../bencho/Wave";
import { Avatar, cx, openMenu, useMedia, usePhone, useTick, useWin, type Item } from "../ui/ui";

const SPRING = { type: "spring", stiffness: 330, damping: 34, mass: 0.9 } as const;

export function useCallMode(): "" | "dock" | "full" | "mini" {
  const phase = useCall((s) => s.phase), view = useCall((s) => s.view), phone = usePhone(), win = useWin();
  return phase === "idle" ? "" : view === "mini" ? "mini" : view === "full" || phone || win.w < 980 ? "full" : "dock";
}

// ---------- incoming ----------
export function Incoming() {
  const ring = useCall((s) => s.ring), busy = useCall((s) => s.phase !== "idle"), phone = usePhone(), at = usePlace((s) => s.at);
  const look = busy ? "tr" : phone ? "phone" : at, big = look === "center" || look === "phone";
  return (
    <AnimatePresence>{ring && (
      <motion.div key={look} className="ring-at" data-at={look} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.15 } }}>
        <motion.section className="ring" data-big={big || undefined} role="alertdialog" aria-label={tr("incoming_call")} initial={look === "phone" ? { y: 0 } : big ? { scale: 0.9, y: 14 } : { y: -24, scale: 0.96 }} animate={{ scale: 1, y: 0 }} transition={SPRING}><RingView r={ring} big={big} movable={!busy && !phone} /></motion.section>
      </motion.div>)}
    </AnimatePresence>
  );
}
function RingView({ r, big, movable }: { r: Ring; big: boolean; movable: boolean }) {
  const t = useT(), at = usePlace((s) => s.at), sub = r.group && r.name !== r.title ? t("incoming_group", { name: r.name }) : t("incoming_call");
  const btn = (cls: string, l: string, icon: ReactNode, run: () => void) => <span className="ring-b"><button type="button" className={"call-b " + cls} aria-label={l} onClick={run}>{icon}</button>{big && <small aria-hidden="true">{l}</small>}</span>;
  return (
    <>
      {movable && <button type="button" className="ring-move" aria-label={t("ring_place")} data-tip={t("ring_place")} onClick={(e) => openMenu(e.currentTarget, [{ head: t("ring_place") }, ...PLACES.map((k): Item => ({ label: t(("ring_" + k) as Key), radio: true, checked: at === k, run: () => setPlace(k) }))])}><Move size={15} /></button>}
      <span className="ring-ava"><Avatar login={r.group ? undefined : r.login} group={r.group ? r.room.slice(5) : undefined} name={r.title} size={big ? 104 : 48} /></span>
      <span className="ring-tx"><b>{r.title}</b><small>{sub}</small></span>
      <span className="ring-bs">{btn("bad", t("decline"), <PhoneOff size={big ? 25 : 19} />, () => decline(r))}{btn("good", t("answer"), <Phone size={big ? 25 : 19} />, () => answer(r))}</span>
    </>
  );
}
function Clock() { const at = useCall((s) => s.answeredAt), phase = useCall((s) => s.phase), kind = useCall((s) => s.kind), n = useCall((s) => s.peers.length), up = useCall((s) => s.peers.some((p) => p.conn === "connected")), t = useT(); useTick(1000, !!at); return <>{phase === "joining" ? t("connecting") : !at ? t(kind === "dm" ? "calling" : "call_alone") : n && !up ? t("connecting") : dur((Date.now() - at) / 1000)}</>; }

const peerOf = (room: string) => useStore.getState().chats.find((c) => c.room === room);

export function CallBar() {
  const t = useT(), s = useCall(), dm = peerOf(s.room);
  return (
    <motion.section className="call-bar" aria-label={t("call")} initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.2 }}><div>
      <button type="button" className="bar-go" aria-label={t("expand")} onClick={() => useCall.setState({ view: "dock" })}><Avatar login={dm?.login} group={dm?.id} name={s.title} size={34} /><span><b>{s.title}</b><small><Clock /></small></span>{s.peers[0] && <Wave login={s.peers[0].login} />}</button>
      <button type="button" className="call-b tiny" data-off={!s.mic || undefined} aria-label={t(s.mic ? "mic_off" : "mic_on")} onClick={() => setMic(!s.mic)}>{s.mic ? <Mic size={17} /> : <MicOff size={17} />}</button>
      <button type="button" className="call-b tiny bad" aria-label={t("hang_up")} onClick={() => endCall()}><PhoneOff size={17} /></button>
    </div></motion.section>
  );
}

const useFull = () => { const [f, set] = useState(!!document.fullscreenElement); useEffect(() => { const x = () => set(!!document.fullscreenElement); document.addEventListener("fullscreenchange", x); return () => document.removeEventListener("fullscreenchange", x); }, []); return f; };
type Tile = { key: string; login: string; name: string; screen: boolean; wait?: boolean };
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
  else { const h = 92, w = Math.min(130, (W - gap * (rest.length - 1)) / rest.length); const mh = phone ? H - h - gap : Math.min(H - h - gap, W * 0.7), y = (H - mh - gap - h) / 2; out[main.key] = { x: 0, y, w: W, h: mh }; rest.forEach((x, i) => { out[x.key] = { x: i * (w + gap), y: y + mh + gap, w, h }; }); }
  return out;
}

export function CallPanel({ mode }: { mode: "dock" | "full" }) {
  const t = useT(), s = useCall(), full = useFull(), dock = mode === "dock", phone = usePhone(), win = useWin(), canDock = !phone && win.w >= 980, me = useStore((x) => x.me!), touch = useMedia("(pointer: coarse)"), area = useRef<HTMLDivElement>(null), [box, setBox] = useState({ w: 0, h: 0 }), [focus, setFocus] = useState(""), link = useStore((x) => x.chats.find((c) => c.room === s.room)?.link), root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { const el = area.current!, f = () => setBox({ w: el.clientWidth, h: el.clientHeight }); f(); const o = new ResizeObserver(f); o.observe(el); return () => o.disconnect(); }, []);
  useEffect(() => { if (!dock) root.current?.focus({ preventScroll: true }); }, [dock]);
  useEffect(() => () => { if (document.fullscreenElement) void document.exitFullscreen(); }, []);
  const callee = s.kind === "dm" && !s.answeredAt && !s.peers.length && !s.declinedBy ? peerOf(s.room) : undefined;
  const tiles = useMemo((): Tile[] => [{ key: me.login, login: me.login, name: t("you"), screen: false }, ...s.peers.map((p) => ({ key: p.login, login: p.login, name: p.name, screen: false })), ...(callee?.login ? [{ key: callee.login, login: callee.login, name: callee.name, screen: false, wait: true }] : []), ...(s.sharing ? [{ key: "s:" + me.login, login: me.login, name: t("your_screen"), screen: true }] : []), ...s.peers.filter((p) => p.screen).map((p) => ({ key: "s:" + p.login, login: p.login, name: t("screen_of", { name: p.name }), screen: true }))], [s.peers, s.sharing, me.login, callee, t]);
  // A newly shared screen takes the big spot; choosing another tile by hand wins after that.
  const screens = tiles.filter((x) => x.screen).map((x) => x.key).join(), seen = useRef("");
  useEffect(() => { const now = screens.split(",").filter(Boolean), fresh = now.find((k) => !seen.current.split(",").includes(k) && k !== "s:" + me.login); if (fresh) setFocus(fresh); seen.current = screens; }, [screens, me.login]);
  const on = tiles.some((x) => x.key === focus) ? focus : "", at = layout(tiles, on, box.w, box.h, phone), pip = phone && !on && tiles.length === 2;
  const shrink = () => { if (document.fullscreenElement) void document.exitFullscreen(); useCall.setState({ view: canDock && !dock ? "dock" : "mini" }); };
  return (
    <section className="call-panel" data-mode={mode} aria-label={t("call")}><div className="stage" ref={root} tabIndex={-1} onKeyDown={(e) => { if (e.key === "Escape" && !dock) shrink(); }}>
      <header className="stage-head"><span><b>{s.locked && <Lock size={14} />}{s.title}</b><small><Clock />{s.declinedBy ? " · " + t("call_declined", { name: s.declinedBy }) : ""}</small></span>
        {link && !dock && <CB label={t("message")} onClick={() => { shrink(); go(link); }}><MessageSquare size={18} /></CB>}{dock && <CB label={t("enlarge")} onClick={() => useCall.setState({ view: "full" })}><Maximize2 size={17} /></CB>}{!dock && !phone && document.fullscreenEnabled && <CB label={t("fullscreen")} onClick={() => (full ? document.exitFullscreen() : document.documentElement.requestFullscreen().catch(() => {}))}>{full ? <Scan size={18} /> : <Maximize2 size={18} />}</CB>}<CB label={t("shrink")} onClick={shrink}>{dock ? <Minus size={18} /> : <Minimize2 size={18} />}</CB></header>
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
    </div></section>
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
    openMenu(e, [{ icon: <MessageSquare size={17} />, label: t("message"), run: () => { useCall.setState((c) => ({ view: c.view === "full" || matchMedia("(max-width: 760px)").matches ? "mini" : c.view })); go("/beta/dm/" + x.login); } }, ...(owner ? [{ icon: <MicOff size={17} />, label: t("mute_person", { name: x.name }), run: () => mod("mute", x.login) }, { icon: <UserX size={17} />, label: t("kick_call"), danger: true, run: () => mod("kick", x.login) }] as Item[] : [])], <Vol login={x.login} name={x.name} />);
  };
  return (
    <motion.div className="tile" data-rev={rev} data-screen={x.screen || undefined} data-pip={pip || undefined} data-video={!!show || undefined} data-focus={focused || undefined} data-wait={x.wait || undefined} initial={{ opacity: 0, scale: 0.85, x: r.x, y: r.y, width: r.w, height: r.h }} animate={{ opacity: 1, scale: 1, x: r.x, y: r.y, width: r.w, height: r.h }} exit={{ opacity: 0, scale: 0.8 }} transition={SPRING} onContextMenu={menu}>
      <button type="button" className="tile-go" aria-label={x.name} aria-pressed={focused} onClick={onFocus} />
      {show ? <Video track={show} mirror={self && !x.screen} /> : <span className="tile-ava"><Avatar login={x.login} name={x.name} size={Math.max(36, Math.min(120, Math.min(r.w, r.h) * 0.42))} /></span>}
      <span className="tile-name">{muted && !x.screen && <MicOff size={13} aria-label={t("mic_off")} />}{!x.screen && !x.wait && !muted && <Wave login={x.login} />}{!small && <span>{x.name}</span>}</span>
      {x.wait && <span className="tile-wait">{t("calling")}</span>}{p && p.conn !== "connected" && <span className="tile-wait">{t(p.conn === "failed" ? "e_network" : "connecting")}</span>}
    </motion.div>
  );
}
function Video({ track, mirror }: { track: MediaStreamTrack; mirror: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => { const v = ref.current!; v.srcObject = new MediaStream([track]); void v.play().catch(() => {}); return () => { v.srcObject = null; }; }, [track]);
  return <video ref={ref} autoPlay playsInline muted data-mirror={mirror || undefined} />;
}
