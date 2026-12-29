import { create } from "zustand";
export type Peer = { login: string; name: string; mic: boolean; conn: "connecting" | "connected" | "failed"; cam: boolean; screen: boolean };
export type Ring = { room: string; name: string; login: string; title: string; group: boolean; link: string };
// max: how many may speak at once, 0 = no limit; hands: raised, the oldest first.
export type Stage = { speakers: string[]; hands: string[]; max: number };
export type CallState = {
  phase: "idle" | "joining" | "active"; room: string; title: string; kind: "dm" | "group" | "voice"; since: number; answeredAt: number;
  mic: boolean; cam: boolean; deaf: boolean; sharing: boolean; peers: Peer[]; view: "dock" | "mini" | "full" | "window"; ring: Ring | null; declinedBy: string;
  stage: Stage | null; people: { login: string; name: string }[]; asked: string;   // an auditorium: who speaks, everybody inside, and who is asking me up
  locked: boolean; muteOnEntry: boolean; rev: number;   // rev: a media track changed → video elements re-attach
};
export const IDLE = { phase: "idle" as const, room: "", title: "", kind: "dm" as const, since: 0, answeredAt: 0, mic: true, cam: false, deaf: false, sharing: false, peers: [], view: "dock" as const, declinedBy: "", stage: null, people: [], asked: "", locked: false, muteOnEntry: false };
export const useCall = create<CallState>(() => ({ ...IDLE, ring: null, rev: 0 }));
// kind "voice": a voice channel of a server. Nobody is rung, you walk in and out, and it starts as the small bar.
export const currentCallActive = () => useCall.getState().phase === "active";
// Where an incoming call shows up on a computer. A phone always shows it full screen.
export const PLACES = ["center", "tl", "tr"] as const;
export type Place = (typeof PLACES)[number];
const saved = localStorage.getItem("dialog_beta_ring") as Place;
export const usePlace = create<{ at: Place }>(() => ({ at: PLACES.includes(saved) ? saved : "center" }));
export const setPlace = (at: Place) => { localStorage.setItem("dialog_beta_ring", at); usePlace.setState({ at }); };

// Where the call itself sits beside the chat. Never at the bottom: that is where you type.
export const SIDES = ["left", "top", "right"] as const;
export type Side = (typeof SIDES)[number];
const side = localStorage.getItem("dialog_beta_call_side") as Side;
export const useSide = create<{ at: Side; over: Side | "window" | ""; drag: { x: number; y: number } | null }>(() => ({ at: SIDES.includes(side) ? side : "left", over: "", drag: null }));
export const setSide = (at: Side) => { localStorage.setItem("dialog_beta_call_side", at); useSide.setState({ at }); };

// When the microphone is on in a call: always, while a key is held, or from one press of it to the next. "dialog_ptt" is
// the old design's switch, so it stays right for both. wait: how long it stays on after the key is let go, in ms.
export type Talk = "open" | "hold" | "toggle";
const talk = () => ({ mode: (localStorage.getItem("dialog_ptt") !== "1" ? "open" : localStorage.getItem("dialog_talk") === "toggle" ? "toggle" : "hold") as Talk, wait: Math.min(1000, Math.max(0, Number(localStorage.getItem("dialog_talk_wait") ?? 150) || 0)) });
export const useTalk = create<{ mode: Talk; wait: number }>(talk);
export const talkMode = () => useTalk.getState().mode;
export function setTalk(x: { mode?: Talk; wait?: number }) {
  if (x.mode) { localStorage.setItem("dialog_ptt", x.mode === "open" ? "0" : "1"); localStorage.setItem("dialog_talk", x.mode); } if (x.wait !== undefined) localStorage.setItem("dialog_talk_wait", String(x.wait)); useTalk.setState(talk());
}
