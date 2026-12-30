// End-to-end check of the /app API and the rules it relies on. Needs a server on a THROWAWAY DB:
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
  const r = await fetch(BASE + "/api/register", { method: "POST", headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.8." + (Date.now() >> 8 & 255) + "." + (Date.now() & 255) }, body: JSON.stringify({ login, name: "User " + tag.toUpperCase(), password: "secret12", email: login + "@example.invalid" }) });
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
check("first message to someone offline is in their list, unread", boot.chats.length === 1 && boot.chats[0].unread === 1 && boot.chats[0].link === "/app/dm/" + a.login, boot.chats);
await b.connect();
let o = (await b.api("/api/v2/open?path=" + encodeURIComponent("/app/dm/" + a.login))).data;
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

console.log("media by link");
{
  const pull = (url) => a.api("/api/v2/fetch-media", { url }), no = []; for (const u of ["http://127.0.0.1:3999/x.gif", "http://localhost/x.gif", "http://169.254.169.254/latest/meta-data/x.png", "http://[::1]/a.png", "file:///etc/passwd.png", "https://example.com/", "https://user:pw@example.com/a.gif", "http://10.0.0.1/a.gif"]) { const x = await pull(u); if (x.status !== 400 && x.status !== 415) no.push([u, x.status]); }
  check("inner addresses, files and plain pages are refused", !no.length, no);
  const gif = await pull("https://upload.wikimedia.org/wikipedia/commons/2/2c/Rotating_earth_%28large%29.gif");
  if (gif.data?.error) console.log("  skip  the outside picture can't be reached:", gif.data.error); else {
    check("a GIF by link becomes ours", gif.data.type === "gif" && /^\/uploads\/[0-9a-f]{64}\.gif$/.test(gif.data.media) && gif.data.size > 1000, gif.data);
    const s = await a.send(dm(a, b), { upload: gif.data.id }); check("…and is sent like any upload", s.ok && s.msg.type === "gif" && s.msg.media === gif.data.media, s); }
  check("a page that calls itself a picture", (await pull("https://en.wikipedia.org/wiki/File:Example.jpg")).data.error === "not_media");
}

console.log("groups");
const g = (await a.api("/api/groups", { name: "Team" })).data.id, G = "@grp:" + g;
check("outsider can't tell the group exists", (await c.api("/api/v2/open?path=/app/g/" + g)).status === 404 && (await c.api("/api/groups/" + g)).status === 404);
await a.api(`/api/groups/${g}/members`, { add: [b.login, c.login] });
await wait(200);
const inv = (await c.api("/api/v2/boot")).data;
check("a stranger's invitation arrives as an alert with a link", inv.alerts === 1 && inv.people.invites.length === 1, inv.people);
{
  const bb = (await b.api("/api/v2/boot")).data; check("a friend's group is entered by itself", bb.chats.some((x) => x.room === G) && !bb.people.invites.length && b.got("notif", (n) => n.link === "/go/g/" + g).length === 1, bb.people);
  await b.api("/api/prefs", { groupAuto: false }); const g2 = (await a.api("/api/groups", { name: "Asked", members: b.login })).data.id, b2 = (await b.api("/api/v2/boot")).data;
  check("…unless switched off: then it asks", b2.prefs.groupAuto === false && b2.people.invites.length === 1 && !b2.chats.some((x) => x.room === "@grp:" + g2), b2.people.invites); await b.api("/api/prefs", { groupAuto: true }); await b.api(`/api/group-invites/${b2.people.invites[0]?.id}/decline`, {}); await a.api("/api/groups/" + g2, undefined, "DELETE");
}
for (const u of [c]) { const i = (await u.api("/api/v2/boot")).data.people.invites[0]; await u.api(`/api/group-invites/${i.id}/accept`, {}); }
c.clear(); r = await a.send(G, { text: "hey @" + c.login }); await wait(200);
const men = c.got("notif")[0];
check("mention is an alert that links to the message", men?.kind === "mention" && men.link === `/go/g/${g}?m=${r.msg.id}`, men);
let go = await c.api(`/go/n/${men?.id}`);
check("/go/n opens the chat in the app", go.status === 302 && go.to === `/app/g/${g}?m=${r.msg.id}`, go.to);
const viaOld = await fetch(BASE + men.link, { redirect: "manual", headers: { Authorization: "Bearer " + c.token, Cookie: "dlg_ui=classic" } });
check("…and in the old design for people who chose it", viaOld.headers.get("location") === "/app?room=" + encodeURIComponent(G), viaOld.headers.get("location"));
{
  const at = async (path, ui, tk = c.token) => { const x = await fetch(BASE + path, { redirect: "manual", headers: { Cookie: ui ? "dlg_ui=" + ui : "x=1", ...(tk ? { Authorization: "Bearer " + tk } : {}) } }); return x.status === 200 ? ((await x.text()).includes('id="root"') ? "new" : "old") : x.headers.get("location"); };
  const want = [["/app", , "new"], ["/app/g/1", , "new"], ["/app/login", , "new"], ["/app", "beta", "new"], ["/login?invite=abc", , "/app/login?invite=abc"], ["/register", , "/app/signup"], ["/en/@anna", , "/app/dm/anna"], ["/ru/group/12", , "/app/g/12"], ["/beta/dm/anna?m=3", , "/app/dm/anna?m=3"], ["/beta", , "/app"], [`/app?room=${encodeURIComponent(G)}&autojoin=1`, , `/go/g/${g}/call`],
    ["/app", "classic", "old"], ["/login", "classic", "old"], ["/en/@anna", "classic", "old"], ["/app/g/12", "classic", "/go/g/12"], ["/app/login?invite=abc", "classic", "/login?invite=abc"]];
  const bad = []; for (const [p, ui, x] of want) { const y = await at(p, ui); if (y !== x) bad.push([p, ui, y]); } check("every address leads to the right design", !bad.length, bad);
  const set = (body) => fetch(BASE + "/api/v2/ui", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + c.token }, body: JSON.stringify(body) }).then((x) => x.headers.get("set-cookie") || "");
  check("choosing a design is remembered, choosing the new one forgets it", (await set({ classic: true })).startsWith("dlg_ui=classic;") && /^dlg_ui=;.*Max-Age=0/.test(await set({ classic: false })));
  check("the help page and its answers are there", (await fetch(BASE + "/help")).ok && (await (await fetch(BASE + "/help.json")).json()).start.length > 0 && !!(await (await fetch(BASE + "/locales/help/pt-BR.json")).json()).q.friends);
}
check("following it marked it read", (await c.api("/api/v2/notifs")).data.unread === 0, (await c.api("/api/v2/notifs")).data);
check("someone else's notification leads nowhere", (await b.api(`/api/v2/resolve?path=/go/n/${men.id}`)).data.path === "/app/alerts");
console.log("alerts: delete, turn off");
{
  const list = async () => (await c.api("/api/v2/notifs")).data, had = (await list()).items; c.clear();
  check("there is something to delete", had.length > 0);
  await b.api("/api/v2/notifs/" + had[0].id, undefined, "DELETE"); check("nobody else can delete it", (await list()).items.length === had.length);
  await c.api("/api/v2/notifs/" + had[0].id, undefined, "DELETE"); check("one is gone, the rest stays", (await list()).items.length === had.length - 1 && !(await list()).items.some((n) => n.id === had[0].id));
  await wait(150); check("other devices hear it", c.got("notif-gone", (x) => x.id === had[0].id).length === 1);
  check("a wrong id is refused", (await c.api("/api/v2/notifs/x", undefined, "DELETE")).status === 400);
  await c.api("/api/v2/notifs", undefined, "DELETE"); check("all are gone", (await list()).items.length === 0);
  check("turned off", (await c.api("/api/v2/push", { alerts: false })).data.push.alerts === false);
  await c.api("/api/push/prefs", { dm: true }); check("the classic app's settings keep it off", (await c.api("/api/v2/boot")).data.push.alerts === false);
  await c.api("/api/v2/push", { alerts: true }); check("and on again", (await c.api("/api/v2/boot")).data.push.alerts === true);
}
check("signed out, a link asks you to sign in and remembers where", (await fetch(BASE + men.link, { redirect: "manual" })).headers.get("location").startsWith("/app/login?next=%2Fgo%2Fg"));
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
check("the call link is live while it rings", (await b.api(`/api/v2/resolve?path=/go/dm/${a.login}/call`)).data.path === `/app/dm/${a.login}/call`);
a.sock.emit("call-leave"); await wait(300);
check("missed call becomes an alert", b.got("notif", (x) => x.kind === "call").length === 1, b.got("notif"));
check("a stale call link just opens the chat", (await b.api(`/api/v2/resolve?path=/go/dm/${a.login}/call`)).data.path === `/app/dm/${a.login}`);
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

console.log("feedback, admin panel, buttons on phone notifications");
let boss;
{
  const x = await user("fb"), y = await user("fc"), reg = await fetch(BASE + "/api/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ login: "boss_test", name: "Boss", password: "secret12", email: "boss_test@example.invalid" }) }).then((r) => r.json());
  const token = reg.token || (await fetch(BASE + "/api/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ login: "boss_test", password: "secret12" }) }).then((r) => r.json())).token;
  boss = async (path, body, method) => { const r = await fetch(BASE + path, { method: method || (body ? "POST" : "GET"), headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: body && JSON.stringify(body) }); return { status: r.status, data: await r.json().catch(() => null) }; };
  const word = "purple" + run, png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  const up = await fetch(BASE + "/api/v2/upload?name=a.png&type=image/png", { method: "POST", headers: { Authorization: "Bearer " + x.token, "Content-Type": "application/octet-stream" }, body: png }).then((r) => r.json());
  check("feedback is taken, with a screenshot", (await x.api("/api/v2/feedback", { kind: "idea", text: `Make it ${word}`, upload: up.id, where: "chat" })).data?.ok);
  check("two letters aren't feedback", (await x.api("/api/v2/feedback", { kind: "idea", text: "ok" })).data?.error === "fb_short");
  check("someone else's upload can't be attached", (await y.api("/api/v2/feedback", { kind: "idea", text: "hello there", upload: up.id })).data?.error === "upload_gone");
  for (let i = 0; i < 9; i++) await x.api("/api/v2/feedback", { kind: "question", text: "question " + i });
  check("ten a day is the limit", (await x.api("/api/v2/feedback", { kind: "idea", text: "one more" })).status === 429);
  check("you see only your own", (await y.api("/api/v2/feedback")).data?.items.length === 0 && (await x.api("/api/v2/feedback")).data?.items.length === 10);
  const closed = await Promise.all(["overview", "system", "reports", "feedback", "users"].map((p) => x.api("/api/v2/admin/" + p))); check("the admin panel is closed to everyone else", closed.every((r) => r.status === 403), closed.map((r) => r.status));
  check("…and so is answering", (await x.api("/api/v2/admin/feedback/1", { status: "done" })).status === 403);
  await y.api("/api/report", { target: x.login, reason: "spam", description: "sells " + word });
  const o = (await boss("/api/v2/admin/overview")).data; check("overview has counts, two weeks and the machine", o?.stats.users > 0 && o.days.messages.length === 14 && o.days.users.at(-1) > 0 && o.sys.mem.total > 0 && o.reports.counts.pending > 0, o && Object.keys(o));
  const f = (await boss("/api/v2/admin/feedback?q=" + word)).data; check("feedback is found by its text", f?.items.length === 1 && f.items[0].media?.startsWith("/uploads/"), f?.items.length);
  const none = (await boss("/api/v2/admin/feedback?q=%25" + word)).data; check("% in a search is just a character", none?.items.length === 0);
  check("filters combine", (await boss(`/api/v2/admin/feedback?status=done&q=${word}`)).data?.items.length === 0 && (await boss(`/api/v2/admin/feedback?kind=question&q=${x.login}`)).data?.items.length === 9);
  x.clear(); await boss("/api/v2/admin/feedback/" + f.items[0].id, { status: "done", reply: "Painted!" }); await wait(300);
  check("the answer reaches the person", (await x.api("/api/v2/feedback")).data?.items.find((i) => i.id === f.items[0].id)?.reply === "Painted!" && (await x.api("/api/v2/notifs")).data?.items?.some((n) => n.kind === "feedback"), x.ev.map((e) => e[0]));
  const r = (await boss("/api/v2/admin/reports?status=pending&reason=spam&q=" + x.login)).data; check("reports: status, reason and search together", r?.items.length === 1 && r.items[0].total === 1 && r.reasons.spam > 0, r);
  check("people: found by username, with status", (await boss("/api/v2/admin/users?q=" + x.login)).data?.items[0]?.online === true && (await boss("/api/v2/admin/users?filter=banned&q=" + x.login)).data?.items.length === 0);
  check("boot tells an admin what waits, others nothing", (await boss("/api/v2/boot")).data?.todo > 0 && (await x.api("/api/v2/boot")).data?.todo === 0);

  await x.api("/api/friend", { target: y.login, action: "request" }); await y.api("/api/friend", { target: x.login, action: "accept" });
  const room = dm(x, y); await x.join(room); await y.join(room); await wait(100);
  y.clear(); await x.send(room, { text: "are you there" }); await wait(500); check("looking at the chat: no notification", y.got("push").length === 0);
  y.sock.emit("away", true); await wait(100); y.clear(); await x.send(room, { text: "hello?" }); await wait(500);
  const p = y.got("push")[0]; check("window in the background: notification with a name, a text and a link", p?.title === "User FB" && p.body.includes("hello?") && /^\/go\/dm\//.test(p.link), y.ev.map((e) => e[0]));
  y.sock.disconnect(); await wait(100); const id = crypto.randomUUID();
  const q1 = await y.api("/api/v2/quick/reply", { room, text: "from the lock screen", localId: id }), q2 = await y.api("/api/v2/quick/reply", { room, text: "from the lock screen", localId: id }); await wait(200);
  check("reply from a notification arrives once", q1.data?.ok && q1.data.id === q2.data?.id && x.got("message", (m) => m.text === "from the lock screen").length + x.got("msg", (m) => m.text === "from the lock screen").length === 1, [q1.data, q2.data, x.ev.map((e) => e[0])]);
  check("a stranger can't use those buttons", (await (await user("fd")).api("/api/v2/quick/reply", { room, text: "hi", localId: crypto.randomUUID() })).status === 400);
  await x.send(room, { text: "read me" }); await y.api("/api/v2/quick/read", { room }); check("mark as read works too", (await y.api("/api/v2/boot")).data.chats.find((c) => c.room === room)?.unread === 0);
  x.sock.disconnect();
}

console.log("files from a device");
{
  const x = await user("sa"), y = await user("sb"), z = await user("sc"), room = dm(x, y); await x.api("/api/friend", { target: y.login, action: "request" }); await y.api("/api/friend", { target: x.login, action: "accept" }); await x.join(room); await y.join(room);
  const make = (u, q, body) => fetch(BASE + "/api/v2/share?" + new URLSearchParams(q), { method: "POST", headers: { Authorization: "Bearer " + u.token, "Content-Type": "application/octet-stream" }, body });
  const MB = 1048576, hashes = crypto.randomBytes(32 * 3), id = (await (await make(x, { name: "../big.iso", type: "video/mp4", size: 2 * MB + 5, piece: MB }, hashes)).json()).id;
  check("a file is announced by its fingerprints", /^[\w-]{22}$/.test(id), id);
  check("nonsense is refused", (await make(x, { size: 5 * MB, piece: MB }, hashes)).status === 400 && (await make(x, { size: MB, piece: 77 }, hashes)).status === 400 && (await make(x, { size: 2 * MB + 5, piece: MB }, crypto.randomBytes(32 * 4))).status === 400);
  check("nobody else may see it before it is sent", (await y.api("/api/v2/share/" + id)).status === 404 && (await y.emit("share-have", { ids: [id], all: true })).no?.length === 1);
  check("someone else can't send it", (await z.send(dm(z, x), { share: id })).error);
  const sent = await x.send(room, { share: id, text: "here" }); check("it goes out as a file with its size", sent.ok && sent.msg.type === "file" && sent.msg.media === "share:" + id && sent.msg.mediaSize === 2 * MB + 5 && sent.msg.mediaName === ".._big.iso", sent);
  const info = (await y.api("/api/v2/share/" + id)).data, h = Buffer.from(await (await fetch(BASE + `/api/v2/share/${id}/hashes`, { headers: { Authorization: "Bearer " + y.token } })).arrayBuffer());
  check("the receiver gets the fingerprints, a stranger nothing", info?.owner === x.login && h.equals(hashes) && (await z.api("/api/v2/share/" + id)).status === 404 && (await z.api(`/api/v2/share/${id}/hashes`)).status === 404, info);
  const w = await y.emit("share-watch", { ids: [id] }); check("nobody has it online yet", w.state?.[0]?.all === 0, w);
  await x.emit("share-have", { ids: [id], all: true }); await wait(400); check("the receiver hears when the sender is there", y.got("share-state", (s) => s.id === id && s.all === 1).length === 1);
  await y.emit("share-have", { ids: [id], all: false }); const ps = (await y.emit("share-peers", { id })).peers; check("the two find each other", ps?.length === 1 && ps[0].sid === x.sock.id && ps[0].all === true, ps);
  await y.emit("share-signal", { id, to: ps[0].sid, data: { hi: 1 } }); await wait(80); check("a signal arrives with its sender", x.got("share-signal", (s) => s.from === y.sock.id && s.data.hi === 1).length === 1);
  let took = null; x.sock.on("share-relay", (from, data, ok) => { took = [from, data]; setTimeout(ok, 150); }); const t0 = Date.now(), relay = (to, data) => new Promise((r) => y.sock.emit("share-relay", { id, to }, data, r));
  const r1 = await relay(ps[0].sid, Buffer.alloc(200000, 7)); check("pieces pass through when nothing else works, no faster than they're taken", !r1.gone && took?.[1]?.length === 200000 && Date.now() - t0 >= 140, r1);
  check("not too much at once, and not to a stranger", (await relay(ps[0].sid, Buffer.alloc(400000))).error === "too_long" && (await relay(z.sock.id, "x")).gone === true && (await new Promise((r) => z.sock.emit("share-relay", { id, to: x.sock.id }, "x", r))).gone === true);
  x.sock.disconnect(); await wait(450); check("…and hears when the sender leaves", y.got("share-state", (s) => s.id === id && s.all === 0 && s.some === 1).length >= 1);
  await x.connect(); await x.join(room); const two = (await (await make(x, { name: "b", size: 9, piece: MB }, crypto.randomBytes(32))).json()).id, m2 = await x.send(room, { share: two }); x.sock.emit("msg-delete", { id: m2.msg.id }); await wait(300);
  check("deleting the message takes the right away", (await y.api("/api/v2/share/" + two)).status === 404 && (await x.api("/api/v2/share/" + two)).status === 200);
  for (const u of [x, y, z]) u.sock.disconnect();
}

console.log("medals");
{
  const x = await user("md"), y = await user("me"), un = await boss("/api/v2/admin/medals", { name: "Ring " + x.login, icon: "💍", color: "#a05bff", tier: 5, description: "one" }), id = un.data?.id;
  check("only an admin makes medals", id > 0 && (await x.api("/api/v2/admin/medals", { name: "me too" })).status === 403 && (await x.api(`/api/v2/admin/medals/${id}/give`, { logins: x.login })).status === 403);
  const c = (await boss(`/api/v2/admin/medals/${id}/code`, { uses: 1 })).data?.code;
  const both = await Promise.all([x.api("/api/v2/medals/redeem", { code: c.toLowerCase().replace(/(.{4})/g, "$1-") }), y.api("/api/v2/medals/redeem", { code: c })]);
  check("a code for one is good for one, typed any way", both.filter((r) => r.data?.ok).length === 1 && both.filter((r) => r.data?.error === "medal_code").length === 1, both.map((r) => r.data));
  const g = (await boss(`/api/v2/admin/medals/${id}/give`, { logins: `@${x.login}, ${y.login} nobody_here_x` })).data; check("given by name, unknown names come back", g?.done.length === 2 && g.missing[0] === "nobody_here_x", g);
  const tiers = []; for (const tier of [1, 3]) { const m = (await boss("/api/v2/admin/medals", { name: `T${tier} ${x.login}`, tier })).data.id; tiers.push(m); await boss(`/api/v2/admin/medals/${m}/give`, { logins: x.login }); }
  const m1 = (await x.api("/api/v2/medals")).data; check("the most valuable comes first", m1.all[0].id === id && m1.shown[0] === id && m1.all.every((m, i, l) => !i || l[i - 1].tier >= m.tier), m1.all.map((m) => m.tier));
  check("what's ahead has progress", m1.locked.some((m) => m.code === "chatty" && m.need === 1000 && m.have >= 0));
  await x.api("/api/v2/medals/show", { ids: [tiers[0], 999999, id, id] }); const pr = (await y.api("/api/v2/profile/" + x.login)).data; check("others see your choice, in your order, and only medals you have", JSON.stringify(pr.shown) === JSON.stringify([tiers[0], id]) && pr.medals.length >= 3, pr.shown);
  await x.api("/api/v2/medals/show", { ids: [] }); check("showing none stays none", (await x.api("/api/v2/medals")).data.shown.length === 0); await x.api("/api/v2/medals/show", { ids: null }); check("…and back to automatic", (await x.api("/api/v2/medals")).data.shown[0] === id);
  const tries = await Promise.all(Array.from({ length: 14 }, (_, i) => y.api("/api/v2/medals/redeem", { code: "WRONG" + i }))); check("codes can't be guessed", tries.filter((r) => r.status === 429).length >= 5, tries.map((r) => r.status));
  const auto = (await boss("/api/v2/admin/medals")).data.medals.find((m) => m.code === "chatty"); check("built-in medals can't be deleted", (await boss("/api/v2/admin/medals/" + auto.id, undefined, "DELETE")).status === 400);
  for (const m of [id, ...tiers]) await boss("/api/v2/admin/medals/" + m, undefined, "DELETE"); check("a deleted medal is gone from profiles", !(await y.api("/api/v2/profile/" + x.login)).data.medals.some((m) => m.id === id));
  x.sock.disconnect(); y.sock.disconnect();
}

console.log("deleting an account");
{
  const [x, y, z] = [await user("xa"), await user("xb"), await user("xc")], XY = dm(x, y), near = dm(y, z);
  for (const [p, q] of [[x, y], [x, z], [y, z]]) { await p.api("/api/friend", { target: q.login, action: "request" }); await q.api("/api/friend", { target: p.login, action: "accept" }); }
  const mk = async (o, name, who) => { const g = (await o.api("/api/groups", { name })).data; for (const w of who) { await o.api(`/api/groups/${g.id}/members`, { add: [w.login] }); const i = (await w.api("/api/v2/boot")).data.people.invites[0]; if (i) await w.api(`/api/group-invites/${i.id}/accept`, {}); } return "@grp:" + g.id; };
  const G1 = await mk(x, "Passes on", [y, z]), G2 = await mk(x, "Goes away", []), G3 = await mk(y, "Not theirs", [x]);
  const bot = (await x.api("/api/dev/bots", { login: "t_" + run + "_bot", name: "Helper" })).data;
  const png = (n) => Buffer.concat([Buffer.from("89504e470d0a1a0a0000000d494844520000001000000010", "hex"), crypto.randomBytes(n)]), send = async (u, room, m) => { await u.join(room); const r = await u.send(room, m); if (!r.ok) console.log("   send:", r); return r.msg; };
  const own = (await up(x, png(900), { name: "own.png", type: "image/png" })).data, shared = (await up(x, png(901), { name: "shared.png", type: "image/png" })).data;
  await send(x, XY, { text: "hello from x" }); const back = await send(y, XY, { text: "hello from y" });
  await send(x, G1, { upload: own.id }); const pic = await send(x, G1, { upload: shared.id }), stay = await send(y, G1, { text: "y stays" });
  await y.join(near); await y.fresh(near); await y.send(near, { forwardOf: pic.id }); const keep = await y.send(near, { text: "keep me" });
  await x.join(G1); x.sock.emit("msg-react", { id: stay.id, emoji: "👍" }); await wait(300); check("a reaction is on it", JSON.stringify((await y.api("/api/v2/history?" + new URLSearchParams({ room: G1 }))).data).includes(`["${x.login}"]`));
  await x.api("/api/v2/feedback", { kind: "idea", text: "an idea from x" }); await x.api("/api/report", { target: z.login, reason: "spam", room: G1, msgPreview: "bought!" });
  const got = async (u, room) => (await u.api("/api/v2/history?" + new URLSearchParams({ room }))).data, file = async (m) => (await fetch(BASE + m)).status;
  const exp = (await x.api("/api/export")).data; check("the export has devices, feedback and messages", exp.devices?.length > 0 && exp.feedback?.[0]?.text === "an idea from x" && exp.messages?.length >= 3, exp && Object.keys(exp));
  check("needs a sign-in", (await fetch(BASE + "/api/account/delete", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).status === 401);
  const no = await x.api("/api/account/delete", { password: "wrong-one" }); check("a wrong password deletes nothing", no.status === 400 && no.data.error === "bad_password" && (await x.api("/api/me")).status === 200, no.data);
  check("an admin account can't be deleted here", (await boss("/api/account/delete", { password: "secret12" })).data?.error === "admin_account");
  check("both files are there before", (await file(own.media)) === 200 && (await file(shared.media)) === 200);
  y.clear(); z.clear();
  const ok = await x.api("/api/account/delete", { password: "secret12" }); await wait(1200);
  check("the right password deletes it", ok.status === 200 && ok.data.ok, ok.data);
  check("signed out everywhere", (await x.api("/api/me")).status === 401 && !x.sock.connected);
  const li = await fetch(BASE + "/api/login", { method: "POST", headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.77.1.1" }, body: JSON.stringify({ login: x.login, password: "secret12" }) }); check("can't sign in again", (await li.json()).error === "bad_credentials");
  const again = await fetch(BASE + "/api/register", { method: "POST", headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.77.1.2" }, body: JSON.stringify({ login: x.login, name: "Fake", email: x.login + "@new.test", password: "secret12" }) }); check("nobody can take the name", (await again.json()).error === "login_taken");
  const by = (await y.api("/api/v2/boot")).data, raw = JSON.stringify(by); check("gone from the other person's chats and friends", !raw.includes(x.login), raw.match(new RegExp(".{60}" + x.login + ".{60}"))?.[0]);
  check("the others' screens were told", y.got("room-cleared", (d) => d.room === XY).length === 1 && y.got("group-updated", (d) => "@grp:" + d.id === G1).length === 1);
  const g1 = await got(y, G1), t1 = JSON.stringify(g1); check("in a group only their messages go, reactions too", t1.includes("y stays") && !t1.includes(x.login), t1.match(new RegExp(".{60}" + x.login + ".{60}"))?.[0]);
  const n = JSON.stringify(await got(y, near)); check("other chats are untouched, a forward stays without the name", n.includes("keep me") && n.includes(shared.media) && !n.includes(x.login) && !n.includes("User XA"), n.slice(0, 300));
  check("a file only they used is gone, a forwarded one stays", (await file(own.media)) === 404 && (await file(shared.media)) === 200, [await file(own.media), await file(shared.media)]);
  const owner = (await y.api("/api/groups")).data; check("their group passed to a person, the empty one is gone", (() => { const l = JSON.stringify(owner); return l.includes("Passes on") && !l.includes("Goes away") && l.includes("Not theirs"); })(), owner);
  const g1o = (await y.api("/api/groups/" + G1.slice(5))).data; check("the new owner is one of the people left", [y.login, z.login].includes(g1o.owner) && g1o.members.length === 2, g1o);
  check("their bot went with them", bot && (await y.api("/api/v2/profile/" + bot.login)).status === 404, bot);
  const rep = (await boss("/api/v2/admin/reports?q=" + z.login)).data?.items?.[0]; check("a report they made stays, without their name", rep && rep.reporter === "-", rep);
  // One's own deleted message takes its file along; a wildcard in the name (_) never reaches a neighbour's chat.
  const f2 = (await up(y, png(902), { name: "f2.png", type: "image/png" })).data; const jpg = Buffer.concat([Buffer.from("ffd8ffc0001108000800080301220002110103110100", "hex"), crypto.randomBytes(64)]), pre = (u, body) => fetch(BASE + `/api/v2/upload/${f2.id}/preview`, { method: "POST", headers: { Authorization: "Bearer " + u.token, "Content-Type": "application/octet-stream" }, body }).then((r) => r.status);
  const pr = [await pre(x, jpg), await pre(y, png(50)), await pre(y, jpg)]; check("a small copy: only from the uploader, only a real JPEG", [401, 404].includes(pr[0]) && pr[1] === 415 && pr[2] === 200, pr); const f2small = await file(f2.media.replace(/\.\w+$/, ".thumb")); await y.fresh(near); const m2 = (await y.send(near, { upload: f2.id })).msg; y.sock.emit("msg-delete", { id: m2.id }); await wait(500); const thumb = f2.media.replace(/\.\w+$/, ".thumb"); check("a deleted message's file is gone too", (await file(f2.media)) === 404, await file(f2.media)); check("…and the small copy of the picture", f2small === 200 && (await file(thumb)) === 404, f2small);
  // With two-factor on, the password alone isn't enough.
  const sec = (await z.api("/api/2fa/setup", {})).data.secret, code = (step = 0) => { const bits = [...sec].map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0")).join(""), key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2))), t = Buffer.alloc(8); t.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000) + step)); const h = crypto.createHmac("sha1", key).update(t).digest(), o = h[19] & 15; return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, "0"); };
  check("two-factor is on", (await z.api("/api/2fa/enable", { code: code() })).status === 200);
  const f1 = await z.api("/api/account/delete", { password: "secret12" }), f3 = await z.api("/api/account/delete", { password: "secret12", code: "000000" }); check("with two-factor on, the code is needed", f1.data.error === "totp_required" && f3.data.error === "totp_invalid" && (await z.api("/api/me")).status === 200, [f1.data, f3.data]);
  check("…and with it the account goes", (await z.api("/api/account/delete", { password: "secret12", code: code(1) })).data.ok === true && (await z.api("/api/me")).status === 401);
  const tries = []; for (let k = 0; k < 10; k++) tries.push((await y.api("/api/account/delete", { password: "guess" + k })).status); check("the password can't be guessed here", tries.slice(-2).every((c) => c === 429), tries);
  y.sock.disconnect(); z.sock.disconnect();
}

console.log("sticker sets");
{
  const e = await user("e"), f = await user("f"), g = await user("g"), EF = dm(e, f), px = (n) => "data:image/png;base64," + Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), crypto.randomBytes(n)]).toString("base64");
  await e.api("/api/friend", { target: f.login, action: "request" }); await f.api("/api/friend", { target: e.login, action: "accept" });
  const mk = async (name, pack) => (await e.api("/api/stickers", { name, pack, media: px(300) })).data.sticker, one = await mk("sun", "Weather"), two = await mk("rain", "Weather"), lone = await mk("cat"); await mk("secret", "Private");
  check("a sticker keeps its name and set", (await e.api("/api/stickers")).data.mine.map((x) => `${x.name}/${x.pack}`).sort().join() === "cat/,rain/Weather,secret/Private,sun/Weather");
  const r1 = await e.send(EF, { sticker: one.media, name: "sun" }), r2 = await e.send(EF, { sticker: lone.media, name: "cat" }), set = (await f.api("/api/stickers/set/" + r1.msg.id)).data.set; check("whoever gets one sees its set, and only that one", set?.pack === "Weather" && set.items.map((x) => x.name).join() === "sun,rain", set);
  check("a sticker without a set has none", (await f.api("/api/stickers/set/" + r2.msg.id)).data.set === null);
  check("somebody outside the chat sees nothing", (await g.api("/api/stickers/set/" + r1.msg.id)).data.set === null && (await g.api("/api/stickers/set/" + r1.msg.id, {})).status === 404);
  const add = [(await f.api("/api/stickers/set/" + r1.msg.id, {})).data.added, (await f.api("/api/stickers/set/" + r1.msg.id, {})).data.added]; check("the set is added once", add.join() === "2,0", add);
  const own = (await f.api("/api/stickers")).data.mine; check("…with its order", own.map((x) => x.name).join() === "sun,rain", own);
  check("nobody edits another's sticker", (await f.api("/api/stickers/edit", { id: two.id, name: "mine now" })).data.ok === false && (await e.api("/api/stickers/edit", { id: two.id, name: "storm", pack: "" })).data.ok === true);
  check("moved out of the set: gone from it, untouched elsewhere", (await f.api("/api/stickers/set/" + r1.msg.id)).data.set.items.length === 1 && (await f.api("/api/stickers")).data.mine.some((x) => x.name === "rain" && x.pack === "Weather"));
  await e.api("/api/account/delete", { password: "secret12" }); await wait(1000); check("the maker's account goes, the copies stay whole", (await fetch(BASE + two.media)).status === 200 && (await f.api("/api/stickers")).data.mine.length === 2);
  for (const u of [f, g]) u.sock.disconnect();
}

console.log("plugins");
{
  const p = await user("p"), q = await user("q"), png = () => Buffer.concat([Buffer.from("89504e470d0a1a0a0000000d494844520000001000000010", "hex"), crypto.randomBytes(90)]), pics = (u, n) => Promise.all(Array.from({ length: n }, (_, i) => up(u, png(), { name: i + ".png", type: "image/png" }).then((r) => r.data.id)));
  const name = "Dice_" + run, base = { name, about: "Rolls dice right in the chat, for everybody.", tags: ["fun"], files: { main: 'dialog.command("roll", "Roll", () => "6")', style: "", panel: "" } }, shots = await pics(p, 4), send = (x, u = p) => u.api("/api/v2/plugins", { ...base, shots: shots.slice(0, 3), ...x });
  const bad = {}; for (const [k, x] of Object.entries({ pl_name: { name: "x" }, pl_about: { about: "short" }, pl_tags: { tags: ["nonsense"] }, pl_empty: { files: {} }, pl_shots: { shots: shots.slice(0, 2) }, pl_style: { files: { main: "", style: "a{background:u\\72l(//x.y/z)}" } }, pl_hosts: { files: { main: "fetch(x)" }, hosts: ["localhost", "10.0.0.1"] }, pl_ports: { files: { main: "dialog.local.get(p)" }, ports: [80] }, upload_gone: { shots: ["a", "b", "c"] } })) bad[k] = (await send(x)).data.error; check("what is missing or wrong is said", Object.entries(bad).every(([k, v]) => k === v), bad);
  check("another's pictures can't be used", (await send({}, q)).data.error === "upload_gone");
  const one = (await send({ perms: ["read", "nonsense"] })).data; check("sent in", one.ok && one.v === 1, one);
  const shop = async (x = {}) => (await q.api("/api/v2/plugins?" + new URLSearchParams({ q: name, ...x }))).data.items, hidden = [(await shop()).length, (await q.api("/api/v2/plugins/" + one.id)).status, (await q.api(`/api/v2/plugins/${one.id}/files`)).status, (await q.api(`/api/v2/plugins/${one.id}/source`)).status]; check("until an admin says yes, only its maker sees it", hidden.join() === "0,404,404,404" && (await p.api("/api/v2/plugins/mine")).data.items[0][0].status === "pending", hidden);
  check("the admin's list is for admins", (await q.api("/api/v2/admin/plugins")).status >= 403 && (await q.api("/api/v2/admin/plugins/1", { ok: true })).status >= 403);
  const wait1 = (await boss("/api/v2/admin/plugins?q=" + name)).data, vid = wait1.items[0].vid, full = (await boss("/api/v2/admin/plugins/" + vid)).data; check("the admin gets the code and the rights, the hand-added one too", wait1.items.length === 1 && full.files.main.includes("dialog.command") && full.plugin.perms.join() === "ui,read", full.plugin);
  check("a no needs a reason", (await boss("/api/v2/admin/plugins/" + vid, { ok: false })).data.error === "pl_note"); check("a yes publishes it, once", (await boss("/api/v2/admin/plugins/" + vid, { ok: true })).status === 200 && (await boss("/api/v2/admin/plugins/" + vid, { ok: true })).data.error === "pl_decided");
  const got = (await shop())[0], g = (await q.api(`/api/v2/plugins/${one.id}/files`)).data; await q.api(`/api/v2/plugins/${one.id}/files`); check("now it is in the workshop, found by name and tag, and can be installed", got?.id === one.id && (await shop({ tag: "fun" })).length === 1 && (await shop({ tag: "work" })).length === 0 && g.files.main === base.files.main); check("a wildcard in the search is only a letter", (await q.api("/api/v2/plugins?q=" + encodeURIComponent("%_%"))).data.items.every((x) => (x.name + x.about + x.ownerName).includes("%")));
  check("one person counts once", (await q.api("/api/v2/plugins/" + one.id)).data.plugin.installs === 1); check("the maker is told", (await p.api("/api/v2/notifs")).data.items.some((n) => n.kind === "plugin" && n.link === "/go/plugins/" + one.id));
  const mob = async () => (await shop({ mobile: "1" })).length, m1 = await mob(), two = (await send({ id: one.id, shots: got.shots, news: "Now with keys", files: { ...base.files, main: base.files.main + '\ndialog.keys.on("F8", () => {})' } })).data, old = (await q.api("/api/v2/plugins/" + one.id)).data.plugin; check("an update waits while the old version stays", two.v === 2 && old.v === 1 && (await q.api("/api/v2/plugins/state", { ids: [one.id] })).data.items[0].v === 1, [two, old.v]);
  const v2 = (await boss("/api/v2/admin/plugins?q=" + name)).data.items[0], cmp = (await boss("/api/v2/admin/plugins/" + v2.vid)).data; check("the admin can compare it with the published one", cmp.before?.v === 1 && cmp.before.files.main === base.files.main); await boss("/api/v2/admin/plugins/" + v2.vid, { ok: true });
  const st = (await q.api("/api/v2/plugins/state", { ids: [one.id, 999999999] })).data.items; check("devices learn of the new version and its rights", st[0].v === 2 && st[0].perms.includes("keys") && st[1].removed === true, st); check("one that needs a computer isn't offered to phones", m1 === 1 && (await mob()) === 0);
  check("nobody changes another's", (await q.api("/api/v2/plugins", { ...base, id: one.id, shots })).status === 404 && (await q.api("/api/v2/plugins/" + one.id, null, "DELETE")).status === 404);
  await q.clear(); await boss(`/api/v2/admin/plugins/${one.id}/remove`, { on: true, note: "breaks the rules" }); await wait(200); check("taken down: gone from the workshop, devices are told, no new version", (await shop()).length === 0 && q.got("plugin-state").length === 1 && (await q.api("/api/v2/plugins/state", { ids: [one.id] })).data.items[0].removed && (await send({ id: one.id, shots: got.shots })).data.error === "pl_removed");
  await boss(`/api/v2/admin/plugins/${one.id}/remove`, { on: false }); check("and put back", (await shop()).length === 1);
  const h = await fetch(BASE + "/plugin-host?net=" + encodeURIComponent("api.example.com,evil.com; script-src *,localhost")), csp = h.headers.get("content-security-policy"); check("the page plugins run in has no origin and only the named address", h.status === 200 && /^sandbox allow-scripts;/.test(csp) && csp.includes("https://api.example.com") && !/evil|localhost|\*/.test(csp), csp);
  check("the maker's download of their data has it", JSON.stringify((await p.api("/api/export")).data).includes(name)); await p.api("/api/account/delete", { password: "secret12" }); await wait(800); check("a deleted account takes its plugins along", (await shop()).length === 0 && (await q.api("/api/v2/plugins/state", { ids: [one.id] })).data.items[0].removed); q.sock.disconnect();
}

console.log(`\n${pass} passed, ${fail} failed`);
for (const u of [a, b, c, d]) u.sock.disconnect();
process.exit(fail ? 1 : 0);
