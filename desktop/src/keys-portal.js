"use strict";
// Wayland: org.freedesktop.portal.GlobalShortcuts. The system asks the person which keys to pass on, in a window of its own,
// and afterwards says when one goes down or up. Only started by a press in Settings, or again on the next start once that worked.
let dbus = null; try { dbus = require("@jellybrick/dbus-next"); } catch { /* not on this system */ }
const NAME = "org.freedesktop.portal.Desktop", PATH = "/org/freedesktop/portal/desktop", IFACE = "org.freedesktop.portal.GlobalShortcuts";
let bus = null, session = "", hears = null, n = 0, known;

const KEYS = { Space: "space", Comma: "comma", Period: "period", Slash: "slash", Backslash: "backslash", Semicolon: "semicolon", Quote: "apostrophe", BracketLeft: "bracketleft", BracketRight: "bracketright", Minus: "minus", Equal: "equal", Backquote: "grave", ArrowUp: "Up", ArrowDown: "Down", ArrowLeft: "Left", ArrowRight: "Right", PageUp: "Prior", PageDown: "Next", Enter: "Return", Backspace: "BackSpace" };
// "Ctrl+Shift+KeyM" → "CTRL+SHIFT+m". A mouse button or a lone modifier can't be suggested: the person sets it in the system's window.
function trigger(bind) {
  const l = bind.split("+"), k = l.pop(), key = KEYS[k] || (/^Key[A-Z]$/.test(k) ? k[3].toLowerCase() : /^Digit\d$/.test(k) ? k[5] : /^Numpad\d$/.test(k) ? "KP_" + k[6] : /^(F\d+|Tab|Home|End|Insert|Delete|Pause)$/.test(k) ? k : "");
  return key && [...l.map((m) => ({ Ctrl: "CTRL", Alt: "ALT", Shift: "SHIFT", Meta: "LOGO" }[m])), key].join("+");
}
function connect() { if (!bus) { bus = dbus.sessionBus(); bus.on("error", () => { bus = null; session = ""; known = undefined; }); bus.on("message", (m) => { if (m.interface === IFACE && m.path === PATH && m.body[0] === session && (m.member === "Activated" || m.member === "Deactivated")) hears?.(String(m.body[1]), m.member === "Activated", "portal"); }); } return bus; }
const call = async (o) => connect().call(new dbus.Message({ destination: NAME, path: PATH, ...o }));
async function there() {
  if (!dbus) return false; if (known !== undefined) return known;
  try { const late = new Promise((r) => setTimeout(() => r(null), 2000)), r = await Promise.race([call({ interface: "org.freedesktop.DBus.Properties", member: "Get", signature: "ss", body: [IFACE, "version"] }), late]); known = !!r && Number(r.body[0].value) >= 1; } catch { known = false; }
  return known;
}
// A request answers later, by a signal on a path that is known beforehand.
async function ask(member, signature, body) {
  const b = connect(), token = "dialog" + process.pid + "_" + ++n, at = `/org/freedesktop/portal/desktop/request/${b.name.slice(1).replace(/\./g, "_")}/${token}`, rule = `type='signal',interface='org.freedesktop.portal.Request',member='Response',path='${at}'`;
  const daemon = (what) => b.call(new dbus.Message({ destination: "org.freedesktop.DBus", path: "/org/freedesktop/DBus", interface: "org.freedesktop.DBus", member: what, signature: "s", body: [rule] })).catch(() => {});
  let got; const answer = new Promise((ok) => { got = (m) => { if (m.path === at && m.member === "Response") ok(m.body); }; b.on("message", got); }); await daemon("AddMatch");
  try {
    body[body.length - 1].handle_token = new dbus.Variant("s", token); await call({ interface: IFACE, member, signature, body });
    const [code, res] = await answer; if (code) throw new Error(member + " refused " + code); return res;
  } finally { b.removeListener("message", got); void daemon("RemoveMatch"); }
}
async function bind(list, tell) {
  if (!dbus || !(await there())) return false; hears = tell; const b = connect(), V = (v) => new dbus.Variant("s", v);
  if (session) { const old = session; session = ""; await call({ path: old, interface: "org.freedesktop.portal.Session", member: "Close" }).catch(() => {}); }
  await call({ interface: "org.freedesktop.host.portal.Registry", member: "Register", signature: "sa{sv}", body: ["dialog-desktop", {}] }).catch(() => {});   // newer systems want to know who asks
  for (const m of ["Activated", "Deactivated"]) await b.call(new dbus.Message({ destination: "org.freedesktop.DBus", path: "/org/freedesktop/DBus", interface: "org.freedesktop.DBus", member: "AddMatch", signature: "s", body: [`type='signal',interface='${IFACE}',member='${m}'`] }));
  const made = await ask("CreateSession", "a{sv}", [{ session_handle_token: V("dialog" + process.pid + "s" + ++n) }]), s = made.session_handle.value;
  await ask("BindShortcuts", "oa(sa{sv})sa{sv}", [s, list.map((k) => { const p = trigger(k.bind); return [k.id, { description: V(k.name), ...(p && { preferred_trigger: V(p) }) }]; }), "", {}]);
  session = s; return true;
}
module.exports = { there, bind, bound: () => !!session, trigger };
