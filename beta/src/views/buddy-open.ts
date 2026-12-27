import { create } from "zustand";
import { useStore } from "../lib/store";
// here = he is on the screen, talk = his window is open.
export const useBuddy = create<{ here: boolean; talk: boolean }>(() => ({ here: false, talk: false }));
export const callBuddy = () => useBuddy.setState({ here: true, talk: true }), sendBuddyAway = () => useBuddy.setState({ here: false, talk: false });
addEventListener("keydown", (e) => { if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.code === "KeyB" && useStore.getState().phase === "ready") { e.preventDefault(); if (!e.repeat) (useBuddy.getState().here ? sendBuddyAway : callBuddy)(); } });
