// Which key does what (Settings, Keybinds). A key is written "Ctrl+Shift+KeyM", "F8", "Mouse4" or, held alone, "ControlRight":
// the place on the keyboard, not the letter, so it works in every layout. What a key does is given by whoever owns the action
// (bindTo). In the desktop app the keys a person chose themselves also work while another program is in front
// (desktop/src/keys.js); the ones Dialog comes with stay inside Dialog.
import { create } from "zustand";
import { talkMode, useCall, useTalk } from "../call/state";

export const GROUPS = { voice: ["talk", "mic", "deaf"], call: ["answer", "decline", "leave", "cam", "share"], app: ["palette", "settings", "buddy", "next", "prev", "show"] } as const;
export type Action = (typeof GROUPS)[keyof typeof GROUPS][number];
const ALL = Object.values(GROUPS).flat() as Action[];
export const MAC = /Mac|iPhone|iPad/.test(navigator.platform); const M = MAC ? "Meta" : "Ctrl";
export const DEF: Record<Action, string> = { talk: "Space", mic: M + "+Shift+KeyM", deaf: M + "+Shift+KeyD", answer: "", decline: "", leave: "", cam: "", share: "", palette: M + "+KeyK", settings: M + "+Comma", buddy: M + "+KeyB", next: "Alt+ArrowDown", prev: "Alt+ArrowUp", show: "" };

const KEY = "dialog_binds", read = (): Partial<Record<Action, string>> => { try { return JSON.parse(localStorage.getItem(KEY) || "{}"); } catch { return {}; } };
type Own = Partial<Record<Action, string>>;
export const useBinds = create<{ own: Own }>(() => ({ own: read() }));
export const bindOf = (a: Action, own: Own = useBinds.getState().own) => own[a] ?? DEF[a];
const write = (own: Own) => { localStorage.setItem(KEY, JSON.stringify(own)); useBinds.setState({ own }); };
addEventListener("storage", (e) => { if (e.key === KEY) useBinds.setState({ own: read() }); });
// Gives back the action that had this key before: one key does one thing.
export function setBind(a: Action, bind: string): Action | null {
  const own = { ...useBinds.getState().own }, had = bind ? ALL.find((x) => x !== a && bindOf(x, own) === bind) || null : null;
  if (had) own[had] = ""; own[a] = bind; write(own); return had;
}
export function resetBind(a: Action) { const own = { ...useBinds.getState().own }; delete own[a]; for (const x of ALL) if (x !== a && DEF[a] && own[x] === DEF[a]) own[x] = ""; write(own); }

// ---------- reading a key press ----------
const MODS = ["Ctrl", "Alt", "Shift", "Meta"] as const, MODKEY = /^(Control|Alt|Shift|Meta)(Left|Right)$/;
const modOf = (code: string) => MODKEY.exec(code)?.[1].replace("Control", "Ctrl") || "";
const mouse = (b: number) => ({ 1: "Mouse3", 3: "Mouse4", 4: "Mouse5" } as Record<number, string>)[b] || "";   // the left and right buttons stay what they are
const heldBy = (e: KeyboardEvent | MouseEvent) => [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift", e.metaKey && "Meta"].filter(Boolean) as string[];
const parts = (bind: string) => { const l = bind.split("+"); return { key: l.pop()!, mods: l }; };
// Keys that write something: they do nothing while somebody types in Dialog.
const writes = (bind: string) => { const { key, mods } = parts(bind); return !mods.some((m) => m !== "Shift") && !/^(F\d+|Mouse\d|Pause|ScrollLock|Insert|Media.*|Audio.*|(Control|Alt|Shift|Meta)(Left|Right))$/.test(key); };
const typing = (el: Element | null | undefined, key: string) => !!el && (/^(input|textarea|select)$/i.test(el.tagName) || (el as HTMLElement).isContentEditable || ((key === "Space" || key === "Enter") && !!el.closest("button, a, [role=button], summary")));

// ---------- doing it ----------
type Hands = { down: () => void; up?: () => void; when?: () => boolean };
const hands = new Map<Action, Hands>();
export const bindTo = (a: Action, down: () => void, o: Omit<Hands, "down"> = {}) => { hands.set(a, { down, ...o }); };
// Keys of plugins (src/plugins/engine.ts), under names of their own. Dialog's own keys go first.
export type ExtraKey = { bind: string; name: string; down: () => void; up?: () => void };
export const useExtra = create<{ keys: Record<string, ExtraKey> }>(() => ({ keys: {} }));
const extraOn = new Map<string, Set<string>>(), extraLast = new Map<string, { by: string; at: number }>();
function extraPress(id: string, by: "page" | "shell") {
  const k = useExtra.getState().keys[id]; if (!k || deaf) return false; const on = extraOn.get(id); if (on) { on.add(by); return true; }
  const l = extraLast.get(id), now = performance.now(); if (l && l.by !== by && now - l.at < 500) return true; extraOn.set(id, new Set([by])); extraLast.set(id, { by, at: now }); k.down(); return true;
}
function extraRelease(id: string, by?: string) { const on = extraOn.get(id); if (!on) return; if (by) { on.delete(by); if (on.size) return; } extraOn.delete(id); useExtra.getState().keys[id]?.up?.(); }
export const okBind = (b: unknown): b is string => typeof b === "string" && /^((Ctrl|Alt|Shift|Meta)\+){0,3}[A-Z]\w{1,24}$/.test(b);
const held = new Map<Action, Set<string>>(), last = new Map<Action, { by: string; at: number }>();
let deaf = 0;   // > 0 while a new key is being chosen
// The same press can come from the page and from the desktop app: the second one is not a second press.
function press(a: Action, by: "page" | "shell") {
  const h = hands.get(a); if (deaf || !h || (h.when && !h.when())) return false; const on = held.get(a); if (on) { on.add(by); return true; }
  const l = last.get(a), now = performance.now(); if (l && l.by !== by && now - l.at < 500) return true;
  held.set(a, new Set([by])); last.set(a, { by, at: now }); h.down(); return true;
}
function release(a: Action, by?: string) { const on = held.get(a); if (!on) return; if (by) { on.delete(by); if (on.size) return; } held.delete(a); hands.get(a)?.up?.(); }

export function listenKeys(w: Window) {
  const hit = (e: KeyboardEvent | MouseEvent, code: string) => {
    if (deaf || !code) return; const now = heldBy(e), el = e.target as Element, from = el?.nodeType === 1 ? el : null;
    for (const a of ALL) {
      const b = bindOf(a); if (!b) continue; const { key, mods } = parts(b); if (key !== code) continue;
      // To talk, other held keys don't matter: in a game people run, crouch and speak at once.
      if (!modOf(key) && !(mods.every((m) => now.includes(m)) && (a === "talk" || mods.length === now.length))) continue;
      if (writes(b) && typing(from, key)) continue;
      if ("repeat" in e && e.repeat) { if (held.has(a) || !hands.get(a)?.when || hands.get(a)!.when!()) e.preventDefault(); return; }
      if (press(a, "page")) { e.preventDefault(); return; }
    }
    for (const [id, k] of Object.entries(useExtra.getState().keys)) {
      const { key, mods } = parts(k.bind); if (key !== code || (!modOf(key) && !(mods.every((m) => now.includes(m)) && mods.length === now.length)) || (writes(k.bind) && typing(from, key))) continue;
      if ("repeat" in e && e.repeat) return e.preventDefault(); if (extraPress(id, "page")) { e.preventDefault(); return; }
    }
  };
  const off = (code: string) => { for (const a of [...held.keys()]) { const { key, mods } = parts(bindOf(a)); if (key === code || mods.includes(modOf(code))) release(a); } for (const id of [...extraOn.keys()]) { const k = useExtra.getState().keys[id], p = k && parts(k.bind); if (!p || p.key === code || p.mods.includes(modOf(code))) extraRelease(id); } };
  const down = (e: KeyboardEvent) => { if (!e.isComposing) hit(e, e.code); }, up = (e: KeyboardEvent) => off(e.code);
  const mdown = (e: MouseEvent) => hit(e, mouse(e.button)), mup = (e: MouseEvent) => { const m = mouse(e.button); if (!m) return; if (ALL.some((a) => parts(bindOf(a)).key === m)) e.preventDefault(); off(m); };
  const blur = () => { for (const a of [...held.keys()]) release(a, "page"); for (const id of [...extraOn.keys()]) extraRelease(id, "page"); };   // the key's release goes to another program
  w.addEventListener("keydown", down); w.addEventListener("keyup", up); w.addEventListener("mousedown", mdown); w.addEventListener("mouseup", mup); w.addEventListener("blur", blur);
  return () => { w.removeEventListener("keydown", down); w.removeEventListener("keyup", up); w.removeEventListener("mousedown", mdown); w.removeEventListener("mouseup", mup); w.removeEventListener("blur", blur); };
}
listenKeys(window);

// The next key or combination pressed. `show` tells what is held so far; Esc gives up.
export function catchKey(done: (bind: string | null) => void, show: (mods: string[]) => void) {
  deaf++; let alone = ""; const end = (b: string | null) => { stop(); done(b); }, eat = (e: Event) => { e.preventDefault(); e.stopImmediatePropagation(); };
  const down = (e: KeyboardEvent) => {
    eat(e); if (e.repeat || !e.code) return; if (e.code === "Escape" && !heldBy(e).length) return end(null);
    if (modOf(e.code)) { alone = e.code; return show(heldBy(e)); }
    end([...heldBy(e), e.code].join("+"));
  };
  const up = (e: KeyboardEvent) => { eat(e); if (e.code === alone) end(alone); else show(heldBy(e)); };
  const click = (e: MouseEvent) => { const m = mouse(e.button); if (m) { eat(e); end([...heldBy(e), m].join("+")); } else end(null); }, blur = () => end(null);
  const l: [string, any][] = [["keydown", down], ["keyup", up], ["mousedown", click], ["blur", blur]]; for (const [k, f] of l) addEventListener(k, f, true);
  let over = false; const stop = () => { if (over) return; over = true; for (const [k, f] of l) removeEventListener(k, f, true); setTimeout(() => { deaf--; }, 150); };
  return stop;
}

// ---------- names for people ----------
let layout: Map<string, string> | null = null; void (navigator as any).keyboard?.getLayoutMap?.().then((m: Map<string, string>) => { layout = m; }, () => {});
const SIGN: Record<string, string> = { ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", Comma: ",", Period: ".", Slash: "/", Backslash: "\\", Semicolon: ";", Quote: "'", BracketLeft: "[", BracketRight: "]", Minus: "-", Equal: "=", Backquote: "`", Escape: "Esc", PageUp: "PgUp", PageDown: "PgDn", IntlBackslash: "<", NumpadAdd: "Num +", NumpadSubtract: "Num -", NumpadMultiply: "Num *", NumpadDivide: "Num /", NumpadDecimal: "Num .", NumpadEnter: "Num Enter" };
const modName = (m: string) => (MAC ? { Ctrl: "⌃", Alt: "⌥", Shift: "⇧", Meta: "⌘" }[m] : m === "Meta" ? (/Win/.test(navigator.platform) ? "Win" : "Super") : m) || m;
export function keyNames(bind: string, t: (k: "key_space" | "key_mouse" | "key_left" | "key_right", x?: Record<string, string | number>) => string): string[] {
  if (!bind) return []; const { key, mods } = parts(bind), m = MODKEY.exec(key), own = layout?.get(key);
  const k = key === "Space" ? t("key_space") : key.startsWith("Mouse") ? t("key_mouse", { n: key.slice(5) }) : m ? t(m[2] === "Left" ? "key_left" : "key_right", { k: modName(modOf(key)) }) : /^(Key|Digit)/.test(key) ? (own && /^[a-z0-9]$/i.test(own) ? own.toUpperCase() : key.replace(/^(Key|Digit)/, "")) : SIGN[key] || key.replace(/^Numpad/, "Num ");
  return [...MODS.filter((x) => mods.includes(x)).map(modName), k];
}

// ---------- while another program is in front (desktop app from 1.9) ----------
export type KeyState = { on: boolean; wayland?: boolean; portal?: boolean; bound?: boolean; ask?: boolean; failed?: boolean };
type Told = { id: string; bind: string; name: string }[];
export type KeyShell = { set: (l: Told) => void; names: (l: Told) => void; state: () => Promise<KeyState>; allow: () => Promise<KeyState>; on: (f: (id: string, down: boolean) => void) => void };
export const keyShell: KeyShell | null = (window.dialogDesktop as any)?.keys || null;
const wanted = (): Action[] => { const c = useCall.getState(); return ["show", ...(c.ring ? ["answer", "decline"] as const : []), ...(c.phase === "active" ? [...(talkMode() === "open" ? [] : ["talk"] as const), "mic", "deaf", "cam", "leave"] as const : [])]; };
export function shareKeys(name: (a: Action) => string) {
  if (!keyShell) return; let told = "[]";
  const tell = () => { const own = useBinds.getState().own, l = wanted().filter((a) => own[a]).map((id) => ({ id, bind: own[id]!, name: name(id) })).concat(Object.entries(useExtra.getState().keys).map(([id, k]) => ({ id: id as Action, bind: k.bind, name: k.name }))).slice(0, 20), s = JSON.stringify(l); if (s !== told) { told = s; keyShell!.set(l); } };
  keyShell.on((id, down) => { const a = id as Action, x = useExtra.getState().keys[id]; if (x) { if (!down) extraRelease(id, "shell"); else if (!(document.hasFocus() && writes(x.bind) && typing(document.activeElement, parts(x.bind).key))) extraPress(id, "shell"); return; } if (!ALL.includes(a)) return; if (!down) return release(a); const b = bindOf(a); if (document.hasFocus() && writes(b) && typing(document.activeElement, parts(b).key)) return; press(a, "shell"); });
  // All of them once, for the system's own list on Wayland (keys-portal.js).
  const all = () => keyShell!.names([...GROUPS.voice, ...GROUPS.call.filter((a) => a !== "share"), "show" as const].map((id) => ({ id, bind: bindOf(id) === DEF[id] && id === "talk" ? "" : bindOf(id), name: name(id) })));
  all(); useBinds.subscribe(all); useBinds.subscribe(tell); useCall.subscribe(tell); useTalk.subscribe(tell); useExtra.subscribe(tell); tell();
}
