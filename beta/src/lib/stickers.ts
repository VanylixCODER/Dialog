// My stickers and favourites, shared by the picker, the messages and the editor.
import { create } from "zustand";
import { api } from "./api";
import { act } from "./store";

export type Stk = { id: number; name: string | null; media: string; pack: string };
export type Fav = { name: string | null; media: string };
export const useStickers = create<{ mine: Stk[] | null; favs: Fav[] }>(() => ({ mine: null, favs: [] }));
export const loadStickers = () => api<{ mine: Stk[]; favs: Fav[] }>("/api/stickers").then((d) => useStickers.setState({ mine: d.mine.map((s) => ({ ...s, pack: s.pack || "" })), favs: d.favs }));
export const isFav = (media: string) => useStickers.getState().favs.some((f) => f.media === media);
export async function setFav(media: string, name: string, on: boolean) { if (await act(api("/api/stickers/fav", { media, name, on }))) await loadStickers().catch(() => {}); }
const KEY = "dialog_stk_recent";
export const recentStickers = (): string[] => { try { const l = JSON.parse(localStorage.getItem(KEY) || "[]"); return Array.isArray(l) ? l : []; } catch { return []; } };
export const usedSticker = (media: string) => localStorage.setItem(KEY, JSON.stringify([media, ...recentStickers().filter((x) => x !== media)].slice(0, 16)));
