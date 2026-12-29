// The call in a window of its own (computers only). It is a blank window of this same page: React
// draws into it through a portal, so the call itself never moves and nothing has to be handed over.
// Two rules follow. Nothing in there may wait for this page's animation frames (they stop while the
// main window is hidden), and code must use the element's own document, never the global one.
import { create } from "zustand";
import { toast } from "../lib/store";
import { t } from "../lib/i18n";
import { listenKeys } from "../lib/binds";
import { stopScreenOf } from "./engine";
import { useCall } from "./state";
import { alignRects } from "../lib/theme";

type Bounds = { x: number; y: number; w: number; h: number };
const KEY = "dialog_beta_call_win";
// The desktop app draws no frame around it: the buttons live in the call's own header.
export const shell = () => window.dialogDesktop?.callWin || null;
export const useCallWin = create<{ win: Window | null; pinned: boolean }>(() => ({ win: null, pinned: false }));

export function popOut() {
  const open = useCallWin.getState().win; if (open && !open.closed) return focusWin();
  let b: Partial<Bounds> = {}; try { b = JSON.parse(localStorage.getItem(KEY) || "{}"); } catch { /* fresh */ }
  const w = Math.max(360, b.w || 720), h = Math.max(300, b.h || 500), x = b.x ?? Math.round(screenX + (outerWidth - w) / 2), y = b.y ?? Math.round(screenY + (outerHeight - h) / 2);
  const win = window.open("about:blank", "dialog-call", `popup=yes,width=${w},height=${h},left=${x},top=${y}`);
  if (!win) return toast({ kind: "error", title: t("popup_blocked") });
  const doc = win.document, root = doc.createElement("div"); doc.body.replaceChildren(root); root.id = "call-root"; alignRects(win as Window & typeof globalThis);
  const looks = dress(doc), unkey = listenKeys(win);
  // Its place is remembered; "closed" is asked for as well, a crashed window sends no event.
  const save = () => { if (win.closed || !win.innerWidth) return; localStorage.setItem(KEY, JSON.stringify({ x: win.screenX, y: win.screenY, w: win.innerWidth, h: win.innerHeight })); };
  const gone = () => { clearInterval(watch); looks.disconnect(); unkey(); removeEventListener("pagehide", quit); stopScreenOf(win); if (useCallWin.getState().win !== win) return; useCallWin.setState({ win: null, pinned: false }); if (useCall.getState().view === "window") useCall.setState({ view: "dock" }); };
  const quit = () => { save(); win.close(); }, watch = setInterval(() => { if (win.closed) gone(); else save(); }, 1000);
  win.addEventListener("pagehide", () => { save(); setTimeout(gone); }); addEventListener("pagehide", quit);
  useCallWin.setState({ win, pinned: false }); useCall.setState({ view: "window" });
}
export function popIn() { const { win } = useCallWin.getState(); if (useCall.getState().view === "window") useCall.setState({ view: "dock" }); win?.close(); }
export function focusWin() { const { win } = useCallWin.getState(); if (shell()) void shell()!("focus"); else win?.focus(); }
export async function pin() { const on = !useCallWin.getState().pinned; useCallWin.setState({ pinned: !!(await shell()?.("pin", on)) }); }
useCall.subscribe((s, o) => { if (s.phase === "idle" && o.phase !== "idle") useCallWin.getState().win?.close(); });

// Same styles, theme, size and language as the main window, also when they change.
function dress(doc: Document) {
  const copy = () => {
    for (const [a, b] of [[document.documentElement, doc.documentElement], [document.body, doc.body]] as const) { for (const n of ["class", "style", "lang", "dir", "data-theme"]) { const v = a.getAttribute(n); if (v === null) b.removeAttribute(n); else if (b.getAttribute(n) !== v) b.setAttribute(n, v); } }
    doc.body.classList.add("call-win"); doc.body.classList.toggle("shell-win", !!shell());
  };
  const styles = () => {
    const now = [...document.querySelectorAll<HTMLElement>("head link[rel=stylesheet], head style")];
    doc.head.replaceChildren(...now.map((x) => { const c = doc.importNode(x, true); if (x instanceof HTMLLinkElement) (c as HTMLLinkElement).href = x.href; return c; }));
    doc.title = t("call") + " · Dialog";
  };
  styles(); copy();
  const o = new MutationObserver((l) => { if (l.some((m) => m.type !== "attributes")) styles(); copy(); });
  o.observe(document.head, { childList: true, subtree: true, characterData: true }); for (const el of [document.documentElement, document.body]) o.observe(el, { attributes: true });
  return o;
}
