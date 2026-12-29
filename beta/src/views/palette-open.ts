import { create } from "zustand";
import { bindTo } from "../lib/binds";
import { useStore } from "../lib/store";
export const usePalette = create<{ open: boolean; used: boolean }>(() => ({ open: false, used: false }));
export const openPalette = () => usePalette.setState({ open: true, used: true });
export const shutPalette = () => usePalette.setState({ open: false });
bindTo("palette", () => usePalette.setState((s) => ({ open: !s.open, used: true })), { when: () => useStore.getState().phase === "ready" });
