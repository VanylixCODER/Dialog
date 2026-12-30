// What friends are playing and listening to. The computer app finds out what runs here (desktop/src/activity.js),
// this file passes it to the server, and the server decides who may see it (activitiesFor in server.js).
import { create } from "zustand";
import { api } from "./api";
import { getLang, t } from "./i18n";
import { desktop } from "./native";
import { emit, on, onReady, useStore } from "./store";

export type Act = { type: "playing" | "listening" | "watching"; name: string; detail?: string; by?: string; since: number; len?: number; steam?: number; cover?: string; track?: string };
export type Game = { steam?: number; text?: string; free?: boolean; from?: string };
const games = new Map<string, Promise<Game>>();
// What a game is about, in the reader's language, and its number in Steam (outside.js).
export function aboutGame(a: Act): Promise<Game> { const q = new URLSearchParams({ name: a.name, lang: getLang(), ...(a.steam && { steam: String(a.steam) }) }).toString(); let p = games.get(q); if (!p) games.set(q, (p = api<Game>("/api/v2/game?" + q).catch(() => { games.delete(q); return {}; }))); return p; }
// Where a song opens: the very song if the player said which one, otherwise a search for it by name.
const SEARCH: Record<string, string> = { Spotify: "https://open.spotify.com/search/", "YouTube Music": "https://music.youtube.com/search?q=", SoundCloud: "https://soundcloud.com/search?q=", Deezer: "https://www.deezer.com/search/", TIDAL: "https://listen.tidal.com/search?q=", "Apple Music": "https://music.apple.com/search?term=", "Yandex Music": "https://music.yandex.com/search?text=" };
export function songLink(a: Act): { url: string; site: string } | null {
  if (a.type !== "listening") return null; const [k, id] = (a.track || "").split(":");
  if (k === "s") return { url: "https://open.spotify.com/track/" + id, site: "Spotify" }; if (k === "y") return { url: "https://music.youtube.com/watch?v=" + id, site: "YouTube Music" };
  const site = SEARCH[a.name] ? a.name : "YouTube Music"; return a.detail ? { url: SEARCH[site] + encodeURIComponent([a.detail, a.by].filter(Boolean).join(" ")), site } : null;
}
export type ActPrefs = { games: boolean; music: boolean; asked: boolean; mine: { exe: string; name: string }[] };
export type ActShell = { do: (what: "watch" | "get" | "set" | "add" | "rename" | "drop", x?: unknown) => Promise<any>; on: (f: (l: object[]) => void) => void };
export const shell = desktop?.activity || null;
export const useAct = create<{ acts: Record<string, Act[]>; prefs: ActPrefs | null; ask: boolean }>(() => ({ acts: {}, prefs: null, ask: false }));

export const doing = (login?: string) => (s: { acts: Record<string, Act[]> }) => (login && s.acts[login]) || NONE;
const NONE: Act[] = [];
export const actLine = (a: Act) => (a.type === "listening" ? (a.detail ? [a.detail, a.by].filter(Boolean).join(" · ") : a.name) : t(a.type === "playing" ? "rp_playing" : "rp_watching", { name: a.name }) + (a.type === "playing" && a.detail ? " · " + a.detail : ""));
export const clock = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, p = (n: number) => String(n).padStart(2, "0"); return h ? `${h}:${p(m)}:${p(s % 60)}` : `${m}:${p(s % 60)}`; };

// `since` is the server's time: a wrong clock on this device must not turn five minutes into an hour.
let ahead = 0; const local = (l: Act[]) => l.map((a) => ({ ...a, since: a.since - ahead }));
addEventListener("dialog-boot", (e) => { const b = (e as CustomEvent).detail; if (b.now) ahead = b.now - Date.now(); useAct.setState({ acts: Object.fromEntries(Object.entries((b.playing || {}) as Record<string, Act[]>).map(([k, l]) => [k, local(l)])) }); });
on("presence", ({ login, activity, activities }: { login: string; activity?: Act | null; activities?: Act[] }) => { const l = local(activities || (activity ? [activity] : [])); useAct.setState((s) => { if (!l.length && !s.acts[login]) return {}; const acts = { ...s.acts }; if (l.length) acts[login] = l; else delete acts[login]; return { acts }; }); });
addEventListener("dialog-signed-out", () => { useAct.setState({ acts: {}, ask: false }); void shell?.do("watch", false); });

export const useMine = create<{ acts: Act[] }>(() => ({ acts: [] }));   // what runs here, whoever may see it: for plugins
if (shell) {
  let mine: object[] = [];
  const keep = () => useMine.setState({ acts: local(mine as Act[]) });
  const send = () => { if (useStore.getState().live) emit("presence-activity", mine); };
  shell.on((l) => { mine = l; send(); keep(); });
  onReady(async () => {
    const prefs: ActPrefs = await shell.do("get"); useAct.setState({ prefs }); mine = await shell.do("watch", true); if (mine.length) send(); keep();
    // Asked once per computer, and not in the first seconds.
    if (!prefs.asked) setTimeout(async () => { const p: ActPrefs = await shell.do("get"); if (!p.asked && useStore.getState().phase === "ready") useAct.setState({ ask: true }); }, 6000);
  });
}
export async function setAct(what: "set" | "add" | "rename" | "drop", x?: unknown) { const prefs = await shell?.do(what, x); if (prefs) useAct.setState({ prefs }); }
export type Share = { on: boolean; hidden: string[] };
export const getShare = () => api<Share>("/api/presence-privacy");
export const setShare = (x: { on?: boolean; target?: string; hidden?: boolean }) => api("/api/presence-privacy", x);
