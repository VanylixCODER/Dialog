// Same sounds, same slots, same volumes as the classic app: files in /src/sounds named after the
// slot, with built-in tones for slots that have none. A sound of your own (clips.ts) takes the slot's place.
import { currentCallActive } from "../call/state";
import { plush, type Plush } from "../../../public/js/buddy.js";
import { clip, SLOTS, useClips, type Slot } from "./clips";
import { schedule, SOUNDS, type SoundName } from "../bencho/sounds";

const DIR = "/src/sounds/";
const DEF = { sound: true, volMsg: 0.25, volMention: 0.35, volRing: 0.5, volRingback: 0.25, volCall: 0.4, sndOpenChat: true, sndQuietInCall: false, sndUi: true };
export type SoundPrefs = typeof DEF;
export type VolKey = "volMsg" | "volMention" | "volRing" | "volRingback" | "volCall";
export function soundPrefs(): SoundPrefs { try { return { ...DEF, ...JSON.parse(localStorage.getItem("dialog_notif") || "{}") }; } catch { return { ...DEF }; } }
export function setSoundPrefs(p: Partial<SoundPrefs>) { let all = {}; try { all = JSON.parse(localStorage.getItem("dialog_notif") || "{}"); } catch { /* fresh */ } localStorage.setItem("dialog_notif", JSON.stringify({ ...all, ...p })); }

let ctx: AudioContext | null = null;
export function audioCtx() {
  if (!ctx) { try { ctx = new AudioContext(); } catch { return null; } }
  if (ctx.state === "suspended") void ctx.resume();
  return ctx;
}
const urls = new Map<string, string>(), bufs = new Map<string, AudioBuffer>();
const LOOPED = new Set(["ringtone", "ringback"]);
const manifest = fetch(DIR + "manifest.json").then((r) => r.json()).then(({ files }) => { for (const f of files || []) { const s = f.replace(/\.[^.]+$/, "").toLowerCase(); if (!urls.has(s)) urls.set(s, DIR + f); } }).catch(() => {});
let loading: Promise<unknown> | null = null;
export function preload() {
  return (loading ||= manifest.then(() => { const c = audioCtx(); if (!c) return; return Promise.all([...urls].filter(([s]) => !LOOPED.has(s)).map(async ([s, u]) => { try { bufs.set(s, await c.decodeAudioData(await (await fetch(u)).arrayBuffer())); } catch { /* keep the tone */ } })); }));
}
// Your own ones: an address for each, and the short ones decoded so they play at once.
const own = new Map<Slot, { at: number; url: string; buf?: AudioBuffer }>();
let awake = false;
async function takeOwn() {
  const list = useClips.getState().list;
  for (const s of SLOTS) {
    const want = list[s], has = own.get(s);
    if (has && has.at !== want?.at) { own.delete(s); setTimeout(() => URL.revokeObjectURL(has.url), 60e3); }   // it may be playing
    if (want && has?.at !== want.at) { const b = await clip(s); if (b && useClips.getState().list[s]?.at === want.at) own.set(s, { at: want.at, url: URL.createObjectURL(b) }); }
    const o = own.get(s), c = awake && o && !o.buf && !LOOPED.has(s) ? audioCtx() : null;
    if (o && c) try { o.buf = await c.decodeAudioData(await (await fetch(o.url)).arrayBuffer()); } catch { /* the usual sound then */ }
  }
}
let ready = takeOwn(); const again = () => (ready = ready.then(takeOwn, takeOwn)); useClips.subscribe(() => void again());
const wake = () => { audioCtx(); void preload(); if (!awake) { awake = true; void again(); } };
addEventListener("pointerdown", wake, { once: true });
addEventListener("keydown", wake, { once: true });

function beep(freq: number, dur: number, vol = 0.05) {
  const c = audioCtx(); if (!c) return;
  const o = c.createOscillator(), g = c.createGain();
  o.frequency.value = freq; g.gain.value = vol; o.connect(g).connect(c.destination); o.start();
  g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + dur); o.stop(c.currentTime + dur);
}
const seq = (...n: [number, number][]) => { let at = 0; for (const [f, d] of n) { setTimeout(() => beep(f, d), at); at += d * 900; } };
const last = new Map<string, number>();
function play(slot: string, tone: (() => void) | null, vol: number) {
  const now = performance.now(); if (now - (last.get(slot) || -1e9) < 120) return; last.set(slot, now);
  const b = own.get(slot as Slot)?.buf || bufs.get(slot), c = b && audioCtx();
  if (!b || !c) return tone?.();
  const s = c.createBufferSource(), g = c.createGain(); s.buffer = b; g.gain.value = vol; s.connect(g).connect(c.destination); s.start();
}
const call = (slot: string, tone: (() => void) | null) => () => { const p = soundPrefs(); if (p.sound) play(slot, tone, p.volCall); };
const one = (slot: string, k: VolKey, tone: () => void) => () => { const p = soundPrefs(); if (p.sound) play(slot, tone, p[k]); };
export const sfx = {
  msg: one("message", "volMsg", () => beep(660, 0.12)), mention: one("mention", "volMention", () => beep(880, 0.18)),
  start: call("call_start", () => seq([440, 0.1], [660, 0.1], [880, 0.13])), end: call("call_end", () => seq([523, 0.12], [330, 0.18])),
  join: call("user_join", () => seq([523, 0.09], [784, 0.12])), leave: call("user_leave", () => seq([784, 0.09], [415, 0.13])),
  micOff: call("mic_off", () => beep(300, 0.07)), micOn: call("mic_on", () => beep(560, 0.07)),
  deafen: call("deafen_on", () => seq([440, 0.07], [262, 0.1])), undeafen: call("deafen_off", () => seq([262, 0.07], [440, 0.1])),
  camOn: call("camera_on", null), camOff: call("camera_off", null),
  screenOn: call("screen_start", () => seq([587, 0.07], [880, 0.1])), screenOff: call("screen_stop", () => seq([880, 0.07], [587, 0.1])),
};
// Small sounds under your own fingers. Quieter than anything that wants attention, silent in a call.
const UI = { on: ["glint", 1], off: ["glint", 0.72], send: ["toss", 1.35], react: ["plop", 1.25], tab: ["tick", 1.7], open: ["wisp", 0.9], error: ["buzz", 1], good: ["paid", 1.15], del: ["crinkle", 0.9], medal: ["landed", 1.1] } as const satisfies Record<string, readonly [SoundName, number]>;
export function ui(k: keyof typeof UI) {
  const p = soundPrefs(); if (!p.sound || !p.sndUi || currentCallActive()) return;
  const now = performance.now(), c = audioCtx(); if (!c || now - (last.get("ui") || -1e9) < 45) return; last.set("ui", now);
  schedule(c, SOUNDS[UI[k][0]], c.currentTime + 0.004, 0.8, UI[k][1]);
}
// Buddy's squeaks and thumps, under the same switch.
export function squeak(kind: Plush, force?: number) {
  const p = soundPrefs(); if (!p.sound || !p.sndUi || currentCallActive()) return;
  const now = performance.now(), c = audioCtx(); if (!c || (kind === "hit" && now - (last.get("plush") || -1e9) < 60)) return; last.set("plush", now);
  plush(c, kind, force, 0.8);
}
addEventListener("click", (e) => { const b = (e.target as Element | null)?.closest?.("[role=tab]"); if (b && b.getAttribute("aria-selected") !== "true") ui("tab"); }, true);
// The rules for a message sound: the open-chat switch, "quiet during a call"; a mention always pings.
export function messageSound(o: { mention: boolean; openChat: boolean }) {
  const p = soundPrefs();
  if (o.mention) return sfx.mention();
  if ((o.openChat && !p.sndOpenChat) || (p.sndQuietInCall && currentCallActive())) return;
  sfx.msg();
}

// Looped ones: ringing and the outgoing tone.
const loops = new Map<string, { el?: HTMLAudioElement; timer?: number; stop: () => void }>();
export function startLoop(slot: "ringtone" | "ringback", sink = "") {
  if (loops.has(slot)) return;
  const p = soundPrefs(), vol = slot === "ringtone" ? p.volRing : p.volRingback;
  if (!p.sound && slot === "ringtone") return;
  const h: { el?: HTMLAudioElement; timer?: number; stop: () => void } = { stop: () => { h.el?.pause(); clearInterval(h.timer); loops.delete(slot); } };
  loops.set(slot, h);
  void Promise.all([manifest, ready]).then(() => {
    if (loops.get(slot) !== h) return;
    const tone = () => (slot === "ringtone" ? seq([523, 0.2], [659, 0.2], [784, 0.35]) : (beep(440, 0.9, 0.03), beep(480, 0.9, 0.03)));
    const url = own.get(slot)?.url || urls.get(slot) || (slot === "ringtone" ? "/ringtone.mp3" : "");
    if (!url) { tone(); h.timer = window.setInterval(tone, 3000); return; }
    const a = (h.el = new Audio(url)); a.loop = true; a.volume = vol;
    if (sink && "setSinkId" in a) void (a as any).setSinkId(sink).catch(() => {});
    a.play().catch(() => { if (loops.get(slot) === h) { tone(); h.timer = window.setInterval(tone, 3000); } });
  });
}
export const stopLoop = (slot: "ringtone" | "ringback") => loops.get(slot)?.stop();
export async function preview(k: VolKey) {
  const slot = { volMsg: "message", volMention: "mention", volRing: "ringtone", volRingback: "ringback", volCall: "call_start" }[k];
  if (slot === "ringtone" || slot === "ringback") { stopLoop(slot); startLoop(slot); setTimeout(() => stopLoop(slot), 3000); return; }
  awake = true; await Promise.all([preload(), again()]); last.delete(slot); play(slot, () => beep(660, 0.12), soundPrefs()[k]);
}
// One slot from start to end, for the list in Settings. Gives back a way to stop it.
const loud = (s: Slot) => { const p = soundPrefs(); return s === "ringtone" ? p.volRing : s === "ringback" ? p.volRingback : s === "message" ? p.volMsg : s === "mention" ? p.volMention : p.volCall; };
export function listen(slot: Slot, sink: string, done: () => void) {
  let a: HTMLAudioElement | null = null, over = false; const stop = () => { if (over) return; over = true; a?.pause(); done(); };
  void Promise.all([manifest, ready]).then(() => {
    const url = own.get(slot)?.url || urls.get(slot); if (over) return; if (!url) return stop();
    a = new Audio(url); a.volume = loud(slot); a.onended = a.onerror = stop; if (sink && "setSinkId" in a) void (a as any).setSinkId(sink).catch(() => {}); a.play().catch(stop);
  });
  return stop;
}
