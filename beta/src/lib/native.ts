// The desktop app (window.dialogDesktop) and the Android app (window.Android) around this page.
// Which notifications exist, and whether they may show, is the server's decision (server.js,
// sendPush): the desktop shell has no push service, so the page passes the server's "push" event on
// to it; the Android app gets them through Firebase even when closed. In a browser all this is idle.
import { api } from "./api";
import { getRoute, linkOf, openLink } from "./router";
import { serverCount } from "./servers";
import { emit, on, toast, useStore } from "./store";
import { t } from "./i18n";
import { useCall } from "../call/state";
import { answer, decline, endCall, joinCall, setMic } from "../call/engine";
import { create } from "zustand";
import { clip, useClips } from "./clips";
import { useFiles } from "../files/library";
import type { Status } from "./types";

export type Pushed = { kind: string; title: string; body: string; room?: string; link?: string; icon?: string; sender?: string; group?: string };
export type ShellPrefs = { notify: boolean; startup: boolean; tray: boolean };
export type DesktopShell = {
  version?: string; notify?: (p: Pushed) => void; clear?: (room: string) => void; clearRing?: (room: string) => void; badge?: (n: number) => void; presence?: (s: Status) => void;
  onLink?: (f: (link: string) => void) => void; onStatus?: (f: (s: Status) => void) => void; prefs?: () => Promise<ShellPrefs>; setPrefs?: (p: Partial<ShellPrefs>) => Promise<ShellPrefs>; checkUpdate?: () => void; test?: () => void;
  // Real files on this computer (desktop app from 1.4); a token stands for a path the page never sees.
  files?: {
    create(o: { name: string; size: number }): Promise<string>; adopt(f: File): Promise<string>; exists(t: string): Promise<boolean>; open(t: string): Promise<boolean>; read(t: string, at: number, len: number): Promise<ArrayBuffer>; write(t: string, at: number, b: ArrayBuffer): Promise<void>;
    close(t: string): Promise<void>; done(t: string): Promise<void>; remove(t: string): Promise<void>; free(): Promise<number>; url(t: string): Promise<string>; openFile(t: string): Promise<boolean>; show(t: string): Promise<void>; folder(choose?: boolean): Promise<string>;
  };
  torrents?: import("../files/torrents").TorrentShell;
  activity?: import("./activity").ActShell;                                  // from 1.5: games and music
  downloads?: (n: number, label: string) => void;                            // from 1.7: the button in our own title bar
  update?: { on: (f: (s: UpState, ask?: boolean) => void) => void; act: (id: "install" | "site" | "seen") => void };   // from 1.5: updates drawn here
  secure?: (on: boolean) => void;                                            // from 1.9: no screenshots while something to be seen once is open (Windows, Mac)
  callWin?: (what: "focus" | "pin" | "min" | "max" | "touch", on?: boolean) => Promise<boolean>;
};
export type UpState = { phase: "idle" | "checking" | "loading" | "ready" | "manual" | "latest" | "failed" | "flatpak" | "done"; v?: string; notes?: string; ask?: boolean; pct?: number; done?: number; total?: number; speed?: number };
export type AndroidShell = {
  getFcmToken?: () => void; incomingCall?: (room: string, name: string, login: string, title: string, group: boolean) => void; cancelIncomingCall?: () => void; callStarted?: (title: string, sub: string) => void;
  callUpdate?: (title: string, sub: string, mic: boolean, since: number, room: string) => void; callEnded?: () => void; appVersion?: () => string; installUpdate?: (url: string) => void; autoUpdates?: () => boolean; clear?: (room: string) => void;
  notifState?: () => string; openNotifSettings?: (what: string) => void; pageOpened?: () => void; keepAlive?: (on: boolean) => void; setSpeaker?: (on: boolean) => void;
  transfer?: (title: string, text: string, pct: number) => void; transferEnd?: () => void; fileDone?: (title: string, name: string) => void;
  sharedTake?: () => string; sharedRead?: (i: number) => string;   // from 1.8: what another app shared into this one
  soundState?: () => string; soundChunk?: (slot: string, first: boolean, b64: string) => boolean; soundSave?: (slot: string, name: string, at: string) => boolean; soundClear?: (slot: string) => void;   // from 1.9: your own sounds
  secure?: (on: boolean) => void;               // from 1.9: no screenshots while something to be seen once is open
  callShape?: (w: number, h: number) => void;   // from 1.9: which shape the little call window should have
  saveStart?: (name: string, mime: string) => string; saveChunk?: (id: string, b64: string) => boolean; saveEnd?: (id: string, open: boolean) => boolean;
};
export const desktop = window.dialogDesktop?.notify ? window.dialogDesktop : null, android = window.Android?.getFcmToken ? window.Android : null;
export const appVersion = desktop?.version || (() => { try { return android?.appVersion?.() || ""; } catch { return ""; } })();
const W = window as any;

// ---------- desktop ----------
if (desktop) {
  on("push", (p: Pushed) => desktop.notify!(p));
  on("read", ({ room }) => desktop.clear?.(room)); on("call-cancelled", ({ room }) => desktop.clearRing?.(room));
  desktop.onLink?.((l) => void openLink(l));
  desktop.onStatus?.((s) => { useStore.setState((x) => (x.me ? { me: { ...x.me, status: s } } : {})); emit("set-status", s); });
  let n = -1, st = "", dl = -1;
  // How many files are on their way, next to the Downloads button of the window.
  const tellDl = () => { const c = Object.values(useFiles.getState().items).filter((x) => x.state === "on" && (x.dir === "in" || x.dir === "torrent")).length; if (useStore.getState().phase === "ready" && c !== dl) desktop.downloads?.((dl = c), t("downloads")); }; useFiles.subscribe(tellDl);
  useStore.subscribe((s) => {
    tellDl(); const c = s.phase === "ready" ? s.chats.reduce((a, x) => a + (x.muted ? 0 : x.unread), 0) + serverCount(s.servers) : 0; if (c !== n) desktop.badge?.((n = c));
    if (s.me && s.me.status !== st) desktop.presence?.((st = s.me.status) as Status);
  });
}

// The desktop app before 1.2 listens to the old design's page only. Here it gets the same things from us.
if (!desktop && /Electron/.test(navigator.userAgent)) {
  const tell = (name: string, detail: object) => dispatchEvent(new CustomEvent(name, { detail }));
  on("push", (p: Pushed) => { if (document.hasFocus()) return; const n = new Notification(p.title, { body: p.body, icon: p.icon, tag: p.room }); n.onclick = () => { focus(); tell("dialog-notif-click", { room: null }); if (p.link) void openLink(p.link); }; });
  W.__dialogSetStatus = (s: Status) => { useStore.setState((x) => (x.me ? { me: { ...x.me, status: s } } : {})); emit("set-status", s); };
  let n = -1, st = "";
  useStore.subscribe((s) => { const c = s.chats.reduce((a, x) => a + (x.muted ? 0 : x.unread), 0) + serverCount(s.servers); if (c !== n) tell("dialog-unread", { count: (n = c) }); if (s.me && s.me.status !== st) tell("dialog-presence", { status: (st = s.me.status) }); });
}

// The computer app's updates (desktop/src/updater.js), drawn by views/Update.tsx. The window opens when asked
// for, and once after an update, to say what's new. While something loads by itself nobody is bothered.
export const useDesk = create<{ s: UpState; open: boolean }>(() => ({ s: { phase: "idle" }, open: false }));
desktop?.update?.on((s, ask) => useDesk.setState((x) => ({ s, open: x.open || !!ask || s.phase === "done" })));

// ---------- Android ----------
export const useUpdate = create<{ version: string; apk: string; state: "" | "downloading" | "installing" | "needperm" | "error"; pct: number; ask: boolean; notes: string }>(() => ({ notes: "", version: "", apk: "", state: "", pct: 0, ask: false }));
export const autoUpdates = () => { try { return !!android?.autoUpdates?.(); } catch { return false; } };
const newer = (a: string, b: string) => { const x = a.split(".").map(Number), y = b.split(".").map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
export async function checkUpdate(byHand = false) {
  if (desktop) { if (desktop.update) useDesk.setState({ open: true }); return desktop.checkUpdate?.(); }
  if (!android?.installUpdate || !appVersion || useUpdate.getState().state === "downloading") return;
  try { const r = await api<{ version: string; apk: string; notes?: string }>("/api/app-version"); const is = !!r.version && !!r.apk && newer(r.version, appVersion); useUpdate.setState(is ? { version: r.version, apk: r.apk, notes: r.notes || "", state: "", ask: byHand || !autoUpdates() } : { version: "" }); if (byHand && !is) toast({ kind: "ok", title: t("up_latest") }); } catch { /* next time */ }
}
if (android) {
  let told = "";
  W.dialogFcmToken = (tk: string) => { if (!tk || !useStore.getState().me) return; localStorage.setItem("dialog_fcm", tk); void api("/api/push/fcm", { token: tk }).catch(() => {}); };
  addEventListener("dialog-signing-out", () => { const tk = localStorage.getItem("dialog_fcm"); if (tk) { localStorage.removeItem("dialog_fcm"); void api("/api/push/fcm/delete", { token: tk }).catch(() => {}); } });
  useStore.subscribe((s) => { const l = s.me?.login || ""; if (l !== told) { told = l; if (l) { android.getFcmToken!(); setTimeout(checkUpdate, 1500); } } });
  setInterval(() => void checkUpdate(), 3 * 36e5);
  W.__dialogUpdate = (state: any, pct: number) => useUpdate.setState({ state, pct });
  on("read", ({ room }) => android.clear?.(room));
  // Ringing belongs to the system there (ringtone, vibration, lock screen); the call itself too.
  useCall.subscribe((s, o) => {
    if (s.ring !== o.ring) { if (s.ring && document.hidden) android.incomingCall?.(s.ring.room, s.ring.name, s.ring.login, s.ring.title, s.ring.group); else if (!s.ring) android.cancelIncomingCall?.(); }
    if (s.phase === "active" && o.phase !== "active") android.callStarted?.(s.title, "");
    if (s.phase === "active" && (o.phase !== "active" || s.mic !== o.mic || s.peers.length !== o.peers.length)) android.callUpdate?.(s.title, s.peers.map((p) => p.name).join(", "), s.mic, s.since || Date.now(), s.room);
    if (s.phase === "idle" && o.phase !== "idle") android.callEnded?.();
  });
}

// Your own ringtone and message sound: the phone plays those itself while the app is closed, so it gets a copy.
if (android?.soundState) {
  const give = async () => {
    let has: Record<string, number>; try { has = JSON.parse(android!.soundState!() || "null"); } catch { return; } if (!has) return;
    for (const slot of ["ringtone", "message"] as const) {
      const c = useClips.getState().list[slot]; if ((c?.at || 0) === has[slot]) continue; if (!c) { android!.soundClear!(slot); continue; }
      const b = await clip(slot); if (!b) continue; const d = new Uint8Array(await b.arrayBuffer()), STEP = 3 << 17; let ok = true;
      for (let i = 0; i < d.length && ok; i += STEP) { let s = ""; for (let k = i; k < Math.min(d.length, i + STEP); k += 8192) s += String.fromCharCode(...d.subarray(k, Math.min(d.length, i + STEP, k + 8192))); ok = android!.soundChunk!(slot, i === 0, btoa(s)); await new Promise((r) => setTimeout(r)); }
      if (ok && useClips.getState().list[slot]?.at === c.at) android!.soundSave!(slot, c.name, String(c.at));
    }
  };
  let turn = Promise.resolve(); const next = () => { turn = turn.then(give, give); }; useClips.subscribe(next); setTimeout(next, 4000);
}

// ---------- what the shells call ----------
const live = async () => { for (let i = 0; i < 80 && !useStore.getState().live; i++) await new Promise((r) => setTimeout(r, 250)); return useStore.getState().live; };
W.__dialogOpen = (link: string) => void openLink(link);
W.__dialogCall = {
  // "Answer" was pressed outside the page, maybe before it even loaded.
  async answerRoom(room: string) {
    if (!(await live())) return; const s = useCall.getState(), st = useStore.getState(), me = st.me!.login, c = st.chats.find((x) => x.room === room); if (s.room === room && s.phase !== "idle") return;
    await openLink(linkOf(room, me));
    if (s.ring?.room === room) return answer(s.ring);
    if (c && !c.call) return;                                    // it ended while the app was opening
    void joinCall(room, c?.name || "", room.startsWith("@grp:") ? "group" : "dm");
  },
  answer() { const r = useCall.getState().ring; if (r) answer(r); }, decline(room?: string) { const r = useCall.getState().ring; if (r || room) decline(r || { room: room! }); },
  declineDnd(room?: string) { W.__dialogCall.decline(room); emit("set-status", "dnd"); useStore.setState((x) => (x.me ? { me: { ...x.me, status: "dnd" } } : {})); },
  mute() { setMic(!useCall.getState().mic); }, end() { endCall(); },
};
// Android's Back button: close what's on top, else go back a screen; false = leave the app.
W.dialogOnBack = () => {
  const top = [...document.querySelectorAll<HTMLElement>(".pick-key, .ed, .menu-wrap, .lb, .sheet, .buddy-say")].at(-1);
  if (top) { (top.contains(document.activeElement) ? document.activeElement! : top).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); return true; }
  if (useCall.getState().phase !== "idle" && useCall.getState().view === "full") { useCall.setState({ view: "mini" }); return true; }
  if (getRoute().view === "home" || getRoute().view === "auth") return false;
  void import("./router").then((r) => r.back()); return true;
};
