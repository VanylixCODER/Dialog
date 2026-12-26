// The address bar is the state: every screen, chat, message and settings tab has a URL under
// /beta, and going "back" is the browser's back. What an address MEANS (which room, may you see
// it) is the server's answer, not decided here.
import { useSyncExternalStore } from "react";
import { api } from "./api";

export type Route =
  | { view: "home" } | { view: "chat"; path: string; key: string; msg: number; call: boolean }
  | { view: "people"; tab: string } | { view: "alerts" } | { view: "settings"; tab: string } | { view: "admin"; tab: string } | { view: "auth"; mode: "login" | "signup" | "forgot"; next: string } | { view: "lost" };

export function parse(loc: string): Route {
  const u = new URL(loc, location.origin), [, , a, b, c] = u.pathname.split("/");
  if (!a) return { view: "home" };
  if ((a === "dm" || a === "g") && b) return { view: "chat", key: `/beta/${a}/${b}`, path: u.pathname + u.search, msg: Number(u.searchParams.get("m")) || 0, call: c === "call" };
  if (a === "people") return { view: "people", tab: b || "" };
  if (a === "alerts") return { view: "alerts" };
  if (a === "settings") return { view: "settings", tab: b || "" };
  if (a === "admin") return { view: "admin", tab: b || "" };
  if (a === "login" || a === "signup" || a === "forgot") return { view: "auth", mode: a, next: safeNext(u.searchParams.get("next")) };
  return { view: "lost" };
}
// Only our own addresses may be a "continue to" target.
export const safeNext = (n: string | null) => (n && /^\/(go|beta)(\/|\?|$)/.test(n) && !n.includes("\\") ? n : "");

const subs = new Set<() => void>();
let depth = 0;   // how many of our own entries are behind the current one
const here = () => location.pathname + location.search;
let cached = here(), route = parse(cached);
// On a computer settings are a window over the screen you were on: that screen stays as it was.
const floats = (r: Route) => r.view === "settings" || r.view === "auth";
let under: Route = floats(route) ? { view: "home" } : route;
function sync() { const h = here(); if (h !== cached) { cached = h; route = parse(h); if (!floats(route)) under = route; } subs.forEach((f) => f()); }
addEventListener("popstate", () => { depth = Math.max(0, (history.state?.d as number) ?? 0); sync(); });

export function go(path: string, o: { replace?: boolean } = {}) {
  if (path === here()) { subs.forEach((f) => f()); return; }
  if (o.replace) history.replaceState({ d: depth }, "", path); else history.pushState({ d: ++depth }, "", path);
  sync();
}
export function back(fallback = "/beta") { if (depth > 0) history.back(); else go(fallback, { replace: true }); }
export const getRoute = () => route, getUnder = () => under;
const listen = (f: () => void) => (subs.add(f), () => { subs.delete(f); });
export const useRoute = () => useSyncExternalStore(listen, getRoute), useUnder = () => useSyncExternalStore(listen, getUnder);

// Follow any Dialog link (/go/…, from a notification, a push or a message). The server resolves
// it: marks the notification read, drops a stale "join call", answers with the page to show.
export async function openLink(link: string) {
  if (link.startsWith("/beta")) return go(link);
  try { const r = await api<{ path: string }>("/api/v2/resolve?path=" + encodeURIComponent(link)); go(r.path); }
  catch { go("/beta/alerts"); }
}
// Links to Dialog inside messages open in place instead of reloading the app.
document.addEventListener("click", (e) => {
  if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey) return;
  const a = (e.target as Element).closest?.("a[href]") as HTMLAnchorElement | null;
  if (!a || a.origin !== location.origin || a.hasAttribute("download") || !/^\/(go|beta)(\/|$)/.test(a.pathname)) return;
  e.preventDefault(); void openLink(a.pathname + a.search);
});
