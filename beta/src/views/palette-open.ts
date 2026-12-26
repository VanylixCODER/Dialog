import { create } from "zustand";
import { useStore } from "../lib/store";
export const usePalette = create<{ open: boolean; used: boolean }>(() => ({ open: false, used: false }));
export const openPalette = () => usePalette.setState({ open: true, used: true });
export const shutPalette = () => usePalette.setState({ open: false });
addEventListener("keydown", (e) => { if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.code === "KeyK" && useStore.getState().phase === "ready") { e.preventDefault(); usePalette.setState((s) => ({ open: !s.open, used: true })); } });
