// A call has three looks. On a computer it sits in its own column between the chats and the open
// chat ("dock"), can fill the window ("full"), or shrink to a bar above the bottom tabs ("mini").
// or have a window of its own ("window", see call/window.ts). The dock sits left, on top or right.
// A phone goes straight to "full". Dock and full are one element, so video never restarts.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { Camera, CameraOff, ChevronDown, Ear, EarOff, Hand, Headphones, Lock, Maximize2, MessageSquare, Mic, MicOff, Minimize2, Minus, MonitorUp, MonitorX, Move, PanelLeft, PanelRight, PanelTop, Phone, PhoneOff, PictureInPicture2, Pin, PinOff, Podcast, Square, Scan, Settings2, SwitchCamera, UserX, Volume2, VolumeX, X } from "lucide-react";
import { useStore } from "../lib/store";
import { can, findChannel } from "../lib/servers";
import { go, useRoute } from "../lib/router";
import { mirrored, t as tr, useT, type Key } from "../lib/i18n";
import { dur } from "../lib/format";
import { answer, askStage, camOf, canShare, decline, devices, endCall, flipCam, mod, noise, noiseOn, refuseStage, screenTrackOf, setDeaf, setDevice, setMic, setVolume, speak, stepDown, toggleCam, toggleScreen, volumeOf } from "../call/engine";
import { bindOf, keyNames, useBinds } from "../lib/binds";
import { PLACES, setPlace, setSide, setTalk, SIDES, talkMode, useCall, usePlace, useSide, useTalk, type Ring, type Side } from "../call/state";
import { focusWin, pin, popIn, popOut, shell, useCallWin } from "../call/window";
import { isPhone, zoom } from "../lib/theme";
import { Wave } from "../bencho/Wave";
import { openDialog } from "./Dialogs";
import { OPEN, TAB } from "../ui/Glide";
import { Avatar, closeMenu, cx, openMenu, useMedia, usePhone, useTick, useWin, type Item } from "../ui/ui";
import { Slot } from "../plugins/Slot";

const canPop = matchMedia("(any-pointer: fine)").matches && !window.Android;
const SPRING = OPEN;

export function useCallMode(): "" | "dock" | "full" | "mini" | "window" {
  const phase = useCall((s) => s.phase), view = useCall((s) => s.view), phone = usePhone(), win = useWin();
  return phase === "idle" ? "" : view === "mini" ? "mini" : view === "window" ? "window" : view === "full" || phone || win.w < 980 ? "full" : "dock";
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

// Who may mute and remove others: the owner of a group, or in a voice channel whoever has that right.
const mods = (room: string) => { const s = useStore.getState(); return !!s.chats.find((c) => c.room === room)?.owner || can(findChannel(s.servers, room)?.s, "voice"); };
const peerOf = (room: string) => useStore.getState().chats.find((c) => c.room === room);

export function CallBar() {
  const t = useT(), s = useCall(), dm = peerOf(s.room), sv = findChannel(useStore((x) => x.servers), s.room), me = useStore((x) => x.me!.login), hears = !!s.stage && !s.stage.speakers.includes(me), Icon = s.stage ? Podcast : Volume2;
  return (
    <motion.section className="call-bar" aria-label={t("call")} initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.2 }}><div>
      <button type="button" className="bar-go" aria-label={t(s.view === "window" ? "win_show" : "expand")} onClick={() => (s.view === "window" ? focusWin() : useCall.setState({ view: "dock" }))}><Avatar login={dm?.login} group={dm?.id} server={sv?.s.id} name={sv?.s.name || s.title} size={34} /><span><b>{sv && <Icon size={14} />}{sv?.c.name || s.title}</b><small><Clock />{sv && ` · ${sv.s.name}`}</small></span>{s.peers[0] && <Wave login={s.peers[0].login} />}</button>
      {s.view === "window" && <button type="button" className="call-b tiny" aria-label={t("win_back")} data-tip={t("win_back")} onClick={popIn}><PanelLeft size={17} /></button>}
      {hears ? <HandBtn tiny /> : <button type="button" className="call-b tiny" data-off={!s.mic || undefined} aria-label={t(s.mic ? "mic_off" : "mic_on")} onClick={() => setMic(!s.mic)}>{s.mic ? <Mic size={17} /> : <MicOff size={17} />}</button>}
      <button type="button" className="call-b tiny bad" aria-label={t("hang_up")} onClick={() => endCall()}><PhoneOff size={17} /></button>
    </div></motion.section>
  );
}

const useFull = (d: Document) => { const [f, set] = useState(!!d.fullscreenElement); useEffect(() => { const x = () => set(!!d.fullscreenElement); d.addEventListener("fullscreenchange", x); return () => d.removeEventListener("fullscreenchange", x); }, [d]); return f; };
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

// The call's own window: the same panel, drawn into the other document.
export function CallWindow() { const win = useCallWin((s) => s.win), on = useCall((s) => s.phase !== "idle" && s.view === "window"); return on && win && !win.closed ? createPortal(<CallPanel mode="window" doc={win.document} />, win.document.getElementById("call-root")!) : null; }

const SIDE_IC = { left: PanelLeft, top: PanelTop, right: PanelRight };
// "left" is the side by the chat list; in a mirrored language that one is on the right.
const real = (k: Side): Side => !mirrored() || k === "top" ? k : k === "left" ? "right" : "left";
const placeMenu = (el: HTMLElement) => { const view = useCall.getState().view, at = useSide.getState().at; openMenu(el, [{ head: tr("call_place") }, ...SIDES.map((k): Item => { const I = SIDE_IC[real(k)]; return { icon: <I size={17} />, label: tr(("side_" + real(k)) as Key), radio: true, checked: view !== "window" && at === k, run: () => { setSide(k); popIn(); useCall.setState({ view: "dock" }); } }; }), { icon: <PictureInPicture2 size={17} />, label: tr("side_window"), radio: true, checked: view === "window", run: popOut }]); };

// Drag the panel by its header or by the move button: to an edge of the chat, or out of the window.
let dragged = 0;   // when a drag ended on the button, so that its click doesn't open the menu as well
function dragCall(e: React.PointerEvent<HTMLElement>) {
  const btn = (e.target as Element).closest("button"), grab = !!btn?.hasAttribute("data-grab"); if (e.button || (btn ? !grab : e.pointerType === "touch")) return;
  const el = e.currentTarget, x0 = e.clientX, y0 = e.clientY; let live = false; if (!grab) el.setPointerCapture(e.pointerId);
  const over = (x: number, y: number): Side | "window" | "" => {
    if (x < -8 || y < -8 || x > innerWidth + 8 || y > innerHeight + 8) return "window";
    const s = document.querySelector(".app > .side")?.getBoundingClientRect(), W = mirrored() ? s?.left ?? innerWidth : innerWidth - (s?.right || 0), rx = mirrored() ? (W - x) / W : (x - innerWidth + W) / W, ry = y / innerHeight, m = Math.min(rx, 1 - rx, ry);
    return m > 0.36 ? "" : m === ry ? "top" : m === rx ? "left" : "right";
  };
  const move = (m: PointerEvent) => { if (!live && Math.hypot(m.clientX - x0, m.clientY - y0) < 7) return; if (!live) { closeMenu(); el.setPointerCapture(m.pointerId); } live = true; document.body.classList.add("moving"); useSide.setState({ drag: { x: m.clientX / zoom(), y: m.clientY / zoom() }, over: over(m.clientX, m.clientY) }); };
  const end = (drop: boolean) => { removeEventListener("pointermove", move); removeEventListener("pointerup", up); el.removeEventListener("lostpointercapture", lost); removeEventListener("keydown", esc, true); document.body.classList.remove("moving"); const to = useSide.getState().over; useSide.setState({ drag: null, over: "" }); if (live) dragged = Date.now(); if (live && drop && to) to === "window" ? popOut() : setSide(to); };
  const up = () => end(true), lost = () => end(false), esc = (k: KeyboardEvent) => { if (k.key === "Escape") { k.stopPropagation(); end(false); } };
  addEventListener("pointermove", move); addEventListener("pointerup", up); el.addEventListener("lostpointercapture", lost); addEventListener("keydown", esc, true);
}
export function DropZones() {
  const t = useT(), drag = useSide((s) => s.drag), over = useSide((s) => s.over), title = useCall((s) => s.title); if (!drag) return null;
  return <div className="zones" aria-hidden="true">{SIDES.map((k) => { const I = SIDE_IC[real(k)]; return <div key={k} className="zone" data-k={k} data-on={over === k || undefined}><I size={22} /><span>{t(("side_" + real(k)) as Key)}</span></div>; })}<div className="zone-chip" style={{ left: drag.x, top: drag.y }}>{over === "window" ? <PictureInPicture2 size={16} /> : <Move size={16} />}{over ? t(("side_" + (over === "window" ? over : real(over))) as Key) : title}</div></div>;
}

export function CallPanel({ mode, doc = document }: { mode: "dock" | "full" | "window"; doc?: Document }) {
  const t = useT(), talk = useTalk((x) => x.mode), key = useBinds((x) => bindOf("talk", x.own)), here = useRoute(), s = useCall(), link = useStore((x) => x.chats.find((c) => c.room === s.room)?.link || findChannel(x.servers, s.room)?.c.link), full = useFull(doc), dock = mode === "dock", own = mode === "window", small = usePhone(), phone = small && !own, win = useWin(), canDock = !small && win.w >= 980, side = useSide((x) => x.at), pinned = useCallWin((x) => x.pinned), sh = own ? shell() : null, pick = !small && canPop, under = dock && side === "top" && !!link && here.view === "chat" && here.key === link, mac = /Mac/.test(navigator.platform), me = useStore((x) => x.me!), touch = useMedia("(pointer: coarse)"), area = useRef<HTMLDivElement>(null), [box, setBox] = useState({ w: 0, h: 0 }), [focus, setFocus] = useState(""), root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { const el = area.current!, f = () => setBox({ w: el.clientWidth, h: el.clientHeight }); f(); const o = new (doc.defaultView as typeof window || window).ResizeObserver(f); o.observe(el); return () => o.disconnect(); }, [doc]);
  useEffect(() => { closeMenu(); if (!dock) root.current?.focus({ preventScroll: true }); }, [dock]);
  useEffect(() => () => { if (doc.fullscreenElement) void doc.exitFullscreen(); }, [doc]);
  const callee = s.kind === "dm" && !s.answeredAt && !s.peers.length && !s.declinedBy ? peerOf(s.room) : undefined;
  const hall = s.stage, up = !hall || hall.speakers.includes(me.login), on1 = useMemo(() => (hall ? s.peers.filter((p) => hall.speakers.includes(p.login)) : s.peers), [s.peers, hall]);
  const tiles = useMemo((): Tile[] => [...(up ? [{ key: me.login, login: me.login, name: t("you"), screen: false }] : []), ...on1.map((p) => ({ key: p.login, login: p.login, name: p.name, screen: false })), ...(callee?.login ? [{ key: callee.login, login: callee.login, name: callee.name, screen: false, wait: true }] : []), ...(s.sharing ? [{ key: "s:" + me.login, login: me.login, name: t("your_screen"), screen: true }] : []), ...on1.filter((p) => p.screen).map((p) => ({ key: "s:" + p.login, login: p.login, name: t("screen_of", { name: p.name }), screen: true }))], [on1, up, s.sharing, me.login, callee, t]);
  // A newly shared screen takes the big spot; choosing another tile by hand wins after that.
  const screens = tiles.filter((x) => x.screen).map((x) => x.key).join(), seen = useRef("");
  useEffect(() => { const now = screens.split(",").filter(Boolean), fresh = now.find((k) => !seen.current.split(",").includes(k) && k !== "s:" + me.login); if (fresh) setFocus(fresh); seen.current = screens; }, [screens, me.login]);
  const on = tiles.some((x) => x.key === focus) ? focus : "", at = layout(tiles, on, box.w, box.h, phone && !hall), pip = phone && !on && tiles.length === 2 && !hall;
  const shrink = () => { if (doc.fullscreenElement) void doc.exitFullscreen(); if (own) return popIn(); useCall.setState({ view: canDock && !dock ? "dock" : "mini" }); };
  return (
    <section className="call-panel" data-mode={mode} data-side={dock ? side : undefined} aria-label={t("call")}><div className="stage" ref={root} tabIndex={-1} onKeyDown={(e) => { if (e.key === "Escape" && mode === "full") shrink(); }}>
      <header className="stage-head" data-mac={(own && mac && !!sh) || undefined} data-drag={dock || undefined} onPointerDown={dock ? dragCall : undefined}><span>{(!under || s.locked) && <b>{s.locked && <Lock size={14} />}{!under && s.title}</b>}<small><Clock />{s.declinedBy ? " · " + t("call_declined", { name: s.declinedBy }) : ""}</small></span>
        {link && mode === "full" && <CB label={t("message")} onClick={() => { shrink(); go(link); }}><MessageSquare size={18} /></CB>}{!small && canPop && <CB label={t("call_place")} grab={dock} onClick={(e) => { if (Date.now() - dragged > 250) placeMenu(e.currentTarget); }}><Move size={17} /></CB>}{dock && <CB label={t("enlarge")} onClick={() => useCall.setState({ view: "full" })}><Maximize2 size={17} /></CB>}{!dock && !phone && doc.fullscreenEnabled && <CB label={t("fullscreen")} onClick={() => (full ? doc.exitFullscreen() : doc.documentElement.requestFullscreen().catch(() => {}))}>{full ? <Scan size={18} /> : <Maximize2 size={18} />}</CB>}{sh && <CB label={t(pinned ? "win_unpin" : "win_pin")} on={pinned} onClick={() => void pin()}>{pinned ? <PinOff size={17} /> : <Pin size={17} />}</CB>}
        {!own ? <CB label={t("shrink")} onClick={shrink}>{dock ? <Minus size={18} /> : <Minimize2 size={18} />}</CB> : sh && !mac ? <span className="win-bs"><CB label={t("shrink")} onClick={() => void sh("min")}><Minus size={17} /></CB><CB label={t("enlarge")} onClick={() => void sh("max")}><Square size={14} /></CB><CB label={t("win_back")} onClick={shrink}><X size={18} /></CB></span> : null}</header>
      <div className="tiles" ref={area} data-pip={pip || undefined}>{tiles.map((x, i) => at[x.key] && <TileView key={x.key} x={x} r={at[x.key]} pip={pip && i === 0} focused={on === x.key} onFocus={() => setFocus(on === x.key ? "" : x.key)} />)}{hall && !tiles.length && <p className="hall-none"><Podcast size={30} />{t("stage_none")}</p>}</div>
      {hall && <Audience />}
      <Slot at="call" />
      <footer className="stage-bar">
        {!up ? <HandBtn /> : <><Split label={pick ? t("microphone") : ""} off={!s.mic} open={(el) => void choose(el, "mic")}><CB label={talk === "open" || !key ? t(s.mic ? "mic_off" : "mic_on") : t(talk === "hold" ? "talk_hint_hold" : "talk_hint_toggle", { k: keyNames(key, t).join(" + ") })} off={!s.mic} onClick={() => setMic(!s.mic)}>{s.mic ? <Mic size={21} /> : <MicOff size={21} />}</CB></Split>
        <CB label={t(s.cam ? "cam_off" : "cam_on")} on={s.cam} onClick={() => void toggleCam()}>{s.cam ? <Camera size={21} /> : <CameraOff size={21} />}</CB>
        {s.cam && touch && <CB label={t("flip_cam")} onClick={() => void flipCam()}><SwitchCamera size={21} /></CB>}
        {canShare && <CB label={t(s.sharing ? "share_stop" : "share")} on={s.sharing} onClick={(e) => (s.sharing ? void toggleScreen() : openMenu(e.currentTarget, [{ icon: <MonitorUp size={17} />, label: t("share"), run: () => void toggleScreen(false, doc.defaultView || window) }, { icon: <Ear size={17} />, label: t("share_sound"), run: () => void toggleScreen(true, doc.defaultView || window) }]))}>{s.sharing ? <MonitorX size={21} /> : <MonitorUp size={21} />}</CB>}{hall && <CB label={t("stage_leave")} onClick={stepDown}><Headphones size={21} /></CB>}</>}
        <Split label={pick && canSpk ? t("speaker") : ""} off={s.deaf} open={(el) => void choose(el, "spk")}><CB label={t(s.deaf ? "undeafen" : "deafen")} off={s.deaf} onClick={() => setDeaf(!s.deaf)}>{s.deaf ? <EarOff size={21} /> : <Ear size={21} />}</CB></Split>
        <CB label={t("call_settings")} onClick={(e) => void settings(e.currentTarget)}><Settings2 size={21} /></CB>
        <CB label={t("hang_up")} className="bad wide" onClick={() => endCall()}><PhoneOff size={22} /></CB>
      </footer>
    </div></section>
  );
}
// ---------- an auditorium ----------
const mayModerate = (room: string) => mods(room), maySpeak = (room: string) => !!findChannel(useStore.getState().servers, room)?.c.speaks;
// A listener's main button: raise the hand, or start speaking for those who needn't ask.
function HandBtn({ tiny }: { tiny?: boolean }) {
  const t = useT(), me = useStore((s) => s.me!.login), room = useCall((s) => s.room), asked = useCall((s) => s.asked), hand = useCall((s) => !!s.stage?.hands.includes(me)), free = maySpeak(room) || !!asked, n = tiny ? 17 : 21, l = t(free ? "stage_speak" : hand ? "stage_hand_down" : "stage_hand");
  const go = () => (free ? void speak() : void askStage("hand", undefined, !hand));
  return tiny ? <button type="button" className="call-b tiny" data-on={hand || undefined} aria-label={l} data-tip={l} onClick={go}>{free ? <Mic size={n} /> : <Hand size={n} />}</button> : <button type="button" className="call-b hand" data-on={hand || undefined} aria-pressed={free ? undefined : hand} onClick={go}>{free ? <Mic size={n} /> : <Hand size={n} />}<span>{l}</span></button>;
}
// Everybody who listens, raised hands first. Whoever keeps order asks them up from here.
function Audience() {
  const t = useT(), s = useCall(), me = useStore((x) => x.me!.login), st = s.stage!, boss = mayModerate(s.room), rank = (l: string) => { const i = st.hands.indexOf(l); return i < 0 ? 1e6 : i; }, list = s.people.filter((p) => !st.speakers.includes(p.login)).sort((a, b) => rank(a.login) - rank(b.login) || a.name.localeCompare(b.name));
  const menu = (e: React.MouseEvent<HTMLElement>, p: { login: string; name: string }) => { const hand = st.hands.includes(p.login); if (!boss || p.login === me) return openDialog({ kind: "profile", login: p.login }); openMenu(e.currentTarget, [{ icon: <Mic size={17} />, label: t(hand ? "stage_let" : "stage_invite"), run: () => void askStage("invite", p.login) }, ...(hand ? [{ icon: <Hand size={17} />, label: t("stage_hand_down"), run: () => void askStage("hand", p.login, false) }] : []), { icon: <MessageSquare size={17} />, label: t("profile"), run: () => openDialog({ kind: "profile", login: p.login }) }, "-", { icon: <UserX size={17} />, label: t("kick_call"), danger: true, run: () => mod("kick", p.login) }]); };
  return (
    <section className="hall" aria-label={t("stage_hears")}>
      <AnimatePresence initial={false}>{s.asked && <motion.div className="hall-ask" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }}><div><Mic size={18} /><span>{t("stage_ask", { name: s.asked })}</span><button type="button" className="btn small primary" onClick={() => void speak()}>{t("stage_speak")}</button><button type="button" className="btn small" onClick={refuseStage}>{t("stage_no")}</button></div></motion.div>}</AnimatePresence>
      <h4>{t("stage_hears")} <b>{list.length}</b>{st.hands.length > 0 && <span><Hand size={13} />{st.hands.length}</span>}{st.max > 0 && <small>{t("stage_seats", { n: st.speakers.length, max: st.max })}</small>}</h4>
      <div className="hall-in">{list.map((p) => { const hand = st.hands.includes(p.login); return <motion.button layout key={p.login} type="button" className="hall-man" data-hand={hand || undefined} aria-label={p.name + (hand ? ", " + t("stage_hand_up") : "")} onClick={(e) => menu(e, p)} transition={TAB}><Avatar login={p.login} name={p.name} size={40} />{hand && <i><Hand size={13} /></i>}<small>{p.login === me ? t("you") : p.name}</small></motion.button>; })}</div>
    </section>
  );
}
function CB({ label, on, off, grab, className, children, onClick }: { label: string; grab?: boolean; on?: boolean; off?: boolean; className?: string; children: ReactNode; onClick: (e: React.MouseEvent<HTMLButtonElement>) => void }) { return <button type="button" className={cx("call-b", className)} data-on={on || undefined} data-off={off || undefined} data-grab={grab || undefined} aria-label={label} data-tip={label} onClick={onClick}>{children}</button>; }

// The arrow beside the microphone and sound buttons: pick the device without leaving the call. Computers only.
function Split({ label, off, open, children }: { label: string; off?: boolean; open: (el: HTMLElement) => void; children: ReactNode }) { return label ? <span className="call-split" data-off={off || undefined}>{children}<button type="button" className="call-more" aria-label={label} data-tip={label} aria-haspopup="menu" onClick={(e) => open(e.currentTarget)}><ChevronDown size={15} /></button></span> : <>{children}</>; }
const canSpk = "setSinkId" in HTMLMediaElement.prototype;
const KINDS = { mic: "audioinput", spk: "audiooutput", cam: "videoinput" } as const;
const found = () => navigator.mediaDevices.enumerateDevices().catch((): MediaDeviceInfo[] => []);
function choices(all: MediaDeviceInfo[], k: "mic" | "spk" | "cam"): Item[] {
  const now = devices()[k], list = all.filter((d) => d.kind === KINDS[k] && d.deviceId && d.deviceId !== "default" && d.deviceId !== "communications"), here = list.some((d) => d.deviceId === now);   // an unplugged one falls back to the system's
  return [{ label: tr("default_dev"), radio: true, checked: !here, run: () => void setDevice(k, "") }, ...list.map((d): Item => ({ label: d.label || tr(k === "mic" ? "microphone" : k === "spk" ? "speaker" : "camera"), radio: true, checked: d.deviceId === now, run: () => void setDevice(k, d.deviceId) }))];
}
const voice = (): Item[] => [{ label: tr("noise"), checked: noiseOn(), run: () => void noise(!noiseOn()) }, { label: tr("talk_title"), sub: [...(["open", "hold", "toggle"] as const).map((k): Item => ({ label: tr(("talk_" + k) as Key), radio: true, checked: talkMode() === k, run: () => setTalk({ mode: k }) })), "-", { label: tr("tab_keys"), run: () => go("/app/settings/keys") }] }];
async function choose(el: HTMLElement, k: "mic" | "spk") { const all = await found(); openMenu(el, [{ head: tr(k === "mic" ? "microphone" : "speaker") }, ...choices(all, k), ...(k === "mic" ? ["-" as const, ...voice()] : [])]); }

async function settings(el: HTMLElement) {
  const all = await found(), s = useCall.getState(), owner = useStore.getState().chats.find((c) => c.room === s.room)?.owner && s.kind === "group";
  openMenu(el, [{ icon: <Mic size={17} />, label: tr("microphone"), sub: choices(all, "mic") }, ...(canSpk ? [{ icon: <Ear size={17} />, label: tr("speaker"), sub: choices(all, "spk") }] : []), { icon: <Camera size={17} />, label: tr("camera"), sub: choices(all, "cam") }, "-", ...voice(),
    ...(owner ? ["-", { icon: <VolumeX size={17} />, label: tr("mute_all"), run: () => mod("mute-all") }, { label: tr("mute_entry"), checked: s.muteOnEntry, run: () => mod(s.muteOnEntry ? "moe-off" : "moe-on") }, { label: tr("lock_call"), checked: s.locked, run: () => mod(s.locked ? "unlock" : "lock") }] as Item[] : [])]);
}
function Vol({ login, name }: { login: string; name: string }) { const t = useT(), [v, set] = useState(() => volumeOf(login)); return <label className="vol"><span>{name}</span><input type="range" min={0} max={1} step={0.05} value={v} aria-label={`${t("volume")}: ${name}`} onChange={(e) => { const n = Number(e.target.value); set(n); setVolume(login, n); }} /><small>{Math.round(v * 100)}%</small></label>; }

function TileView({ x, r, pip, focused, onFocus }: { x: Tile; r: Rect; pip: boolean; focused: boolean; onFocus: () => void }) {
  const t = useT(), me = useStore((s) => s.me!.login), rev = useCall((s) => s.rev), p = useCall((s) => s.peers.find((y) => y.login === x.login)), mic = useCall((s) => s.mic), self = x.login === me, muted = self ? !mic : p?.mic === false;
  const track = x.screen ? screenTrackOf(x.login) : camOf(x.login), show = track && track.readyState === "live" && (self || !track.muted) ? track : null, small = Math.min(r.w, r.h) < 130;
  const menu = (e: React.MouseEvent) => {
    e.preventDefault(); if (self || x.screen) return; const s = useCall.getState(), owner = s.kind !== "dm" && mods(s.room);
    openMenu(e, [{ icon: <MessageSquare size={17} />, label: t("message"), run: () => { useCall.setState((c) => ({ view: c.view === "full" || isPhone() ? "mini" : c.view })); go("/app/dm/" + x.login); } }, ...(owner ? [{ icon: <MicOff size={17} />, label: t("mute_person", { name: x.name }), run: () => mod("mute", x.login) }, ...(s.stage ? [{ icon: <Headphones size={17} />, label: t("stage_to_hears"), run: () => void askStage("audience", x.login) }] : []), { icon: <UserX size={17} />, label: t("kick_call"), danger: true, run: () => mod("kick", x.login) }] as Item[] : [])], <Vol login={x.login} name={x.name} />);
  };
  return (
    <div className="tile" data-login={x.screen ? undefined : x.login} data-rev={rev} data-screen={x.screen || undefined} data-pip={pip || undefined} data-video={!!show || undefined} data-focus={focused || undefined} data-wait={x.wait || undefined} style={{ translate: `${r.x}px ${r.y}px`, width: r.w, height: r.h }} onContextMenu={menu}>
      <button type="button" className="tile-go" aria-label={x.name} aria-pressed={focused} onClick={onFocus} />
      {show ? <Video track={show} mirror={self && !x.screen} /> : <span className="tile-ava"><Avatar login={x.login} name={x.name} size={Math.max(36, Math.min(120, Math.min(r.w, r.h) * 0.42))} /></span>}
      <span className="tile-name">{muted && !x.screen && <MicOff size={13} aria-label={t("mic_off")} />}{!x.screen && !x.wait && !muted && <Wave login={x.login} />}{!small && <span>{x.name}</span>}</span>
      {x.wait && <span className="tile-wait">{t("calling")}</span>}{p && p.conn !== "connected" && <span className="tile-wait">{t(p.conn === "failed" ? "e_network" : "connecting")}</span>}
    </div>
  );
}
function Video({ track, mirror }: { track: MediaStreamTrack; mirror: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => { const v = ref.current!; v.srcObject = new MediaStream([track]); void v.play().catch(() => {}); return () => { v.srcObject = null; }; }, [track]);
  return <video ref={ref} autoPlay playsInline muted data-mirror={mirror || undefined} />;
}
