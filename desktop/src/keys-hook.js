"use strict";
// The process that hears keys and mouse buttons for keys.js. It compares each press with the few wanted ones and forgets it.
const { uIOhook, UiohookKey: K } = require("uiohook-napi");

const NAME = new Map(), put = (k, dom) => { if (K[k] !== undefined) NAME.set(K[k], dom); };
for (const k of Object.keys(K)) put(k, /^[A-Z]$/.test(k) ? "Key" + k : /^\d$/.test(k) ? "Digit" + k : k);
for (const [k, dom] of Object.entries({ Ctrl: "ControlLeft", CtrlRight: "ControlRight", Alt: "AltLeft", AltRight: "AltRight", Shift: "ShiftLeft", ShiftRight: "ShiftRight", Meta: "MetaLeft", MetaRight: "MetaRight",
  NumpadEnd: "Numpad1", NumpadArrowDown: "Numpad2", NumpadPageDown: "Numpad3", NumpadArrowLeft: "Numpad4", NumpadArrowRight: "Numpad6", NumpadHome: "Numpad7", NumpadArrowUp: "Numpad8", NumpadPageUp: "Numpad9", NumpadInsert: "Numpad0", NumpadDelete: "NumpadDecimal" })) put(k, dom);
// libuiohook has two numberings for the keys beside the arrows, by system.
for (const [n, dom] of [[0xe047, "Home"], [0xe04f, "End"], [0xe049, "PageUp"], [0xe051, "PageDown"], [0xe052, "Insert"], [0xe053, "Delete"], [0x0e45, "Pause"], [0x0e56, "IntlBackslash"]]) if (!NAME.has(n)) NAME.set(n, dom);

const MODKEY = /^(Control|Alt|Shift|Meta)(Left|Right)$/, modOf = (code) => (MODKEY.exec(code) || [])[1]?.replace("Control", "Ctrl") || "";
let wanted = [];
const mods = new Set(), on = new Set(), send = (id, down) => process.parentPort.postMessage({ id, down });
function press(code) {
  const m = modOf(code); if (m) mods.add(code); const now = new Set([...mods].map(modOf));
  for (const k of wanted) {
    if (k.key !== code || on.has(k.id)) continue;
    // To talk, other held keys don't matter: people run and crouch while they speak.
    if (!modOf(k.key) && !(k.mods.every((x) => now.has(x)) && (k.id === "talk" || k.mods.length === now.size))) continue;
    on.add(k.id); send(k.id, true);
  }
}
function lift(code) { mods.delete(code); for (const k of wanted) if (on.has(k.id) && (k.key === code || k.mods.includes(modOf(code)))) { on.delete(k.id); send(k.id, false); } }
uIOhook.on("keydown", (e) => { const c = NAME.get(e.keycode); if (c) press(c); }); uIOhook.on("keyup", (e) => { const c = NAME.get(e.keycode); if (c) lift(c); });
uIOhook.on("mousedown", (e) => { if (e.button > 2) press("Mouse" + e.button); }); uIOhook.on("mouseup", (e) => { if (e.button > 2) lift("Mouse" + e.button); });
let going = false;
process.parentPort.on("message", ({ data }) => {
  wanted = data.map((k) => { const l = k.bind.split("+"); return { id: k.id, key: l.pop(), mods: l }; }); for (const id of [...on]) if (!wanted.some((k) => k.id === id)) on.delete(id);
  if (!going) { going = true; try { uIOhook.start(); } catch (e) { process.parentPort.postMessage({ bad: String(e.message) }); } }
});
