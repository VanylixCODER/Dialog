// Peer-to-peer calls (mesh). Speaks exactly the classic app's protocol, so people on either client
// can be in the same call: rtc-signal carries {description}, {candidate}, {mic}, {screen}, {screenOff}.
import { api, ApiError } from "../lib/api";
import { emit, fail, on, onReady, socket, toast, useStore } from "../lib/store";
import { t } from "../lib/i18n";
import { findChannel } from "../lib/servers";
import { audioCtx, sfx, startLoop, stopLoop } from "../lib/sound";
import { micError, micName, openMic, picked, wanted, watchMic } from "./mic";
import { bindTo } from "../lib/binds";
import { IDLE, talkMode, useCall, useTalk, type Peer, type Ring, type Stage } from "./state";

const get = useCall.getState, set = useCall.setState;
const me = () => useStore.getState().me!.login;
type P = {
  login: string; name: string; pc: RTCPeerConnection; polite: boolean; making: boolean; ignore: boolean; queue: RTCIceCandidateInit[]; fails: number; restartT: number; stuckT: number; told: boolean;
  tracks: Map<string, { video?: MediaStreamTrack; audio?: MediaStreamTrack }>; screenId: string | null; camTrack: MediaStreamTrack | null; screenSenders: RTCRtpSender[];
  voice: HTMLAudioElement; screenAudio: HTMLAudioElement; chain: Promise<void>;
};
const peers = new Map<string, P>();
let local: MediaStream | null = null, camTrack: MediaStreamTrack | null = null, screen: MediaStream | null = null, joinedAt = 0, ringT = 0;
let ice: RTCIceServer[] | null = null, iceAt = 0, iceWait: Promise<unknown> | null = null;

// ---------- devices ----------
export type Devices = { mic: string; spk: string; cam: string };
export const devices = (): Devices => { try { return { mic: "", spk: "", cam: "", ...JSON.parse(localStorage.getItem("dialog_beta_devices") || "{}") }; } catch { return { mic: "", spk: "", cam: "" }; } };
const remember = (k: keyof Devices, id: string) => localStorage.setItem("dialog_beta_devices", JSON.stringify({ ...devices(), [k]: id }));
export async function setDevice(k: keyof Devices, id: string) {
  remember(k, id); if (k === "mic") await picked(id);
  if (get().phase !== "active") return;
  if (k === "spk") for (const p of peers.values()) { sink(p.voice); sink(p.screenAudio); }
  if (k === "mic") { await newMic(); }
  if (k === "cam" && camTrack) await swapCam(id);
}
const sink = (a: HTMLAudioElement) => { const id = devices().spk; if ("setSinkId" in a) void (a as any).setSinkId(id).catch(() => {}); };
const noMic = (e: unknown) => toast({ kind: "error", title: t(micError(e)), link: "/app/settings/sound" }, 9000);

// The microphone in use: replaced when it is unplugged, when the system's default moves, or when it gives no sound.
let unwatch = () => {}, micGroup: string | undefined, micAsk = 0;
function mind(tr: MediaStreamTrack) {
  unwatch(); micGroup = tr.getSettings().groupId; tr.onended = () => setTimeout(() => void followMic(), 600);
  unwatch = listen(tr, (st) => void swapMic(st));
}
function listen(tr: MediaStreamTrack, use: (st: MediaStream) => void) {
  return watchMic(tr, devices().mic, {
    found(st, _id, other) { if (other) toast({ kind: "info", title: t("mic_switched", { name: micName(st.getAudioTracks()[0]) }), link: "/app/settings/sound" }, 9000); use(st); },
    others: () => [...meters.keys()].some((l) => l !== me() && l !== "~test" && level(l) > 0.06),
    silent() { toast({ kind: "info", title: t("mic_silent", { name: micName(tr) || t("microphone") }), body: t("mic_silent_d"), link: "/app/settings/sound" }, 12000); },
  });
}
async function newMic() {
  const n = ++micAsk; let st: MediaStream; try { st = await openMic(devices().mic); } catch (e) { if (n === micAsk && get().phase === "active") noMic(e); return; }
  if (n !== micAsk || get().phase !== "active" || !local) return st.getTracks().forEach((x) => x.stop());
  await swapMic(st);
}
async function followMic() {
  const tr = local?.getAudioTracks()[0]; if (get().phase !== "active" || !tr) return;
  const d = await wanted(devices().mic); if (tr.readyState === "ended" || (d?.groupId && micGroup && d.groupId !== micGroup)) await newMic();
}
let devT = 0; navigator.mediaDevices?.addEventListener?.("devicechange", () => { clearTimeout(devT); devT = window.setTimeout(() => void followMic(), 900); });

// ---------- levels: who's talking ----------
// Read by the avatars on animation frames; never goes through React.
const meters = new Map<string, { an: AnalyserNode; src: MediaStreamAudioSourceNode; buf: Uint8Array<ArrayBuffer> }>();
function meter(login: string, track: MediaStreamTrack | null) {
  const old = meters.get(login); if (old) { old.src.disconnect(); meters.delete(login); }
  const c = track && audioCtx(); if (!c || !track) return;
  const src = c.createMediaStreamSource(new MediaStream([track])), an = c.createAnalyser(); an.fftSize = 256; an.smoothingTimeConstant = 0.6; src.connect(an);
  meters.set(login, { an, src, buf: new Uint8Array(new ArrayBuffer(an.frequencyBinCount)) });
}
export function level(login: string) {
  const m = meters.get(login); if (!m) return 0;
  m.an.getByteFrequencyData(m.buf); let s = 0; for (let i = 2; i < 40; i++) s += m.buf[i];
  return Math.min(1, s / 38 / 130);
}

// Settings, test the microphone: you hear yourself, straight from the microphone to the headphones, the way the others would
// (with the noise filter if it is on). In a call nobody hears the test, and you don't hear them. Echo cancelling is off: it would
// cancel your own voice. The level shows under the name "~test".
export type Test = { stop: () => void; delay: () => number };
let testing = false;
export async function testMic(on: { moved: () => void; loud: () => void }): Promise<Test | null> {
  const s = get(), was = s.phase === "active" ? { mic: s.mic, deaf: s.deaf } : null;
  let c: AudioContext | null = null, st: MediaStream | null = null, src: MediaStreamAudioSourceNode | null = null, rn: any = null, off = () => {}, over = false, watch = 0;
  const { spk } = devices(); testing = true;
  if (was) { clearTimeout(letGo); for (const p of peers.values()) p.voice.muted = p.screenAudio.muted = true; if (was.mic) setMic(false, true); set({ deaf: true }); }
  const stop = () => {
    if (over) return; over = true; testing = false; clearInterval(watch); off(); meter("~test", null); st?.getTracks().forEach((x) => x.stop()); rn?.destroy?.(); void c?.close().catch(() => {});
    if (was && get().phase === "active") { for (const p of peers.values()) p.voice.muted = p.screenAudio.muted = was.deaf; set({ deaf: was.deaf }); if (was.mic && !was.deaf) setMic(true, true); }
  };
  try {
    try { c = new AudioContext({ latencyHint: 0, ...(spk && { sinkId: spk }) } as AudioContextOptions); } catch { c = new AudioContext({ latencyHint: 0 }); }
    const out = c.createGain(); out.connect(c.destination); if (c.state === "suspended") void c.resume();
    if (noiseOn()) try { rn = await rnnoise(c); rn.connect(out); } catch { rn = null; }
    const use = (x: MediaStream) => { src?.disconnect(); if (st !== x) st?.getTracks().forEach((y) => y.stop()); st = x; src = c!.createMediaStreamSource(x); src.connect(rn || out); meter("~test", x.getAudioTracks()[0]); };
    use(await openMic(devices().mic, { echoCancellation: false, latency: 0 } as MediaTrackConstraints)); if (over) { st!.getTracks().forEach((x) => x.stop()); return null; }
    off = listen(st!.getAudioTracks()[0], (x) => { if (over) return x.getTracks().forEach((y) => y.stop()); use(x); on.moved(); });
    // Loudspeakers beside the microphone start to howl: loud without a pause, which no voice is.
    const an = c.createAnalyser(), buf = new Float32Array(4096); an.fftSize = 4096; out.connect(an); let hot = 0;
    watch = window.setInterval(() => { an.getFloatTimeDomainData(buf); let p = 0; for (const v of buf) p = Math.max(p, Math.abs(v)); hot = p > 0.85 ? hot + 1 : 0; if (hot === 15) { out.gain.value = 0; on.loud(); } }, 100);
    return { stop, delay: () => Math.round(((c!.baseLatency || 0) + (c!.outputLatency || 0) + (st!.getAudioTracks()[0].getSettings() as { latency?: number }).latency! || 0) * 1000) };
  } catch (e) { stop(); noMic(e); return null; }
}

// ---------- volume per person (shared with the classic app on this device) ----------
export function volumeOf(login: string): number { try { const v = JSON.parse(localStorage.getItem("dialog_call_vol") || "{}")[login]; return v ? (v.muted ? 0 : Math.min(1, v.vol ?? 1)) : 1; } catch { return 1; } }
export function setVolume(login: string, vol: number) {
  let all: any = {}; try { all = JSON.parse(localStorage.getItem("dialog_call_vol") || "{}"); } catch { /* fresh */ }
  all[login] = { vol, muted: vol === 0 }; localStorage.setItem("dialog_call_vol", JSON.stringify(all));
  const p = peers.get(login); if (p) p.voice.volume = vol;
}

// ---------- state for the screen ----------
const showPeers = () => set((s) => ({ rev: s.rev + 1, peers: [...peers.values()].map((p): Peer => ({ login: p.login, name: p.name, mic: s.peers.find((x) => x.login === p.login)?.mic ?? true, conn: p.told ? "failed" : p.pc.connectionState === "connected" ? "connected" : "connecting", cam: !!p.camTrack && !p.camTrack.muted && p.camTrack.readyState === "live", screen: !!screenOf(p) })) }));
const screenOf = (p: P) => (p.screenId ? p.tracks.get(p.screenId)?.video || null : null);
export const camOf = (login: string): MediaStreamTrack | null => (login === me() ? camTrack : peers.get(login)?.camTrack || null);
export const screenTrackOf = (login: string): MediaStreamTrack | null => (login === me() ? screen?.getVideoTracks()[0] || null : peers.has(login) ? screenOf(peers.get(login)!) : null);

// ---------- one connection per person ----------
async function getIce(fresh = false) {
  if (!fresh && ice && Date.now() - iceAt < 600e3) return ice;
  try { const r = await api<{ iceServers: RTCIceServer[] }>("/api/ice"); if (r.iceServers?.length) { ice = r.iceServers; iceAt = Date.now(); } } catch { /* keep what we have */ }
  return ice || [{ urls: "stun:stun.l.google.com:19302" }];
}
const cfg = (s: RTCIceServer[]): RTCConfiguration => ({ iceServers: s, iceCandidatePoolSize: 4, bundlePolicy: "max-bundle", rtcpMuxPolicy: "require" });
const signal = (to: string, data: unknown) => emit("rtc-signal", { to, data });
const tellAll = (data: unknown) => { for (const l of peers.keys()) signal(l, data); };
const el = () => { const a = document.createElement("audio"); a.autoplay = true; a.hidden = true; document.body.appendChild(a); return a; };

function ensure(login: string, name?: string): P | null {
  if (get().phase !== "active" || login === me()) return null;
  const had = peers.get(login); if (had) { if (name) had.name = name; return had; }
  const pc = new RTCPeerConnection(cfg(ice || [{ urls: "stun:stun.l.google.com:19302" }]));
  const p: P = { login, name: name || login, pc, polite: me() > login, making: false, ignore: false, queue: [], fails: 0, restartT: 0, stuckT: 0, told: false, tracks: new Map(), screenId: null, camTrack: null, screenSenders: [], voice: el(), screenAudio: el(), chain: Promise.resolve() };
  peers.set(login, p);
  p.screenAudio.dataset.screen = "1"; p.voice.volume = volumeOf(login); p.voice.muted = p.screenAudio.muted = get().deaf; sink(p.voice); sink(p.screenAudio);
  clearTimeout(ringT); stopLoop("ringback"); if (!get().answeredAt) set({ answeredAt: Date.now(), declinedBy: "" });
  if (Date.now() - joinedAt > 1500 && (!get().stage || speaks(login))) sfx.join();
  for (const tr of local?.getTracks() || []) pc.addTrack(tr.kind === "audio" ? outMic() || tr : tr, local!);
  if (screen) { attachScreen(p); signal(login, { screen: screen.id }); }
  if (!get().mic) signal(login, { mic: false });
  pc.onicecandidate = ({ candidate }) => { if (candidate) signal(login, { candidate }); };
  pc.onnegotiationneeded = async () => { try { p.making = true; await pc.setLocalDescription(); signal(login, { description: pc.localDescription }); } catch { /* closed meanwhile */ } finally { p.making = false; } };
  const watch = () => {
    const s = pc.iceConnectionState, c = pc.connectionState;
    if (s === "failed" || c === "failed") { p.fails++; void restart(p); if (p.fails >= 3) giveUp(p); }
    else if (s === "disconnected" && !p.restartT) p.restartT = window.setTimeout(() => { p.restartT = 0; void restart(p); }, 3000);
    else if (c === "connected") { clearTimeout(p.restartT); clearTimeout(p.stuckT); p.restartT = 0; p.fails = 0; p.told = false; }
    showPeers();
  };
  pc.oniceconnectionstatechange = watch; pc.onconnectionstatechange = watch;
  pc.ontrack = (e) => gotTrack(p, e);
  p.stuckT = window.setTimeout(() => { if (pc.connectionState !== "connected" && pc.connectionState !== "closed") giveUp(p); }, 25000);
  showPeers(); return p;
}
function giveUp(p: P) { if (p.told || !peers.has(p.login)) return; p.told = true; toast({ kind: "error", title: t("call_unreachable", { name: p.name }) }); showPeers(); }
async function restart(p: P) {
  clearTimeout(p.restartT); p.restartT = 0; const s = p.pc.iceConnectionState;
  if (get().phase !== "active" || s === "connected" || s === "completed" || s === "closed") return;
  const servers = await getIce(true);
  try { p.pc.setConfiguration(cfg(servers)); p.pc.restartIce(); } catch { /* closed */ }
}
function gotTrack(p: P, e: RTCTrackEvent) {
  const st = e.streams[0]; if (!st) return;
  const x = p.tracks.get(st.id) || {}; p.tracks.set(st.id, x);
  x[e.track.kind as "video" | "audio"] = e.track;
  e.track.onended = e.track.onmute = e.track.onunmute = showPeers;
  st.onremovetrack = (ev) => { if (x.video === ev.track) { delete x.video; if (p.camTrack === ev.track) p.camTrack = null; } showPeers(); };
  sort(p);
}
// Which stream is a screen is told by a separate signal that can land before or after the track.
function sort(p: P) {
  p.camTrack = null; const out0 = !!get().stage && !speaks(p.login);   // from somebody who only listens nothing is played, whatever their app sends
  if (out0) { p.voice.srcObject = p.screenAudio.srcObject = null; meter(p.login, null); }
  else for (const [id, x] of p.tracks) {
    const scr = id === p.screenId, out = scr ? p.screenAudio : p.voice;
    if (x.video && !scr && x.video.readyState === "live") p.camTrack = x.video;
    if (x.audio) { const cur = (out.srcObject as MediaStream | null)?.getAudioTracks()[0]; if (cur !== x.audio) { out.srcObject = new MediaStream([x.audio]); void out.play().catch(() => {}); if (!scr) meter(p.login, x.audio); } }
  }
  if (!p.screenId) p.screenAudio.srcObject = null;
  showPeers();
}
const print = (sdp: string) => /a=fingerprint:(\S+ \S+)/.exec(sdp)?.[1];
async function onSignal({ from, fromName, data }: any) {
  if (get().phase !== "active" || !from || !data) return;
  if (iceWait) await iceWait;                                  // first connections are built with the relay available
  // They reconnected and built a new connection: its DTLS fingerprint differs, ours can't be reused.
  const had = peers.get(from);
  if (had && data.description?.type === "offer" && had.pc.remoteDescription && print(data.description.sdp) !== print(had.pc.remoteDescription.sdp)) drop(from, true);
  if (get().stage && !speaks(from) && !speaks(me())) return;   // late words from before one of us stopped speaking
  const p = ensure(from, fromName); if (!p) return;
  if (data.mic !== undefined) return set((s) => ({ peers: s.peers.map((x) => (x.login === from ? { ...x, mic: !!data.mic } : x)) }));
  if (data.screen) { p.screenId = String(data.screen); return sort(p); }
  if (data.screenOff) { if (p.screenId) p.tracks.delete(p.screenId); p.screenId = null; return sort(p); }
  p.chain = p.chain.then(() => negotiate(p, data)).catch(() => {});   // one at a time, in the order they came
}
async function negotiate(p: P, data: any) {
  const pc = p.pc;
  if (data.description) {
    const clash = data.description.type === "offer" && (p.making || pc.signalingState !== "stable");
    p.ignore = !p.polite && clash; if (p.ignore) return;
    await pc.setRemoteDescription(data.description);
    for (const c of p.queue.splice(0)) await pc.addIceCandidate(c).catch(() => {});
    if (data.description.type === "offer") { await pc.setLocalDescription(); signal(p.login, { description: pc.localDescription }); }
  } else if (data.candidate) {
    if (!pc.remoteDescription) p.queue.push(data.candidate); else await pc.addIceCandidate(data.candidate).catch(() => {});
  }
}
function drop(login: string, quiet = false) {
  const p = peers.get(login); if (!p) return;
  clearTimeout(p.stuckT); clearTimeout(p.restartT); peers.delete(login); p.pc.close(); p.voice.remove(); p.screenAudio.remove(); meter(login, null);
  if (!quiet) { if (!get().stage || speaks(login)) sfx.leave(); showPeers(); }
}
// The server says who is in the call; connections follow that list.
async function reconcile(logins: string[], people?: { login: string; name: string }[]) {
  if (iceWait) await iceWait;
  if (get().phase !== "active") return;
  const all = !get().stage || speaks(me()), want = new Set(logins.filter((l) => l !== me() && (all || speaks(l)))),   // in an auditorium two listeners have nothing to send each other
    r = useStore.getState().rooms[get().room];
  for (const l of want) ensure(l, people?.find((m) => m.login === l)?.name || r?.members?.find((m) => m.login === l)?.name || (r?.login === l ? r.name : undefined) || useStore.getState().chats.find((c) => c.login === l)?.name);
  for (const l of [...peers.keys()]) if (!want.has(l)) drop(l);
}

// ---------- join / leave ----------
export async function joinCall(room: string, title: string, kind: "dm" | "group" | "voice") {
  const s = get(); if (s.phase === "joining" || (s.phase === "active" && s.room === room)) return set({ view: "dock" });
  if (s.phase === "active") endCall();
  stopLoop("ringtone"); audioCtx();
  const ch = findChannel(useStore.getState().servers, room)?.c, stage = !!ch?.stage;
  set({ ...IDLE, phase: "joining", room, title, kind, ring: null, ...(kind === "voice" && !stage && { view: "mini" as const }) });
  iceWait = getIce().finally(() => { iceWait = null; });
  // An auditorium is entered without a microphone, except by those who may speak there; they come in muted, or only listen if there is none.
  let st: MediaStream | null = null;
  if (!stage || ch?.speaks) try { st = await openMic(devices().mic); } catch (e) { noMic(e); if (!stage) return set({ ...IDLE }); }
  if (get().phase !== "joining") { st?.getTracks().forEach((x) => x.stop()); return; }
  local = st; joinedAt = Date.now(); if (st) meter(me(), st.getAudioTracks()[0]);
  set({ phase: "active", since: joinedAt, mic: !stage, ...(stage && { stage: { speakers: [], hands: [], max: ch?.seats || 0 }, answeredAt: joinedAt }) }); if (stage) st?.getAudioTracks().forEach((x) => { x.enabled = false; });
  emit("call-join", { room, title }); (kind === "voice" ? sfx.join : sfx.start)();
  if (!st) return void keepAwake();
  if (talkMode() !== "open") setMic(false, true);
  mind(st.getAudioTracks()[0]);
  if (noiseOn()) void noise(true);
  if (kind === "dm") ringT = window.setTimeout(() => { if (get().phase === "active" && !peers.size) startLoop("ringback", devices().spk); }, 600);
  void keepAwake();
}
export function endCall(note?: string) {
  const was = get().phase; stopLoop("ringback"); clearTimeout(ringT);
  if (was === "idle") return;
  if (was === "active") emit("call-leave");
  for (const l of [...peers.keys()]) drop(l, true);
  for (const s of [local, screen]) s?.getTracks().forEach((x) => { x.onended = null; x.stop(); });
  unwatch(); micAsk++; stopNoise(); meter(me(), null); local = screen = null; camTrack = null; lock?.release().catch(() => {}); lock = null;
  set({ ...IDLE }); if (was === "active") sfx.end();
  if (note) toast({ kind: "info", title: note });
}

// ---------- an auditorium: a few speak, everybody else listens ----------
const speaks = (login: string) => !!get().stage?.speakers.includes(login);
export const amUp = () => speaks(me());
export const askStage = (action: string, target?: string, on?: boolean): Promise<boolean> => new Promise((ok) => { const s = socket(); if (!s?.connected) return ok(false); s.timeout(8000).emit("stage", { action, target, on }, (e: unknown, r: { error?: string }) => { if (e || r?.error) fail(new ApiError(r?.error || "network", 0, null)); ok(!e && !r?.error); }); });
let rising = false;
// The microphone first: whoever has none keeps listening instead of standing there silent.
export async function speak() {
  const room = get().room; if (rising || !get().stage || speaks(me())) return; rising = true; set({ asked: "" });
  try {
    let st: MediaStream; try { st = await openMic(devices().mic); } catch (e) { noMic(e); return void askStage("decline"); }
    if (get().room !== room || !(await askStage("speak")) || get().room !== room || local) return st.getTracks().forEach((x) => x.stop());
    const tr = st.getAudioTracks()[0]; tr.enabled = false; local = st; meter(me(), tr); set({ mic: false }); for (const p of peers.values()) p.pc.addTrack(tr, st); tellAll({ mic: false }); mind(tr); if (noiseOn()) void noise(true);
    showPeers(); toast({ kind: "ok", title: t("stage_up"), body: t("stage_up_d") }, 7000);
  } finally { rising = false; }
}
export const stepDown = () => void askStage("audience");
// Back among the listeners: nothing of mine is sent any more.
function hush() {
  if (screen) void toggleScreen(); if (camTrack) void toggleCam(); micAsk++; unwatch(); const tr = local?.getAudioTracks()[0]; if (tr) tr.onended = null;
  for (const p of peers.values()) for (const s of p.pc.getSenders()) if (s.track) { try { p.pc.removeTrack(s); } catch { /* closed */ } }
  stopNoise(); local?.getTracks().forEach((x) => x.stop()); local = null; meter(me(), null); set((s) => ({ mic: false, cam: false, rev: s.rev + 1 }));
}
function stageNews(s: { logins: string[]; people?: { login: string; name: string }[]; stage?: Stage }) {
  const was = get().stage, wasUp = speaks(me()), before = local; set({ stage: s.stage!, people: s.people || [] }); if (!s.logins.includes(me())) return;
  const up = speaks(me());
  if (!up && before && !rising) { hush(); toast({ kind: "info", title: t(wasUp ? "stage_down" : "stage_full_d") }); }
  else if (up && !local && !rising) void askStage("audience");   // the server lets me speak, but there is no microphone
  if (was) for (const p of peers.values()) if (was.speakers.includes(p.login) !== speaks(p.login)) sort(p);
}
on("stage-invite", ({ room, asked, name }) => {
  if (get().room !== room || !get().stage) return; if (asked) return void speak();   // my hand was up: that was the yes
  set({ asked: name }); toast({ kind: "info", title: t("stage_ask", { name }), action: { label: t("stage_speak"), run: () => void speak() } }, 20000);
});
export const refuseStage = () => { set({ asked: "" }); void askStage("decline"); };

let lock: WakeLockSentinel | null = null;
async function keepAwake() { try { lock = await navigator.wakeLock?.request("screen"); } catch { /* not allowed */ } }
document.addEventListener("visibilitychange", () => { if (!document.hidden && get().phase === "active") void keepAwake(); });

// ---------- controls ----------
const outMic = () => nz?.out || local?.getAudioTracks()[0] || null;
export function setMic(onn: boolean, quiet = false) {
  if (get().phase !== "active" || !local) return;
  local.getAudioTracks().forEach((x) => { x.enabled = onn; }); if (nz) nz.out.enabled = onn;
  set({ mic: onn }); tellAll({ mic: onn }); if (!quiet) (onn ? sfx.micOn : sfx.micOff)();
}
export function setDeaf(d: boolean) {
  for (const p of peers.values()) p.voice.muted = p.screenAudio.muted = d;
  set({ deaf: d }); (d ? sfx.deafen : sfx.undeafen)();
  if (d && get().mic) { micBefore = true; setMic(false, true); } else if (!d && micBefore) { micBefore = false; setMic(true, true); }
}
let micBefore = false;
const audioSenders = () => [...peers.values()].map((p) => p.pc.getSenders().find((s) => s.track?.kind === "audio" && !p.screenSenders.includes(s))).filter((s): s is RTCRtpSender => !!s);
async function swapMic(st: MediaStream) {
  const tr = st.getAudioTracks()[0], old = local!.getAudioTracks()[0]; tr.enabled = get().mic;
  old.onended = null; stopNoise(); local!.removeTrack(old); old.stop(); local!.addTrack(tr); meter(me(), tr); mind(tr);
  await Promise.all(audioSenders().map((s) => s.replaceTrack(tr))); if (noiseOn()) await noise(true);
}
const camAsk = (id: string, exact = false) => navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, ...(id ? { deviceId: exact ? { exact: id } : { ideal: id } } : {}) } });
export async function toggleCam() {
  if (get().phase !== "active" || !local) return;
  if (camTrack) {
    const tr = camTrack; camTrack = null; tr.onended = null;
    for (const p of peers.values()) { const s = p.pc.getSenders().find((x) => x.track === tr); if (s) p.pc.removeTrack(s); }
    local.removeTrack(tr); tr.stop(); sfx.camOff(); return set((s) => ({ cam: false, rev: s.rev + 1 }));
  }
  let st: MediaStream; try { st = await camAsk(devices().cam); } catch { return toast({ kind: "error", title: t("cam_denied") }); }
  if (get().phase !== "active" || !local) return st.getTracks().forEach((x) => x.stop());
  camTrack = st.getVideoTracks()[0]; camTrack.onended = () => { if (camTrack) void toggleCam(); };
  local.addTrack(camTrack); for (const p of peers.values()) p.pc.addTrack(camTrack, local);
  sfx.camOn(); set((s) => ({ cam: true, rev: s.rev + 1 }));
}
async function swapCam(id: string) {
  let st: MediaStream; try { st = await camAsk(id, true); } catch { return; }
  const old = camTrack!, tr = st.getVideoTracks()[0]; camTrack = tr;
  for (const p of peers.values()) await p.pc.getSenders().find((x) => x.track === old)?.replaceTrack(tr);
  old.onended = null; local!.removeTrack(old); old.stop(); local!.addTrack(tr); tr.onended = () => { if (camTrack) void toggleCam(); };
  set((s) => ({ rev: s.rev + 1 }));
}
export async function flipCam() {
  const cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput"); if (cams.length < 2 || !camTrack) return;
  const cur = camTrack.getSettings().deviceId, next = cams[(cams.findIndex((c) => c.deviceId === cur) + 1) % cams.length];
  localStorage.setItem("dialog_beta_devices", JSON.stringify({ ...devices(), cam: next.deviceId })); await swapCam(next.deviceId);
}
function attachScreen(p: P) { for (const tr of screen!.getTracks()) p.screenSenders.push(p.pc.addTrack(tr, screen!)); }
let screenFrom: Window | null = null;
// A blank window's capture dies with it, so say so to the others instead of freezing.
export const myScreenSound = () => (screen?.getAudioTracks().some((x) => x.readyState === "live") ? screen : null);
export function stopScreenOf(w: Window) { if (screen && screenFrom === w) void toggleScreen(); }
export async function toggleScreen(sound = false, from: Window = window) {
  if (screen) {
    const s = screen; screen = null;
    for (const p of peers.values()) { for (const x of p.screenSenders) { try { p.pc.removeTrack(x); } catch { /* closed */ } } p.screenSenders = []; }
    s.getTracks().forEach((x) => { x.onended = null; x.stop(); }); tellAll({ screenOff: true }); sfx.screenOff(); return set((x) => ({ sharing: false, rev: x.rev + 1 }));
  }
  if (!local) return; let st: MediaStream;
  // Browsers only open the picker for the window that was clicked. The desktop app passes the click on.
  if (from !== window && (await window.dialogDesktop?.callWin?.("touch"))) from = window;
  try {
    st = await from.navigator.mediaDevices.getDisplayMedia({
      video: { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } },
      audio: sound ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false, restrictOwnAudio: true } as MediaTrackConstraints : false,
      selfBrowserSurface: "exclude", systemAudio: sound ? "include" : "exclude",   // never this tab, and never our own sound: the others would hear themselves
    } as DisplayMediaStreamOptions);
  } catch { return; }                                          // picker closed
  if (get().phase !== "active") return st.getTracks().forEach((x) => x.stop());
  if (sound && !st.getAudioTracks().length) toast({ kind: "info", title: t("share_no_sound") });
  screenFrom = from; screen = st; st.getVideoTracks()[0].onended = () => { if (screen) void toggleScreen(); };
  for (const p of peers.values()) attachScreen(p);
  tellAll({ screen: st.id }); sfx.screenOn(); set((s) => ({ sharing: true, rev: s.rev + 1 }));
}
export const canShare = !!navigator.mediaDevices && "getDisplayMedia" in navigator.mediaDevices;

// Noise suppression (RNNoise, self-hosted wasm). If it can't start, the plain microphone stays.
let nz: { node: AudioNode & { destroy?: () => void }; src: AudioNode; out: MediaStreamTrack } | null = null, wasm: ArrayBuffer | null = null; const worklets = new WeakSet<AudioContext>();
async function rnnoise(c: AudioContext) {
  const m = await import("@sapphi-red/web-noise-suppressor"); wasm ||= await m.loadRnnoise({ url: "/vendor/rnnoise/rnnoise.wasm", simdUrl: "/vendor/rnnoise/rnnoise_simd.wasm" });
  if (!worklets.has(c)) { await c.audioWorklet.addModule("/vendor/rnnoise/workletProcessor.js"); worklets.add(c); }
  return new m.RnnoiseWorkletNode(c, { wasmBinary: wasm, maxChannels: 1 });
}
export const noiseOn = () => localStorage.getItem("dialog_rnn") === "1";
export async function noise(onn: boolean) {
  localStorage.setItem("dialog_rnn", onn ? "1" : "0"); if (get().phase !== "active" || !local) return;
  const raw = local.getAudioTracks()[0];
  if (!onn) { stopNoise(); await Promise.all(audioSenders().map((s) => s.replaceTrack(raw))); return; }
  try {
    const c = audioCtx()!, node = await rnnoise(c), src = c.createMediaStreamSource(new MediaStream([raw])), dest = c.createMediaStreamDestination();
    src.connect(node).connect(dest); const out = dest.stream.getAudioTracks()[0]; out.enabled = get().mic;
    stopNoise(); nz = { node, src, out }; await Promise.all(audioSenders().map((s) => s.replaceTrack(out)));
  } catch { localStorage.setItem("dialog_rnn", "0"); stopNoise(); await Promise.all(audioSenders().map((s) => s.replaceTrack(raw))); toast({ kind: "error", title: t("noise_fail") }); }
}
function stopNoise() { if (!nz) return; nz.src.disconnect(); nz.node.disconnect(); nz.node.destroy?.(); nz = null; }

// Push to talk. Which key it is: lib/binds.ts; how it works: useTalk in state.ts.
let letGo = 0;
useTalk.subscribe((n, o) => { if (n.mode !== o.mode && get().phase === "active") { clearTimeout(letGo); setMic(n.mode === "open", true); } });
const inCall = () => get().phase === "active" && !testing;
bindTo("talk", () => { clearTimeout(letGo); if (get().deaf) return; if (talkMode() === "toggle") setMic(!get().mic); else if (!get().mic) setMic(true); }, {
  up: () => { if (talkMode() !== "hold") return; clearTimeout(letGo); letGo = window.setTimeout(() => { if (get().phase === "active" && talkMode() === "hold" && get().mic) setMic(false); }, useTalk.getState().wait); },
  when: () => inCall() && talkMode() !== "open" && !!local });
bindTo("mic", () => { if (get().deaf) return setDeaf(false); setMic(!get().mic); }, { when: () => inCall() && !!local });
bindTo("deaf", () => setDeaf(!get().deaf), { when: inCall }); bindTo("cam", () => void toggleCam(), { when: () => inCall() && !!local }); bindTo("share", () => void toggleScreen(), { when: () => inCall() && !!local && canShare });
bindTo("leave", () => endCall(), { when: () => get().phase === "active" }); bindTo("answer", () => answer(get().ring!), { when: () => !!get().ring }); bindTo("decline", () => decline(get().ring!), { when: () => !!get().ring });

export const mod = (action: string, target?: string) => emit("call-mod", { action, target });

// ---------- ringing ----------
export function answer(r: Ring) { set({ ring: null }); void joinCall(r.room, r.title, r.group ? "group" : "dm"); }
export function decline(r: { room: string }) { set({ ring: null }); stopLoop("ringtone"); emit("call-decline", { room: r.room }); }
const quietNow = () => useStore.getState().me?.status === "dnd";
on("call-ring", (p) => {
  const s = get(); if (s.phase === "active" && s.room === p.room) return;
  if (useStore.getState().push.call === false || quietNow()) return;
  const group = p.room.startsWith("@grp:"), c = useStore.getState().chats.find((x) => x.room === p.room);
  set({ ring: { room: p.room, name: p.name, login: p.fromLogin, title: group ? c?.name || p.title : p.name, group, link: p.link } });
  if (s.phase === "idle") startLoop("ringtone", devices().spk);
});
on("call-cancelled", ({ room }) => { if (get().ring?.room === room) { set({ ring: null }); stopLoop("ringtone"); } });
useCall.subscribe((s, o) => { if (o.ring && !s.ring) stopLoop("ringtone"); });
on("call-state", (s) => {
  useStore.setState((x) => ({ chats: x.chats.map((c) => (c.room === s.room ? { ...c, call: s.count } : c)) }));
  if (get().phase === "active" && get().room === s.room) { set({ locked: s.locked, muteOnEntry: s.muteOnEntry }); if (s.stage) stageNews(s); void reconcile(s.logins, s.people); }
});
on("rtc-signal", (x) => void onSignal(x));
const mineEnds = (f: (d: any) => string | undefined) => (d: any) => { if (get().phase !== "idle" && (!d?.room || d.room === get().room)) endCall(f(d)); };
on("call-auto-end", mineEnds((d) => t(d?.reason === "no_answer" ? "call_no_answer" : d?.reason === "alone" ? "call_alone_end" : "call_over")));
on("call-replaced", mineEnds(() => t("call_replaced"))); on("call-kicked", mineEnds(() => t("call_kicked"))); on("call-locked", mineEnds(() => t("call_locked"))); on("call-refused", mineEnds((d) => (d?.reason === "full" ? t("sv_full", { n: findChannel(useStore.getState().servers, get().room)?.c.seats || "" }) : t("call_refused"))));
on("call-declined", ({ room, name }) => { if (get().phase === "active" && get().room === room) { stopLoop("ringback"); clearTimeout(ringT); set({ declinedBy: name }); toast({ kind: "info", title: t("call_declined", { name }) }); } });
on("call-forced", ({ action, by }) => { if (action === "mute" && get().mic) { setMic(false); if (by !== "host") toast({ kind: "info", title: t("muted_by", { name: by }) }); } });
// The socket dropped mid-call: media keeps flowing peer to peer; tell the server we're still in.
onReady(() => { const s = get(); if (s.phase === "active") emit("call-join", { room: s.room, title: s.title, rejoin: true }); });
addEventListener("dialog-signed-out", () => { set({ ring: null }); endCall(); });
addEventListener("pagehide", () => { if (get().phase === "active") socket()?.emit("call-leave"); });
