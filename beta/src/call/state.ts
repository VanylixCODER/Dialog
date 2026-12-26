import { create } from "zustand";
export type Peer = { login: string; name: string; mic: boolean; conn: "connecting" | "connected" | "failed"; cam: boolean; screen: boolean };
export type Ring = { room: string; name: string; login: string; title: string; group: boolean; link: string };
export type CallState = {
  phase: "idle" | "joining" | "active"; room: string; title: string; kind: "dm" | "group"; since: number; answeredAt: number;
  mic: boolean; cam: boolean; deaf: boolean; sharing: boolean; peers: Peer[]; big: boolean; ring: Ring | null; declinedBy: string;
  locked: boolean; muteOnEntry: boolean; rev: number;   // rev: a media track changed → video elements re-attach
};
export const IDLE = { phase: "idle" as const, room: "", title: "", kind: "dm" as const, since: 0, answeredAt: 0, mic: true, cam: false, deaf: false, sharing: false, peers: [], big: false, declinedBy: "", locked: false, muteOnEntry: false };
export const useCall = create<CallState>(() => ({ ...IDLE, ring: null, rev: 0 }));
export const currentCallActive = () => useCall.getState().phase === "active";
