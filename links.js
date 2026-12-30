// Every address inside Dialog, in one place. The server builds links and the server resolves
// them; clients only ever follow what they are given.
//
//   canonical   /go/dm/<login>          a direct chat           ?m=<id> jumps to a message
//               /go/g/<id>              a group or channel      ?m=<id>
//               /go/s/<id>/<id>         a channel of a server   ?m=<id>
//               /go/s/<id>              a server's own page
//               /go/dm/<login>/call     join / answer the call  (also /go/g/<id>/call)
//               /go/people[/requests]   friends, requests
//               /go/alerts              the notification list
//               /go/plugins[/<id>]      the plugin workshop, one plugin, or /mine
//               /go/downloads           files saved on this device
//               /go/settings[/<tab>]
//               /go/admin[/<tab>]       admins only; the pages behind it check again
//               /go/n/<id>              a stored notification: marks it read, then redirects
//
// /go/… is what notifications, pushes and copied links carry. It redirects to whichever client
// the person uses: the app (/app/…, same tail) or the old design (/app?room=…).
// Pure functions only — access is always checked by the caller (see v2.js).

export const LOGIN_RE = /^[a-z0-9_]{3,24}$/;
const GROUP_RE = /^\d{1,18}$/;
export const SETTINGS_TABS = ["general", "feedback", "profile", "medals", "account", "look", "sound", "notifications", "privacy", "devices", "plugins"];
export const ADMIN_TABS = ["reports", "feedback", "users", "medals", "plugins", "system"];

export const dmRoom = (a, b) => "@dm:" + [a, b].sort().join("~");
export const groupRoom = (id) => "@grp:" + id;
export const channelRoom = (server, id) => `@ch:${server}.${id}`;

// Strict room-key parser: { kind:"dm", a, b } | { kind:"group", id } | { kind:"server", server, id } | null. A DM key must be
// in canonical (sorted) order, otherwise "@dm:b~a" would be a second, parallel conversation.
export function parseRoom(room) {
  if (typeof room !== "string" || room.length > 64) return null;
  if (room.startsWith("@dm:")) {
    const p = room.slice(4).split("~");
    if (p.length !== 2 || !LOGIN_RE.test(p[0]) || !LOGIN_RE.test(p[1])) return null;
    if (dmRoom(p[0], p[1]) !== room) return null;
    return { kind: "dm", a: p[0], b: p[1] };
  }
  if (room.startsWith("@grp:")) return GROUP_RE.test(room.slice(5)) ? { kind: "group", id: room.slice(5) } : null;
  if (room.startsWith("@ch:")) { const m = /^@ch:([1-9]\d{0,17})\.([1-9]\d{0,17})$/.exec(room); return m ? { kind: "server", server: m[1], id: m[2] } : null; }
  return null;
}
export function partnerOf(room, me) {
  const r = parseRoom(room);
  if (!r || r.kind !== "dm" || (r.a !== me && r.b !== me)) return null;
  return r.a === me ? r.b : r.a;
}

// room → canonical link, as seen by `viewer` (a DM's address is the other person).
export function linkTo(room, viewer, { msg, call } = {}) {
  const r = parseRoom(room); if (!r) return "/go/";
  const base = r.kind === "dm" ? "/go/dm/" + partnerOf(room, viewer) : r.kind === "server" ? `/go/s/${r.server}/${r.id}` : "/go/g/" + r.id;
  return base + (call ? "/call" : "") + (Number(msg) > 0 ? "?m=" + Number(msg) : "");
}

// Any in-app path ("/go/…", "/app/…", or "/beta/…" from before it was official) → what it points at, for `viewer`. null = no such page.
export function parseLink(path, viewer) {
  let u; try { u = new URL(String(path || ""), "https://x.invalid"); } catch { return null; }
  if (u.host !== "x.invalid") return null;                     // absolute links elsewhere are not ours
  const seg = u.pathname.split("/").filter(Boolean);
  if (!["go", "app", "beta"].includes(seg[0])) return null;
  const [kind, id, sub, extra] = seg.slice(1);
  const msg = Number(u.searchParams.get("m")) || 0;
  if (!kind) return { kind: "home" };
  if (extra) return null;
  if (kind === "dm" && LOGIN_RE.test(id || "") && (!sub || sub === "call"))
    return { kind: "dm", login: id, room: viewer ? dmRoom(viewer, id) : null, msg, call: sub === "call" };
  if (kind === "g" && GROUP_RE.test(id || "") && (!sub || sub === "call"))
    return { kind: "group", id, room: groupRoom(id), msg, call: sub === "call" };
  if (kind === "s" && !sub && /^[1-9]\d{0,17}$/.test(id || "")) return { kind: "home-of", server: id };
  if (kind === "s" && parseRoom(channelRoom(id, sub))) return { kind: "server", server: id, id: sub, room: channelRoom(id, sub), msg, call: false };
  if (kind === "people" && !sub && (!id || id === "requests")) return { kind: "people", tab: id || "" };
  if (kind === "alerts" && !id) return { kind: "alerts" };
  if (kind === "plugins" && !sub && (!id || /^(mine|installed|create|[1-9]\d{0,9})$/.test(id))) return { kind: "plugins", tab: id || "" };
  if (kind === "downloads" && !id) return { kind: "downloads" };
  if (kind === "settings" && !sub && (!id || SETTINGS_TABS.includes(id))) return { kind: "settings", tab: id || "" };
  if (kind === "admin" && !sub && (!id || ADMIN_TABS.includes(id))) return { kind: "admin", tab: id || "" };
  return null;
}

// parsed link → a URL in a concrete client.
export function toNew(t) {
  if (!t) return "/app";
  const q = t.msg ? "?m=" + t.msg : "";
  switch (t.kind) {
    case "dm": return "/app/dm/" + t.login + (t.call ? "/call" : "") + q;
    case "group": return "/app/g/" + t.id + (t.call ? "/call" : "") + q;
    case "server": return `/app/s/${t.server}/${t.id}` + q;
    case "home-of": return "/app/s/" + t.server;
    case "people": return "/app/people" + (t.tab ? "/" + t.tab : "");
    case "alerts": return "/app/alerts";
    case "downloads": return "/app/downloads";
    case "plugins": return "/app/plugins" + (t.tab ? "/" + t.tab : "");
    case "admin": return "/app/admin" + (t.tab ? "/" + t.tab : "");
    case "settings": return "/app/settings" + (t.tab ? "/" + t.tab : "");
    default: return "/app";
  }
}
export function toClassic(t) {
  if (t && t.room && t.kind !== "server") return "/app?room=" + encodeURIComponent(t.room) + (t.call ? "&autojoin=1" : "");
  return "/app";
}
