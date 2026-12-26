import { create } from "zustand";
export type Peer = { login: string; name: string; mic: boolean; conn: "connecting" | "connected" | "failed"; cam: boolean; screen: boolean };
export type Ring = { room: string; name: string; login: string; title: string; group: boolean; link: string };
export type CallState = {
  phase: "idle" | "joining" | "active"; room: string; title: string; kind: "dm" | "group"; since: number; answeredAt: number;
  mic: boolean; cam: boolean; deaf: boolean; sharing: boolean; peers: Peer[]; view: "dock" | "mini" | "full"; ring: Ring | null; declinedBy: string;
  locked: boolean; muteOnEntry: boolean; rev: number;   // rev: a media track changed → video elements re-attach
};
export const IDLE = { phase: "idle" as const, room: "", title: "", kind: "dm" as const, since: 0, answeredAt: 0, mic: true, cam: false, deaf: false, sharing: false, peers: [], view: "dock" as const, declinedBy: "", locked: false, muteOnEntry: false };
export const useCall = create<CallState>(() => ({ ...IDLE, ring: null, rev: 0 }));
export const currentCallActive = () => useCall.getState().phase === "active";
// Where an incoming call shows up on a computer. A phone always shows it full screen.
export const PLACES = ["center", "tl", "tr"] as const;
export type Place = (typeof PLACES)[number];
const saved = localStorage.getItem("dialog_beta_ring") as Place;
export const usePlace = create<{ at: Place }>(() => ({ at: PLACES.includes(saved) ? saved : "center" }));
export const setPlace = (at: Place) => { localStorage.setItem("dialog_beta_ring", at); usePlace.setState({ at }); };
