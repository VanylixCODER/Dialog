// The address bar is the state: every screen, chat, message and settings tab has a URL under
// /app, and going "back" is the browser's back. What an address MEANS (which room, may you see
// it) is the server's answer, not decided here.
import { useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { isPhone, motionOff } from "./theme";
import { api } from "./api";

export type Route =
  | { view: "home" } | { view: "chat"; path: string; key: string; msg: number; call: boolean }
  | { view: "server"; id: string } | { view: "people"; tab: string } | { view: "alerts" } | { view: "downloads" } | { view: "plugins"; tab: string } | { view: "settings"; tab: string } | { view: "admin"; tab: string } | { view: "auth"; mode: "login" | "signup" | "forgot"; next: string } | { view: "lost" };

export function parse(loc: string): Route {
  const u = new URL(loc, location.origin), [, , a, b, c] = u.pathname.split("/");
  if (!a) return { view: "home" };
  if ((a === "dm" || a === "g") && b) return { view: "chat", key: `/app/${a}/${b}`, path: u.pathname + u.search, msg: Number(u.searchParams.get("m")) || 0, call: c === "call" };
  if (a === "s" && b && c) return { view: "chat", key: `/app/s/${b}/${c}`, path: u.pathname + u.search, msg: Number(u.searchParams.get("m")) || 0, call: false };
  if (a === "s" && b && !c) return { view: "server", id: b };   // a server's own page: the welcome
  if (a === "people") return { view: "people", tab: b || "" };
  if (a === "alerts") return { view: "alerts" };
  if (a === "downloads") return { view: "downloads" };
  if (a === "plugins") return { view: "plugins", tab: b || "" };
  if (a === "settings") return { view: "settings", tab: b || "" };
  if (a === "admin") return { view: "admin", tab: b || "" };
  if (a === "login" || a === "signup" || a === "forgot") return { view: "auth", mode: a, next: safeNext(u.searchParams.get("next")) };
  return { view: "lost" };
}
// Only our own addresses may be a "continue to" target.
export const safeNext = (n: string | null) => (n && /^\/(go|app|beta)(\/|\?|$)/.test(n) && !n.includes("\\") ? n.replace(/^\/beta/, "/app") : "");

const subs = new Set<() => void>();
let depth = 0;   // how many of our own entries are behind the current one
const here = () => location.pathname + location.search;
let cached = here(), route = parse(cached);
// On a computer settings are a window over the screen you were on: that screen stays as it was.
const floats = (r: Route): boolean => r.view === "settings" || r.view === "auth";
let under: Route = floats(route) ? { view: "home" } : route;
// getRoute() is always the newest address; what's drawn may follow a frame later, so that opening
// a chat can slide from a picture of the old screen to the new one.
let drawn: Route = route, drawnUnder: Route = under;
const draw = () => { drawn = route; drawnUnder = under; subs.forEach((f) => f()); };
function sync(own = false) {
  const h = here(), from = under; if (h !== cached) { cached = h; route = parse(h); if (!floats(route)) under = route; }
  const move = own ? null : how(from, under); if (!move) return draw();
  const root = document.documentElement; root.dataset.go = move;
  const done = () => { if (root.dataset.go === move && last === tr) delete root.dataset.go; };
  let tr: { finished: Promise<void> } | null = null;
  if (document.startViewTransition) { tr = last = document.startViewTransition(() => flushSync(draw)); tr.finished.then(done, done); }
  else { tr = last = { finished: new Promise((ok) => setTimeout(ok, 340)) }; root.dataset.css = ""; draw(); void tr.finished.then(done); }
}
let last: { finished: Promise<void> } | null = null;
// Which way the screens move: to a chat further down the list → up, further up → down; on a phone a
// chat comes in from the side and leaves the same way. null = no movement.
function how(a: Route, b: Route): string | null {
  const key = (r: Route) => (r.view === "chat" ? r.key : ""), x = key(a), y = key(b);
  if (x === y || floats(route) || motionOff() || document.hidden || document.querySelector(".scrim, .lb, .ed, .call-panel[data-mode=full]")) return null;
  if (isPhone()) return y ? "in" : "out";
  if (!y) return null;
  const rows = [...document.querySelectorAll(".chat-row[href], .ch-row[href]")].map((e) => e.getAttribute("href")), i = rows.indexOf(x), j = rows.indexOf(y);
  return i >= 0 && j >= 0 && j < i ? "down" : "up";
}
addEventListener("popstate", (e) => { depth = Math.max(0, (history.state?.d as number) ?? 0); sync((e as PopStateEvent & { hasUAVisualTransition?: boolean }).hasUAVisualTransition); });

export function go(path: string, o: { replace?: boolean } = {}) {
  if (path === here()) { subs.forEach((f) => f()); return; }
  if (o.replace) history.replaceState({ d: depth }, "", path); else history.pushState({ d: ++depth }, "", path);
  sync();
}
export function back(fallback = "/app") { if (depth > 0) history.back(); else go(fallback, { replace: true }); }
export const getRoute = () => route, getUnder = () => under;
const listen = (f: () => void) => (subs.add(f), () => { subs.delete(f); });
export const useRoute = () => useSyncExternalStore(listen, () => drawn), useUnder = () => useSyncExternalStore(listen, () => drawnUnder);

// A room key, as notifications and phone calls carry it → its link.
export const linkOf = (room: string, me?: string) => (room.startsWith("@grp:") ? "/go/g/" + room.slice(5) : room.startsWith("@ch:") ? "/go/s/" + room.slice(4).replace(".", "/") : "/go/dm/" + room.slice(4).split("~").find((x) => x !== me));

// Follow any Dialog link (/go/…, from a notification, a push or a message). The server resolves
// it: marks the notification read, drops a stale "join call", answers with the page to show.
export async function openLink(link: string) {
  const room = new URL(link, location.origin).searchParams.get("room");   // the old design's addresses: /app?room=@grp:12
  if (room) { const me = (await import("./store")).useStore.getState().me?.login; link = linkOf(room, me); }
  if (link.startsWith("/app")) return go(link);
  try { const r = await api<{ path: string }>("/api/v2/resolve?path=" + encodeURIComponent(link)); go(r.path); }
  catch { go("/app/alerts"); }
}
// Links to Dialog inside messages open in place instead of reloading the app.
document.addEventListener("click", (e) => {
  if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey) return;
  const a = (e.target as Element).closest?.("a[href]") as HTMLAnchorElement | null;
  if (!a || a.origin !== location.origin || a.hasAttribute("download") || !/^\/(go|app|beta)(\/|$)/.test(a.pathname)) return;
  e.preventDefault(); void openLink(a.pathname + a.search);
});
