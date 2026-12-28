// Servers (servers.js) end to end: channels, roles, invites, webhook bots, voice. Same rules as api.mjs: a local server on a
// THROWAWAY database.   BASE_URL=https://localhost:3999 node beta/test/servers.mjs
import { io } from "socket.io-client";
import crypto from "crypto";
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
process.removeAllListeners("warning"); process.on("warning", () => {});
const BASE = process.env.BASE_URL || "https://localhost:3999";
if (!/localhost|127\.0\.0\.1/.test(BASE)) { console.error("Refusing to run against", BASE); process.exit(2); }
const run = Date.now().toString(36).slice(-5), wait = (ms) => new Promise((r) => setTimeout(r, ms)); let pass = 0, fail = 0;
const check = (n, ok, i) => { ok ? pass++ : fail++; console.log((ok ? "  ok   " : "  FAIL ") + n + (ok || i === undefined ? "" : "  → " + JSON.stringify(i)?.slice(0, 400))); };
async function user(tag) {
  const login = "s_" + run + tag, j = await (await fetch(BASE + "/api/register", { method: "POST", headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.7." + (Date.now() >> 8 & 255) + "." + (Date.now() & 255) }, body: JSON.stringify({ login, name: "User " + tag.toUpperCase(), password: "secret12", email: login + "@example.invalid" }) })).json(); if (!j.token) throw new Error(JSON.stringify(j));
  const u = { login, name: "User " + tag.toUpperCase(), ev: [] };
  u.api = async (p, b, m) => { const r = await fetch(BASE + p, { method: m || (b ? "POST" : "GET"), headers: { Authorization: "Bearer " + j.token, ...(b ? { "Content-Type": "application/json" } : {}) }, body: b && JSON.stringify(b) }); return { status: r.status, data: await r.json().catch(() => null) }; };
  u.connect = async () => { const s = u.sock = io(BASE, { transports: ["websocket"], rejectUnauthorized: false, forceNew: true }); s.onAny((e, d) => u.ev.push([e, d])); await new Promise((r) => s.on("connect", r)); await new Promise((r) => s.emit("identify", { token: j.token }, r)); };
  u.emit = (e, d) => new Promise((r) => { const t = setTimeout(() => r({ timeout: true }), 4000); u.sock.emit(e, d, (x) => { clearTimeout(t); r(x); }); });
  u.join = (room) => u.emit("join", { room, token: j.token, light: true }); u.send = (room, x) => u.emit("send", { room, localId: crypto.randomUUID(), ...x });
  u.got = (e, f = () => true) => u.ev.filter(([n, d]) => n === e && f(d)).map(([, d]) => d); u.clear = () => { u.ev.length = 0; };
  u.open = (l) => u.api("/api/v2/open?path=" + encodeURIComponent(l)); u.list = async () => (await u.api("/api/v2/servers")).data.servers;
  await u.connect(); return u;
}
const [a, b, c, d] = await Promise.all(["a", "b", "c", "d"].map(async (t, i) => { await wait(i * 30); return user(t); }));
const post = (url, body) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, data: await r.json() }));

console.log("making a server");
check("a name is needed", (await a.api("/api/v2/servers", { name: "  " })).data.error === "sv_name");
let r = await a.api("/api/v2/servers", { name: "Den", text: "chatter", voice: "Sofa" }); const S = r.data.id, base = "/api/v2/servers/" + S;
let [me] = await a.list(); const text = me.channels.find((x) => !x.voice), voice = me.channels.find((x) => x.voice);
check("it comes with a text and a voice channel, named by the maker", me.name === "Den" && me.owner && text.name === "chatter" && voice.name === "Sofa" && r.data.link === text.link, r);
check("boot has it too", (await a.api("/api/v2/boot")).data.servers[0]?.id === S);
check("a stranger sees nothing: list, settings, channel, socket, sending, search, pin", !(await b.list()).length && (await b.api(base)).status === 404 && (await b.open(text.link)).status === 404 && (await b.join(text.room)).error === "no_access" && (await b.send(text.room, { text: "x" })).error === "no_access" && (await b.api("/api/search?q=hello&room=" + encodeURIComponent(text.room))).status === 403 && (await b.api("/api/pin", { room: text.room, id: null })).status === 403);
check("odd room names are refused", (await a.join("@ch:0" + S + "." + text.id)).error === "no_access" && (await a.join(`@ch:${S}.99999999`)).error === "no_access" && (await a.join(`@ch:${Number(S) + 1}.${text.id}`)).error === "no_access");

console.log("invites");
r = await a.api(base + "/invites", { max: 2 }); const code = r.data.code;
check("the invite page knows the server", (await (await fetch(BASE + "/api/invite/" + code)).json()).group.name === "Den", r);
r = await b.api("/api/groups/redeem", { code }); check("joining by code leads to the first channel", r.data.ok && r.data.link === "/go/s/" + S + "/" + text.id, r);
check("…joining again is fine", (await b.api("/api/groups/redeem", { code })).data.status === "already");
const two = await Promise.all([c, d].map((u) => u.api("/api/groups/redeem", { code }))); check("the last place goes to one person, not two", two.filter((x) => x.data.ok).length === 1 && two.some((x) => x.data.status === "used_up"), two.map((x) => x.data));
const code2 = (await a.api(base + "/invites", {})).data.code; for (const u of [c, d]) await u.api("/api/groups/redeem", { code: code2 });
check("a wrong code", (await b.api("/api/groups/redeem", { code: "nonsense" })).data.status === "invalid"); check("everyone is in", (await a.api(base)).data.members.length === 4);

console.log("messages and what you hear of them");
for (const u of [a, b, c]) await u.join(text.room); await d.join(text.room); d.sock.emit("leave"); await wait(150); for (const u of [a, b, c, d]) u.clear();
r = await a.send(text.room, { text: "hello den" }); await wait(200);
check("a message reaches who is there", r.ok && b.got("message")[0]?.text === "hello den", r); check("…others get a ping made for servers, not the old one", d.got("channel-ping").length === 1 && !d.got("channel-ping")[0].mention && !d.got("dm-ping").length);
check("…by default without a notification", !d.got("push").length); check("…unread in the list", (await d.list())[0].channels[0].unread === 1);
check("no read receipts in servers", (b.sock.emit("read", { room: text.room, id: r.msg.id }), await wait(200), !a.got("watermark").length));
d.clear(); const hi = await a.send(text.room, { text: `@${d.login} look` }); await wait(300);
check("a mention: alert, notification with a link, counted", d.got("notif")[0]?.kind === "mention" && d.got("push")[0]?.link === `/go/s/${S}/${text.id}?m=${hi.msg.id}` && d.got("push")[0].title.includes("#chatter · Den") && (await d.list())[0].channels[0].pings === 1, d.ev.map((x) => x[0]));
await d.api(base + "/notify", { level: "none" }); d.clear(); await a.send(text.room, { text: `@${d.login} again` }); await wait(300); check("“nothing” is nothing", !d.got("push").length && !d.got("notif").length);
await d.api(base + "/notify", { level: "all" }); d.clear(); await a.send(text.room, { text: "plain" }); await wait(250); check("“everything” is everything", d.got("push").length === 1);
d.clear(); await b.send(text.room, { text: "@all wake up" }); await wait(250); check("@all needs a right", !d.got("channel-ping")[0]?.mention); await a.send(text.room, { text: "@all party" }); await wait(250); check("…the owner has it", d.got("channel-ping")[1]?.mention === true);
d.clear(); const mine = await d.send(text.room, { text: "mine" }); await b.send(text.room, { text: "re", replyTo: mine.msg.id }); await wait(250); check("a reply to me counts as one for me", d.got("channel-ping").at(-1)?.mention === true);
r = await b.open(text.link + "?m=" + hi.msg.id); check("open by link at a message", r.data.kind === "server" && r.data.focus === hi.msg.id && r.data.server.name === "Den" && r.data.members.length === 4 && !r.data.can.moderate && r.data.hooks.length === 0, r.data.can);

console.log("roles");
check("no right, no change", (await b.api(base, { name: "Mine now" })).status === 403 && (await b.api(base + "/channels", { name: "x" })).status === 403 && (await b.api(base + "/roles", { name: "x", perms: 0 })).status === 403 && (await b.api(base + "/members/" + b.login, { roles: [] })).status === 403 && (await b.api(base + "/members/" + c.login, undefined, "DELETE")).status === 403 && (await b.api(base + "/hooks", { name: "x", channel: text.id })).status === 403 && (await b.api(base, undefined, "DELETE")).status === 403);
const role = async (u, x) => (await u.api(base + "/roles", x)).data.id, P = { manage: 1, channels: 2, roles: 4, hooks: 8, messages: 16, kick: 32, ban: 64, write: 256, voice: 2048, admin: 4096 };
const helper = await role(a, { name: "Helper", color: "#ff8800", perms: P.messages }), mod = await role(a, { name: "Mod", perms: P.roles | P.kick | P.ban | P.messages | P.voice }), boss = await role(a, { name: "Boss", perms: P.admin });
const move = (id, up) => a.api(`${base}/roles/${id}/move`, { up }); await move(mod, true); await move(boss, false); // new roles come in at the bottom
let all = (await a.api(base)).data.roles.filter((x) => !x.everyone); check("roles are kept in order", all.length === 3, all.map((x) => x.name));
while (all[0].id !== boss) { await move(boss, true); all = (await a.api(base)).data.roles.filter((x) => !x.everyone); } while (all[1].id !== mod) { await move(mod, true); all = (await a.api(base)).data.roles.filter((x) => !x.everyone); }
await a.api(base + "/members/" + b.login, { roles: [mod] });
check("a mod can't give a right they don't have", (await b.api(base + "/roles", { name: "Sneaky", perms: P.admin })).data.error === "sv_rank" && (await b.api(`${base}/roles/${helper}`, { perms: P.messages | P.manage })).data.error === "sv_rank");
check("…can't touch their own or a higher role", (await b.api(`${base}/roles/${mod}`, { perms: P.roles | P.admin })).data.error === "sv_rank" && (await b.api(`${base}/roles/${boss}`, { name: "x" })).data.error === "sv_rank" && (await b.api(`${base}/roles/${helper}/move`, { up: true })).data.error === "sv_rank" && (await b.api(`${base}/roles/${boss}`, undefined, "DELETE")).status === 403);
check("…can't put a higher role on anyone", (await b.api(base + "/members/" + b.login, { roles: [mod, boss] })).data.error === "sv_rank" && (await b.api(base + "/members/" + c.login, { roles: [boss] })).data.error === "sv_rank");
check("…can give a lower one", (await b.api(base + "/members/" + c.login, { roles: [helper] })).status === 200 && (await b.open(text.link)).data.members.find((m) => m.login === c.login).color === "#ff8800");
await a.api(base + "/members/" + d.login, { roles: [boss] }); check("…can't remove or ban someone above, or the owner", (await b.api(base + "/members/" + d.login, undefined, "DELETE")).data.error === "sv_rank" && (await b.api(base + "/bans", { login: d.login })).data.error === "sv_rank" && (await b.api(base + "/bans", { login: a.login })).status === 403);
const everyone = (await a.api(base)).data.roles.find((x) => x.everyone); await a.api(`${base}/roles/${everyone.id}`, { perms: 8191 }); check("“everyone” can never be an admin", ((await a.api(base)).data.roles.find((x) => x.everyone).perms & (P.admin | P.manage | P.roles)) === 0); await a.api(`${base}/roles/${everyone.id}`, { perms: 896 });
await a.api(base + "/members/" + d.login, { roles: [] });
await c.join(text.room); r = await d.send(text.room, { text: "rude words" }); d.sock.emit("msg-delete", { id: hi.msg.id }); await wait(200); check("without the right you can't delete others' messages", !c.got("msg-deleted").length);
c.sock.emit("msg-delete", { id: r.msg.id }); await wait(250); check("with it you can", a.got("msg-deleted").some((x) => x.id === r.msg.id)); check("…and pin", (await c.api("/api/pin", { room: text.room, id: hi.msg.id })).status === 200 && (await d.api("/api/pin", { room: text.room, id: null })).status === 403);
c.sock.emit("msg-delete", { id: 1 }); await wait(100); check("…only in that channel", !c.got("msg-deleted", (x) => x.id === 1).length);

console.log("private and read-only channels");
r = await a.api(base + "/channels", { name: "# staff room", topic: "shh", cat: "Back", sees: [helper] }); const staff = (await a.list())[0].channels.find((x) => x.id === r.data.id);
check("the sign in the name is left out", staff.name === "staff room" && staff.closed && staff.cat === "Back"); check("only the role sees it", (await c.list())[0].channels.some((x) => x.id === staff.id) && !(await d.list())[0].channels.some((x) => x.id === staff.id) && (await d.open(staff.link)).status === 404 && !(await d.api(base)).data.channels.some((x) => x.id === Number(staff.id)));
await c.join(staff.room); d.clear(); const s1 = await c.send(staff.room, { text: "secret plan" }); await wait(200); check("no ping for the others", s1.ok && !d.got("channel-ping").length); check("…nor a forward", (await d.send(text.room, { forwardOf: s1.msg.id })).error === "cant_forward");
c.clear(); await a.api(base + "/members/" + c.login, { roles: [] }); await wait(250); check("losing the role closes the open channel", c.got("room-closed")[0]?.room === staff.room && (await c.send(staff.room, { text: "still?" })).error === "no_access");
await a.api(`${base}/roles/${helper}`, undefined, "DELETE"); check("deleting the role doesn't open the channel", !(await d.list())[0].channels.some((x) => x.id === staff.id));
r = await a.api(base + "/channels", { name: "news", writes: [] }); const news = (await a.list())[0].channels.find((x) => x.id === r.data.id); r = await d.open(news.link); check("read-only: they see it, can't write, and are told why", r.data.can.post === false && r.data.can.why === "role" && (await d.send(news.room, { text: "x" })).error === "role"); check("…also through the old way", (await d.join(news.room), d.sock.emit("message", { type: "text", text: "old way", localId: "q1" }), await wait(200), !(await a.open(news.link)).data.msgs.length));
const ids = (await a.list())[0].channels.map((x) => Number(x.id)).reverse(); await a.api(base + "/order", { ids }); check("channels keep the order given", (await d.list())[0].channels.map((x) => Number(x.id)).join() === ids.filter((x) => x !== Number(staff.id)).join());

console.log("webhook bots");
const dot = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
r = await a.api(base + "/hooks", { channel: Number(news.id), name: "Town Crier", avatar: dot }); const H = r.data.id; const url = (await a.api(base)).data.hooks[0].url;
check("only those who manage them see the address", (await d.api(base)).data.hooks.length === 0 && (await fetch(BASE + "/api/hook-avatar/" + H + "?own=1")).headers.get("content-type") === "image/png");
await d.join(news.room); d.clear(); r = await post(url, { text: "From a program" }); await wait(200); let m = d.got("message")[0];
check("a program posts", r.status === 200 && m?.name === "Town Crier" && m.hook === H && !m.fromLogin && !m.from, m); check("…the way Discord does, too", (await post(url, { content: "hi", username: "Build", embeds: [{ title: "Done", description: "all green", url: "https://example.com" }] })).data.ok && (await wait(150), d.got("message")[1]?.name === "Build" && d.got("message")[1].text.includes("all green")));
check("a wrong key, an empty message", (await post(url.slice(0, -1) + (url.endsWith("0") ? "1" : "0"), { text: "x" })).status === 404 && (await post(url.slice(0, -4), { text: "x" })).status === 404 && (await post(url, {})).data.error === "empty");
d.clear(); await d.api("/api/v2/servers/" + S + "/notify", { level: "mentions" }); await d.join(text.room); await post(url, { text: "@all spam" }); await wait(200); check("a program can't call everyone", d.got("channel-ping")[0] && !d.got("channel-ping")[0].mention);
await d.join(news.room); await a.join(news.room); await wait(200); d.clear(); a.clear(); r = await a.send(news.room, { text: "Hear ye", as: H }); await wait(250); m = d.got("message")[0]; const raw = JSON.stringify(d.ev);
check("an admin writes as the bot", r.ok && m.name === "Town Crier" && m.hook === H && m.fromLogin === null, r); check("…and nothing tells the others who it was", !raw.includes(a.login) && !raw.includes(a.sock.id) && !JSON.stringify((await d.open(news.link)).data.msgs).includes("hookBy"), raw);
check("…and it isn't unread for the one who typed it", !a.got("channel-ping").length);
let card = (await d.api("/api/v2/hook-card?m=" + r.msg.id)).data; check("the card: a name, no person", card.name === "Town Crier" && card.server === "Den" && card.by === undefined && !card.boss, card); card = (await a.api("/api/v2/hook-card?m=" + r.msg.id)).data; check("…admins see who typed it", card.boss && card.by.login === a.login);
check("others can't write as it, nor in another channel", (await d.send(news.room, { text: "x", as: H })).error === "role" && (await d.send(text.room, { text: "x", as: H })).error === "sv_no_hook" && (await a.send(text.room, { text: "x", as: H })).error === "sv_no_hook");
a.sock.emit("msg-edit", { id: r.msg.id, text: "Hear ye, hear ye" }); d.sock.emit("msg-edit", { id: r.msg.id, text: "hacked" }); await wait(250); check("admins can edit what it said, others can't", d.got("msg-edited").length === 1 && d.got("msg-edited")[0].text === "Hear ye, hear ye"); d.sock.emit("msg-delete", { id: r.msg.id }); await wait(150); check("…nor delete it", !a.got("msg-deleted").length); a.sock.emit("msg-delete", { id: r.msg.id }); await wait(150); check("…admins can", d.got("msg-deleted").length === 1);
r = await a.send(text.room, { forwardOf: (await a.open(news.link)).data.msgs[0].id }); check("a forward names the bot", r.msg?.fwdName === "Town Crier" && !r.msg.fwdFrom, r);
await a.api(`${base}/hooks/${H}`, { renew: true }); check("a new address ends the old one", (await post(url, { text: "x" })).status === 404); const url2 = (await a.api(base)).data.hooks[0].url; r = []; for (let i = 0; i < 12; i++) r.push((await post(url2, { text: "n" + i })).status); check("too many at once are refused", r.filter((x) => x === 429).length >= 2 && r[0] === 200, r);

console.log("voice");
for (const u of [a, b, c, d]) u.clear(); a.sock.emit("call-join", { room: voice.room }); await wait(250);
check("walking in rings nobody, everybody sees who is there", !d.got("call-ring").length && !d.got("push").length && d.got("voice-live").at(-1)?.people[0]?.login === a.login && (await d.list())[0].channels.find((x) => x.voice).people.length === 1);
await wait(4600); check("sitting there alone is fine", !a.got("call-auto-end").length); d.sock.emit("call-join", { room: voice.room }); await wait(250); check("the two are told of each other", a.got("call-state").at(-1)?.people.length === 2);
d.sock.emit("rtc-signal", { to: a.login, data: { x: 1 } }); await wait(100); check("their devices can talk", a.got("rtc-signal").length === 1);
d.sock.emit("call-mod", { action: "kick", target: a.login }); await wait(150); check("no right to put someone out", !a.got("call-kicked").length); b.sock.emit("call-join", { room: voice.room }); await wait(200); b.sock.emit("call-mod", { action: "kick", target: a.login }); b.sock.emit("call-mod", { action: "mute", target: d.login }); await wait(200); check("a mod can mute those below, not touch the owner", d.got("call-forced").length === 1 && !a.got("call-kicked").length);
await d.api(base + "/leave", {}); await wait(250); check("leaving the server ends it for them", d.got("call-kicked").length === 1 && a.got("call-state").at(-1).count === 2 && !(await d.list()).length); c.clear(); c.sock.emit("call-join", { room: text.room }); await wait(150); check("no calls in a text channel", c.got("call-refused").length === 1);
for (const u of [a, b]) u.sock.emit("call-leave"); await wait(200); check("the channel is empty again, and nothing was written in it", c.got("voice-live").at(-1)?.people.length === 0 && !(await a.open(voice.link)).data.msgs.length); c.sock.emit("call-join", { room: voice.room }); c.sock.emit("call-leave"); await wait(250); check("in and out at once leaves no ghost", c.got("voice-live").at(-1)?.people.length === 0);

console.log("your own voice channel, Discover, 18+");
{
  r = await c.api(base + "/voice", { name: "My room" }); const own = r.data.room; check("made, and in everybody's list", !r.data.old && (await b.list())[0].channels.some((x) => x.room === own && x.own === c.login && x.name === "My room"), r);
  c.sock.emit("call-join", { room: own }); b.sock.emit("call-join", { room: own }); await wait(200); c.sock.emit("call-leave"); await wait(150); r = await c.api(base + "/voice", { name: "Another" }); check("a second one leads back to the first", r.data.old && r.data.room === own, r);
  b.sock.emit("call-leave"); await wait(4200); check("empty: gone for everybody", !(await b.list())[0].channels.some((x) => x.room === own)); const again = await c.api(base + "/voice", {}); check("…then a new one can be made", !again.data.old && again.data.room !== own, again.data); await a.api(base + "/channels/" + again.data.room.split(".")[1], undefined, "DELETE");
  const st = (await a.api(base + "/stats")).data; check("numbers for who manages it, not for the rest", st.people === (await a.api(base)).data.members.length && st.text >= 1 && st.voice >= 1 && st.messages > 5 && st.roles === 2 && st.bots >= 1 && st.bans === 0 && (await c.api(base + "/stats")).status === 403, st);
  const PIX = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", stranger = await user("e");
  check("not listed: not in Discover, no way in", !(await stranger.api("/api/v2/discover")).data.servers.some((x) => x.id === S) && (await stranger.api(base + "/join", {})).status === 404);
  await a.api(base, { listed: true, banner: PIX }); const seen = (await stranger.api("/api/v2/discover")).data.servers.find((x) => x.id === S); check("listed: there with its banner", seen?.banner && seen.name && seen.members > 1 && !seen.link && (await fetch(BASE + "/api/server-banner/" + S)).headers.get("content-type") === "image/png", seen);
  await a.api(base + "/channels/" + text.id, { icon: "🔥" }); check("a channel's icon: an emoji", (await b.list())[0].channels.find((x) => x.id === text.id)?.emoji === "🔥"); await a.api(base + "/channels/" + text.id, { icon: PIX }); check("…or a picture, not just any text", (await b.list())[0].channels.find((x) => x.id === text.id)?.pic === true && (await a.api(base + "/channels/" + text.id, { icon: "<b>x" })).data.error === "bad_image"); await a.api(base + "/channels/" + text.id, { icon: "" });
  check("18+ needs an adult who says so", (await a.api(base + "/channels/" + text.id, { nsfw: true })).data.error === "age"); check("odd dates are refused", (await a.api("/api/v2/age", { born: "2020-02-31" })).status === 400 && (await a.api("/api/v2/age", { born: "3000-01-01" })).status === 400);
  await a.api("/api/v2/age", { born: "1990-05-05" }); await b.api("/api/v2/age", { born: "1991-01-01" }); await c.api("/api/v2/age", { born: (new Date().getFullYear() - 12) + "-01-01" });
  await c.join(text.room); c.clear(); check("an adult can set it", (await a.api(base + "/channels/" + text.id, { nsfw: true })).status === 200); await wait(200); check("younger people are put out and no longer see it", c.got("room-closed").length === 1 && !(await c.list())[0].channels.some((x) => x.id === text.id) && (await c.open(text.link)).status === 404, c.ev.map((x) => x[0]));
  c.clear(); await a.send(text.room, { text: "for adults" }); await wait(200); check("…and hear nothing of it", !c.got("channel-ping").length && !c.got("push").length); check("adults come in", (await b.open(text.link)).data.nsfw === true);
  await stranger.api(base + "/join", {}); const q = await stranger.open(text.link); check("somebody never asked is asked", q.status === 403 && q.data.error === "age" && q.data.young === false, q); check("a child can't become an adult afterwards", (await c.api("/api/v2/age", { born: "1980-01-01" })).data.adult === false);
  const G = (await a.api("/api/groups", { name: "Wine" })).data.id, GR = "@grp:" + G; for (const u of [b, c]) { await a.api(`/api/groups/${G}/members`, { add: [u.login] }); const i = (await u.api("/api/v2/boot")).data.people.invites.find((x) => x.groupId === String(G)); await u.api(`/api/group-invites/${i.id}/accept`, {}); }
  await c.join(GR); c.clear(); await a.api("/api/groups/" + G, { nsfw: true }); await wait(200); const k = await c.open("/app/g/" + G); check("an 18+ group shuts for the younger, too", c.got("room-closed").length === 1 && k.data.error === "age" && k.data.young === true && (await c.join(GR)).error === "age" && (await c.send(GR, { text: "x" })).error === "no_access", k);
  c.clear(); await a.send(GR, { text: "hush" }); await wait(200); const cc = (await c.api("/api/v2/boot")).data.chats.find((x) => x.room === GR); check("…with nothing of it in their list", cc.nsfw && !cc.last && !cc.unread && !c.got("dm-ping").length && !c.got("push").length && (await b.open("/app/g/" + G)).data.nsfw === true, cc);
  await a.api(base, { listed: false }); await a.api(base + "/channels/" + text.id, { nsfw: false }); await stranger.api(base + "/leave", {}); stranger.sock.disconnect();
}

console.log("removing people");
await c.join(text.room); c.clear(); await b.api(base + "/bans", { login: c.login }); await wait(200); check("banned: out at once", c.got("room-closed").length === 1 && !(await c.list()).length); check("…and the link no longer works", (await c.api("/api/groups/redeem", { code: code2 })).data.status === "invalid"); await b.api(base + "/bans/" + c.login, undefined, "DELETE"); check("…until the ban is lifted", (await c.api("/api/groups/redeem", { code: code2 })).data.ok);
check("the owner can't just walk away", (await a.api(base + "/leave", {})).data.error === "sv_owner_leave");
r = await a.api("/api/account/delete", { password: "secret12" }); let now = (await b.api(base)).data; check("their account deleted: the server passes to the highest role", r.status === 200 && now.owner === b.login && now.members.length === 2, r); check("…their messages are gone, the bot's stay", !(await b.open(text.link)).data.msgs.some((x) => x.text === "hello den") && (await b.open(news.link)).data.msgs.length > 0);
c.clear(); await b.api(base, undefined, "DELETE"); await wait(250); check("deleting the server takes it from everyone", !(await c.list()).length && (await c.open(text.link)).status === 404 && c.got("servers-changed").length > 0);
const solo = (await d.api("/api/v2/servers", { name: "Solo" })).data; await d.api("/api/account/delete", { password: "secret12" }); check("a server with nobody left goes with its owner", (await b.api("/api/v2/servers/" + solo.id)).status === 404);
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
