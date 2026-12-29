import { create } from "zustand";
import { bindTo } from "../lib/binds";
import { useStore } from "../lib/store";
// here = he is on the screen, talk = his window is open.
export const useBuddy = create<{ here: boolean; talk: boolean }>(() => ({ here: false, talk: false }));
export const callBuddy = () => useBuddy.setState({ here: true, talk: true }), sendBuddyAway = () => useBuddy.setState({ here: false, talk: false });
bindTo("buddy", () => (useBuddy.getState().here ? sendBuddyAway : callBuddy)(), { when: () => useStore.getState().phase === "ready" });
