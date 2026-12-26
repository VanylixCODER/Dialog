// End-to-end check of the /beta API and the rules it relies on. Needs a server on a THROWAWAY DB:
//   DOTENV_CONFIG_PATH=<test.env> node server.js   then   BASE_URL=https://localhost:3999 node beta/test/api.mjs
// It creates users t_<run>a…d on every run. Exits 1 if anything fails.
import { io } from "socket.io-client";
import crypto from "crypto";
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
process.removeAllListeners("warning"); process.on("warning", () => {});
const BASE = process.env.BASE_URL || "https://localhost:3999";
if (!/localhost|127\.0\.0\.1/.test(BASE)) { console.error("Refusing to run against", BASE); process.exit(2); }
const run = Date.now().toString(36).slice(-5);
let pass = 0, fail = 0;
const check = (name, ok, info) => { ok ? pass++ : fail++; console.log((ok ? "  ok   " : "  FAIL ") + name + (ok || info === undefined ? "" : "  → " + JSON.stringify(info).slice(0, 300))); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function user(tag) {
  const login = "t_" + run + tag;
  const r = await fetch(BASE + "/api/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ login, name: "User " + tag.toUpperCase(), password: "secret12", email: login + "@example.invalid" }) });
  const j = await r.json(); if (!j.token) throw new Error("register " + JSON.stringify(j));
  const u = { login, token: j.token, ev: [] };
  u.api = async (path, body, method) => {
    const res = await fetch(BASE + path, { method: method || (body ? "POST" : "GET"), redirect: "manual", headers: { Authorization: "Bearer " + u.token, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    let data = null; try { data = await res.json(); } catch {}
    return { status: res.status, data, to: res.headers.get("location"), res };
  };
  u.connect = async () => {
    const s = u.sock = io(BASE, { transports: ["websocket"], rejectUnauthorized: false, forceNew: true });
    s.onAny((e, d) => u.ev.push([e, d]));
    await new Promise((r) => s.on("connect", r));
    await new Promise((r) => s.emit("identify", { token: u.token }, r));
  };
  u.emit = (e, d) => new Promise((r) => { const t = setTimeout(() => r({ timeout: true }), 4000); u.sock.emit(e, d, (x) => { clearTimeout(t); r(x); }); });
  u.join = (room) => u.emit("join", { room, token: u.token, light: true });
  u.got = (e, f = () => true) => u.ev.filter(([n, d]) => n === e && f(d)).map(([, d]) => d);
  u.clear = () => { u.ev.length = 0; };
  u.send = (room, x, localId = crypto.randomUUID()) => u.emit("send", { room, localId, ...x });
  // The flood limit is per connection, so a new one starts clean (instead of waiting it out).
  u.fresh = async (room) => { u.sock.disconnect(); await u.connect(); if (room) await u.join(room); };
  await u.connect();
  return u;
}
const dm = (a, b) => "@dm:" + [a.login, b.login].sort().join("~");
const up = async (u, bytes, q) => { const r = await fetch(BASE + "/api/v2/upload?" + new URLSearchParams(q), { method: "POST", headers: { Authorization: "Bearer " + u.token, "Content-Type": "application/octet-stream" }, body: bytes }); return { status: r.status, data: await r.json() }; };

const [a, b, c, d] = [await user("a"), await user("b"), await user("c"), await user("d")];
const AB = dm(a, b);

console.log("friends and first contact");
check("non-friend can't post", (await a.send(AB, { text: "hi" })).error === "not_friends");
check("…and is not sending a request behind your back", (await b.api("/api/v2/boot")).data.people.incoming.length === 0);
check("accepting a request nobody sent is refused", (await a.api("/api/friend", { target: b.login, action: "accept" })).status === 404);
await a.api("/api/friend", { target: b.login, action: "request" });
await a.api("/api/friend", { target: b.login, action: "request" });
await wait(200);
let n = (await b.api("/api/v2/notifs")).data;
check("friend request stored once, with a link", n.unread === 1 && n.items[0].kind === "friend" && n.items[0].link === "/go/people/requests", n);
check("…and shown live", b.got("notif").length === 1);
await b.api("/api/friend", { target: a.login, action: "accept" }); await wait(150);
check("accepting clears the request alert", (await b.api("/api/v2/notifs")).data.unread === 0);
check("the asker gets a link to the chat", (await a.api("/api/v2/notifs")).data.items[0]?.link === "/go/dm/" + b.login);

console.log("messages");
b.sock.disconnect(); await wait(200);
const lid = crypto.randomUUID();
let r = await a.send(AB, { text: "first <b>hello</b>" }, lid);
check("message is stored and answered", r.ok && r.msg.id > 0 && r.msg.room === AB, r);
const again = await a.send(AB, { text: "first <b>hello</b>" }, lid);
check("repeating it after a reconnect doesn't duplicate", again.ok && again.msg.id === r.msg.id, again);
let boot = (await b.api("/api/v2/boot")).data;
check("first message to someone offline is in their list, unread", boot.chats.length === 1 && boot.chats[0].unread === 1 && boot.chats[0].link === "/beta/dm/" + a.login, boot.chats);
await b.connect();
let o = (await b.api("/api/v2/open?path=" + encodeURIComponent("/beta/dm/" + a.login))).data;
check("opening by link gives history and rights", o.room === AB && o.msgs.length === 1 && o.can.post && o.can.call, o);
b.clear(); await b.join(AB); b.sock.emit("read", { room: AB, id: 9e15 }); await wait(250);
check("read cursor can't pass the last message", b.got("read")[0]?.id === r.msg.id, b.got("read"));
check("unread is gone", (await b.api("/api/v2/boot")).data.chats[0].unread === 0);
check("wrong room is refused", (await c.send(AB, { text: "x" })).error === "no_access");
check("non-canonical room is refused", (await a.join("@dm:" + [a.login, b.login].sort().reverse().join("~"))).error === "no_access");
check("made-up room is refused", (await a.join("lobby")).error === "no_access");
check("empty message is refused", (await a.send(AB, { text: "   " })).error === "empty");
check("long message is refused, not cut", (await a.send(AB, { text: "x".repeat(4001) })).error === "too_long");
await a.fresh();
const flood = await Promise.all(Array.from({ length: 12 }, (_, i) => a.send(AB, { text: "f" + i })));
check("flood is limited and says so", flood.filter((x) => x.error === "flood").length === 4, flood.map((x) => x.error || "ok"));
await a.fresh();

console.log("files");
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");
let f = await up(a, png, { name: "dot.png", type: "image/png" });
check("image upload", f.status === 200 && f.data.type === "image" && f.data.size === png.length, f);
b.clear(); r = await a.send(AB, { upload: f.data.id, text: "caption" }); await wait(100);
check("image message reaches the other side with its caption", r.ok && b.got("message")[0]?.media === f.data.media && b.got("message")[0]?.text === "caption" && b.got("message")[0]?.mediaSize === png.length, b.got("message"));
check("someone else's upload can't be attached", (await b.send(AB, { upload: f.data.id })).error === "upload_gone");
const big = crypto.randomBytes(30 * 1024 * 1024);
f = await up(a, big, { name: "big.bin", type: "application/zip" });
const back = Buffer.from(await (await fetch(BASE + f.data.media)).arrayBuffer());
check("30 MB file comes back byte for byte", back.equals(big), f);
f = await up(a, Buffer.from("<script>alert(1)</script>"), { name: "x.html", type: "text/html" });
const h = await fetch(BASE + f.data.media);
check("html is a plain download", f.data.type === "file" && h.headers.get("content-type").includes("octet-stream") && h.headers.get("content-disposition") === "attachment");
check("empty file is refused", (await up(a, Buffer.alloc(0), { name: "e", type: "image/png" })).data.error === "empty");
f = await up(a, Buffer.from("OggS-test"), { name: "rec", type: "audio/webm;codecs=opus", voice: 1 });
r = await a.send(AB, { upload: f.data.id });
check("voice note", r.ok && r.msg.type === "audio" && r.msg.mediaName === "voice", r);
check("gif only from giphy", (await a.send(AB, { gif: "https://evil.example/x.gif" })).error === "bad_media" && (await a.send(AB, { gif: "https://media1.giphy.com/media/x/giphy.gif" })).ok);
await a.fresh();

console.log("forward, edit, delete, react");
const secret = await b.send(AB, { text: "between us" });
check("forwarding a message you can't read is refused", (await c.send(dm(c, a), { forwardOf: secret.msg.id })).error);
r = await a.send(AB, { forwardOf: secret.msg.id });
check("forward takes text and author from the database", r.ok && r.msg.text === "between us" && r.msg.fwdFrom === b.login, r);
a.sock.emit("message", { type: "text", text: "forged", fwdFrom: "admin", fwdName: "Admin", localId: "z1" }); await wait(200);
await a.join(AB); a.sock.emit("message", { type: "call_missed", text: "forged", fwdFrom: "admin", fwdName: "Admin", localId: "z2" }); await wait(200);
const forged = b.got("message", (m) => m.text === "forged");
check("classic clients can't forge an author or a system line", forged.length === 1 && !forged[0].fwdFrom && forged[0].type === "text", forged);
b.sock.emit("msg-edit", { id: r.msg.id, text: "hacked" }); b.sock.emit("msg-delete", { id: r.msg.id }); await wait(200);
check("only the author edits or deletes", !b.got("msg-edited").length && !b.got("msg-deleted").length);
a.sock.emit("msg-react", { id: r.msg.id, emoji: "🔥" }); await wait(150);
check("reaction", b.got("msg-reaction")[0]?.reactions["🔥"]?.[0] === a.login);
check("starring a message from a chat you're not in is refused", (await c.api("/api/fav-message", { id: secret.msg.id, room: dm(c, a), on: true })).status === 404);

console.log("groups");
const g = (await a.api("/api/groups", { name: "Team" })).data.id, G = "@grp:" + g;
check("outsider can't tell the group exists", (await c.api("/api/v2/open?path=/beta/g/" + g)).status === 404 && (await c.api("/api/groups/" + g)).status === 404);
await a.api(`/api/groups/${g}/members`, { add: [b.login, c.login] });
await wait(200);
const inv = (await c.api("/api/v2/boot")).data;
check("invitation arrives as an alert with a link", inv.alerts === 1 && inv.people.invites.length === 1, inv.people);
for (const u of [b, c]) { const i = (await u.api("/api/v2/boot")).data.people.invites[0]; await u.api(`/api/group-invites/${i.id}/accept`, {}); }
c.clear(); r = await a.send(G, { text: "hey @" + c.login }); await wait(200);
const men = c.got("notif")[0];
check("mention is an alert that links to the message", men?.kind === "mention" && men.link === `/go/g/${g}?m=${r.msg.id}`, men);
let go = await c.api(`/go/n/${men?.id}`);
check("/go/n opens the classic app by default", go.status === 302 && go.to === "/app?room=" + encodeURIComponent(G), go.to);
const viaBeta = await fetch(BASE + men.link, { redirect: "manual", headers: { Authorization: "Bearer " + c.token, Cookie: "dlg_ui=beta" } });
check("…and the beta for people who chose it", viaBeta.headers.get("location") === `/beta/g/${g}?m=${r.msg.id}`, viaBeta.headers.get("location"));
check("following it marked it read", (await c.api("/api/v2/notifs")).data.unread === 0, (await c.api("/api/v2/notifs")).data);
check("someone else's notification leads nowhere", (await b.api(`/api/v2/resolve?path=/go/n/${men.id}`)).data.path === "/beta/alerts");
check("signed out, a link asks you to sign in and remembers where", (await fetch(BASE + men.link, { redirect: "manual", headers: { Cookie: "dlg_ui=beta" } })).headers.get("location").startsWith("/beta/login?next=%2Fgo%2Fg"));
await c.join(G); c.clear();
await a.api(`/api/groups/${g}/members`, { remove: c.login }); await wait(200);
await a.send(G, { text: "after removal" }); await wait(200);
check("a removed member stops receiving at once", c.got("room-closed").length === 1 && !c.got("message", (m) => m.text === "after removal").length, c.ev.map((x) => x[0]));
c.sock.emit("message", { type: "text", text: "still here?" }); await wait(200);
check("…and can't write", !a.got("message", (m) => m.text === "still here?").length);
const ch = (await a.api("/api/groups", { name: "News", channel: true, members: b.login })).data.id;
check("only the owner posts in a channel", (await b.send("@grp:" + ch, { text: "x" })).error === "channel" && (await a.send("@grp:" + ch, { text: "x" })).ok);

console.log("calls");
await wait(300); a.clear(); b.clear();
d.sock.emit("call-join", { room: dm(d, a), title: "x" }); await wait(250);
check("a stranger can't ring you", !a.got("call-ring").length && d.got("call-refused").length === 1);
a.sock.emit("call-join", { room: AB, title: "x" }); await wait(250);
check("ring carries the caller and a link", b.got("call-ring")[0]?.fromLogin === a.login && b.got("call-ring")[0]?.link === `/go/dm/${a.login}/call`, b.got("call-ring"));
check("the call link is live while it rings", (await b.api(`/api/v2/resolve?path=/go/dm/${a.login}/call`)).data.path === `/beta/dm/${a.login}/call`);
a.sock.emit("call-leave"); await wait(300);
check("missed call becomes an alert", b.got("notif", (x) => x.kind === "call").length === 1, b.got("notif"));
check("a stale call link just opens the chat", (await b.api(`/api/v2/resolve?path=/go/dm/${a.login}/call`)).data.path === `/beta/dm/${a.login}`);
a.sock.emit("call-join", { room: AB }); await wait(100); b.sock.emit("call-join", { room: AB }); await wait(200);
b.clear(); a.sock.emit("rtc-signal", { to: b.login, data: { mic: false } }); c.sock.emit("rtc-signal", { to: b.login, data: { mic: true } }); await wait(150);
check("signalling only between people in the call", b.got("rtc-signal").length === 1 && b.got("rtc-signal")[0].from === a.login);
a.sock.emit("call-leave"); b.sock.emit("call-leave"); await wait(200);

console.log("blocking, sessions, images");
await b.api("/api/relations", { target: a.login, action: "block" });
check("blocked: can't write", (await a.send(AB, { text: "x" })).error === "unavailable");
b.clear(); a.sock.emit("call-join", { room: AB }); await wait(200); check("blocked: can't ring", !b.got("call-ring").length);
check("script as an avatar is refused", (await a.api("/api/profile", { avatar: "data:text/html;base64,PHNjcmlwdD4=" })).status === 400);
check("real avatar is accepted", (await a.api("/api/profile", { avatar: "data:image/png;base64," + png.toString("base64") })).status === 200 && (await fetch(BASE + "/api/avatar/" + a.login)).headers.get("content-type").startsWith("image/png"));
const second = await (await fetch(BASE + "/api/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ login: c.login, password: "secret12" }) })).json();
c.clear(); const list = (await (await fetch(BASE + "/api/sessions", { headers: { Authorization: "Bearer " + second.token } })).json()).sessions;
await fetch(BASE + "/api/sessions/revoke", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + second.token }, body: JSON.stringify({ id: list.find((s) => !s.current).id }) }); await wait(300);
check("signing a device out closes its live connection", !c.sock.connected);
check("export works", (await a.api("/api/export")).status === 200);
check("push address inside our network is refused", (await a.api("/api/push/subscribe", { endpoint: "https://127.0.0.1/x", keys: {} })).status === 400);

console.log("accounts in one browser");
const jar = {}, web = async (path, body) => { const r = await fetch(BASE + path, { method: body ? "POST" : "GET", headers: { "Content-Type": "application/json", Origin: BASE, "X-Forwarded-For": "10.9." + (Date.now() >> 8 & 255) + "." + (process.pid % 250), Cookie: Object.entries(jar).map((x) => x.join("=")).join("; ") }, body: body && JSON.stringify(body) }); for (const k of r.headers.getSetCookie()) { const [, n, v] = /^([^=]+)=([^;]*)/.exec(k); if (v) jar[n] = v; else delete jar[n]; } return r.json(); };
const names = [...Array(6)].map((_, i) => "m" + i + "_" + Date.now().toString(36)), signUp = (l) => web("/api/register", { login: l, name: l, password: "secret12", email: l + "@example.invalid" });
for (const l of names.slice(0, 5)) await signUp(l);
let accs = await web("/api/session/accounts"); check("five accounts fit, the newest is active", accs.accounts.length === 5 && accs.accounts[0].login === names[4], accs);
check("a sixth is refused", (await signUp(names[5])).error === "too_many_accounts");
check("…also by signing in", (await web("/api/login", { login: a.login, password: "secret12" })).error === "too_many_accounts" && !jar["dlg_sess_" + a.login]);
check("signing in again to one of the five is fine", !!(await web("/api/login", { login: names[1], password: "secret12" })).token);
await web("/api/session/signout", { login: names[0] }); check("signing out of one makes room", !!(await signUp(names[5])).token);
check("no list without a session", !(await (await fetch(BASE + "/api/session/accounts")).json()).accounts.length);

console.log(`\n${pass} passed, ${fail} failed`);
for (const u of [a, b, c, d]) u.sock.disconnect();
process.exit(fail ? 1 : 0);
