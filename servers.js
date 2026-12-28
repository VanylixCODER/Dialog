// Servers: a group of people with text and voice channels, roles, invites, and webhook bots.
//
// A channel is a chat like any other: its room is "@ch:<server>.<channel>" (links.js) and messages, search, pins and
// files go through the same code. This file answers the only new question, "who may do what there", for server.js and
// v2.js, and holds the settings behind it. The app draws what it is told; every action is checked here again.
//
// Rights are a sum of PERM numbers. The role "everyone" counts for each member; the owner can do everything. Roles are in
// an order (pos): you can change roles and people below your own highest role only, and give only rights you have.
import crypto from "crypto";
import {
  loadServer, serverIdsOf, serversOwned, createServer, updateServer, deleteServer, dropChannelRoom, serverPic, hookPic, addServerMember, dropServerMember,
  addChannel, editChannel, deleteChannel, orderChannels, addRole, editRole, placeRole, deleteRole, setMemberRoles, addHook, editHook, deleteHook, hookServer,
  addServerInvite, serverInvites, serverInvite, useServerInvite, dropServerInvite, banFromServer, unbanFromServer, isServerBanned, serverBans, channelPings,
  lastMessagesFor, unreadCounts, messageHook, getUser, isAdult, serverBanner, serverStill, channelPic, listedServers, ownVoiceChannels, serverMessageCount, isBot, getPrefs, isBlockedBy,
  addCat, renameCat, deleteCat, orderCats, askIntoServer, serverAsks, serverAsked, dropServerAsk, readNotifications, roomLast,
} from "./db.js";
import { channelRoom, linkTo, parseRoom, toNew, parseLink } from "./links.js";

export const PERM = { manage: 1, channels: 2, roles: 4, hooks: 8, messages: 16, kick: 32, ban: 64, invite: 128, write: 256, join: 512, all: 1024, voice: 2048, admin: 4096 };
const EVERYTHING = 8191, FOR_ALL = PERM.invite | PERM.write | PERM.join | PERM.all, START = PERM.invite | PERM.write | PERM.join;
const MAX = { owned: 20, joined: 100, members: 1000, channels: 500, cats: 100, roles: 50, hooks: 100, invites: 50, seats: 999 };
const VOICES = new Set(["voice", "stage"]);   // a voice channel: everybody talks. A stage ("auditorium"): a few speak, the rest listen and may ask to speak

// One process serves everyone, so a server's people and rules are kept in memory and thrown away on every change.
const known = new Map();
export function serverState(id) {
  id = Number(id); let p = known.get(id);
  if (!p) { p = loadServer(id).then((s) => { if (!s) known.delete(id); return s; }, (e) => { known.delete(id); throw e; }); known.set(id, p); if (known.size > 500) known.delete(known.keys().next().value); }
  return p;
}
const forget = (id) => known.delete(Number(id));
export async function forgetPerson(login) { for (const id of await serverIdsOf(login)) forget(id); }   // their name is in there

const rightsOf = (s, login) => {
  const m = s.members.get(login); if (!m) return 0; if (s.owner === login) return EVERYTHING;
  const p = s.roles.reduce((a, r) => (r.everyone || m.roles.has(r.id) ? a | r.perms : a), 0); return p & PERM.admin ? EVERYTHING : p;
};
const topOf = (s, login) => (s.owner === login ? Infinity : s.roles.reduce((a, r) => (s.members.get(login)?.roles.has(r.id) ? Math.max(a, r.pos) : a), 0));
const listed = (s, login, list) => !list || list.some((r) => s.members.get(login)?.roles.has(r));
const seesIn = (s, login, c) => { const p = rightsOf(s, login); return s.members.has(login) && (!!(p & PERM.admin) || listed(s, login, c.sees)); };
// 18+ (a channel, or the whole server): it opens only for people who said they are adults. Someone younger doesn't even see it; someone never
// asked sees it closed, and the app asks.
const rough = (s, c) => s.nsfw || c.nsfw, shownIn = (s, login, c) => seesIn(s, login, c) && !(rough(s, c) && s.members.get(login).adult === false), opensIn = (s, login, c) => seesIn(s, login, c) && (!rough(s, c) || s.members.get(login).adult === true);
// Whoever looks after the channels or their webhook bots can write in them as well.
// Webhook bots of this channel that `login` may write as: all of them with that right, else those given to one of their roles.
const speaksAs = (s, login, c) => (opensIn(s, login, c) ? s.hooks.filter((h) => h.channel === c.id && (rightsOf(s, login) & PERM.hooks || h.uses.some((r) => s.members.get(login).roles.has(r)))) : []);
const writesIn = (s, login, c) => { const p = rightsOf(s, login); return opensIn(s, login, c) && (!!(p & (PERM.channels | PERM.hooks)) || (!!(p & PERM.write) && listed(s, login, c.writes))); };

// ---------- questions from the rest of the server ----------
async function at(room) { const r = parseRoom(room); if (r?.kind !== "server") return null; const s = await serverState(r.server), c = s?.channels.find((x) => x.id === Number(r.id)); return c ? { s, c } : null; }
export const isChannel = (room) => typeof room === "string" && room.startsWith("@ch:");
export async function seesChannel(login, room) { const x = await at(room); return !!x && opensIn(x.s, login, x.c); }
// Theirs, but 18+ and they never said how old they are.
export async function asksAge(login, room) { const x = await at(room); return !!x && shownIn(x.s, login, x.c) && !opensIn(x.s, login, x.c); }
export async function writesChannel(login, room) { const x = await at(room); return !!x && writesIn(x.s, login, x.c); }
export async function mayInChannel(login, room, perm) { const x = await at(room); return !!x && opensIn(x.s, login, x.c) && !!(rightsOf(x.s, login) & perm); }
// May they walk in, and what may they do there: `mod` keeps order (and isn't kept out by a full channel), `speaks` needn't ask in an auditorium. null = no.
export async function voiceSeat(login, room) {
  const x = await at(room); if (!x || !VOICES.has(x.c.kind) || !opensIn(x.s, login, x.c)) return null; const p = rightsOf(x.s, login), mod = !!(p & PERM.voice);
  return p & PERM.join ? { stage: x.c.kind === "stage", seats: x.c.seats, mod, speaks: mod || !!(x.c.speaks?.length && listed(x.s, login, x.c.speaks)) } : null;
}
export async function outranks(login, other, room) { const x = await at(room); return !!x && topOf(x.s, login) > topOf(x.s, other); }
export async function channelPeople(room) { const x = await at(room); return x ? [...x.s.members].filter(([l, m]) => !m.bot && opensIn(x.s, l, x.c)).map(([l]) => l) : []; }
export async function channelBots(room) { const x = await at(room); return x ? [...x.s.members].filter(([l, m]) => m.bot && opensIn(x.s, l, x.c)).map(([l]) => l) : []; }
export async function channelName(room) { const x = await at(room); return x ? `#${x.c.name} · ${x.s.name}` : ""; }
// "all", "mentions" or "none": what of this server a person wants to be told about. Mentions, unless they chose.
export const levelOf = (prefs, room) => ({ all: "all", none: "none" })[(prefs.servers || {})[parseRoom(room)?.server]] || "mentions";
export async function channelRights(login, room) {
  const x = await at(room), p = rightsOf(x.s, login), own = writesIn(x.s, login, x.c), post = own || speaksAs(x.s, login, x.c).length > 0;
  return { post, asOnly: post && !own, why: post ? "" : "role", call: VOICES.has(x.c.kind) && !!(p & PERM.join), pin: !!(p & PERM.messages), manage: !!(p & PERM.channels), invite: !!(p & PERM.invite), moderate: !!(p & PERM.messages), hooks: !!(p & PERM.hooks), all: !!(p & PERM.all), voice: !!(p & PERM.voice) };
}
const colorOf = (s, login) => s.roles.find((r) => r.color && s.members.get(login)?.roles.has(r.id))?.color || "";
export async function channelHeader(room, status, login) {
  const { s, c } = await at(room), people = [...s.members].filter(([l]) => seesIn(s, l, c));
  return { kind: "server", id: String(c.id), name: c.name, about: c.topic, voice: VOICES.has(c.kind), stage: c.kind === "stage", emoji: c.emoji, pic: c.pic ? String(c.id) : "", nsfw: rough(s, c), server: { id: String(s.id), name: s.name, about: s.about, pic: s.pic, banner: s.banner }, owner: s.owner,
    members: people.map(([l, m]) => { const top = s.roles.find((r) => !r.everyone && m.roles.has(r.id)); return { login: l, name: m.name, bot: m.bot || undefined, status: status(l), color: colorOf(s, l) || undefined, role: top?.name }; }),
    hooks: speaksAs(s, login, c).map((h) => ({ id: h.id, name: h.name })) };
}
// The webhook bot `login` wants to speak as here, or null.
export async function speakAs(login, room, hook) { const x = await at(room), h = x && speaksAs(x.s, login, x.c).find((k) => k.id === Number(hook)); return h ? { id: h.id, name: h.name } : null; }
// May `login` change or remove what this webhook bot said? Also after the bot itself is gone, for those who manage them.
export const keepsHook = async (login, room, hook) => (await mayInChannel(login, room, PERM.hooks)) || !!(await speakAs(login, room, hook));

// ---------- routes ----------
let told = null, voiceEmptied = null;
// Nobody is in this voice channel any more (server.js). `ms`: how long to wait for somebody to come back.
export const voiceEmpty = (room, ms) => voiceEmptied?.(room, ms);
// After an account was deleted (eraseAccount): the servers it was in have changed hands or are gone.
// A deleted bot is in no server any more.
export const botServers = (login) => serverIdsOf(login);
export async function serversErased(gone) { for (const id of gone.goneServers) forget(id); for (const id of gone.servers) { forget(id); const s = await serverState(id); if (s && told) told(s.members.keys(), id); } }

export function mountServers(app, route, d) {
  const { notifyUser, sendPic } = d;
  const tell = (told = (logins, id) => { for (const l of new Set(logins)) notifyUser(l, "servers-changed", { id: String(id) }); });
  const bad = (res, error, code = 400) => res.status(code).json({ error });
  const line = (v, max) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
  const nameOf = (v, max) => line(v, max).replace(/^#+\s*/, "");
  const room = (s, c) => channelRoom(s.id, c.id);
  // Change something, then put out whoever can no longer see a channel they had open, and tell everyone's app to look again.
  async function change(s, work) {
    try { await work(); } finally { forget(s.id); }
    const now = await serverState(s.id);
    for (const c of s.channels) { const n = now?.channels.find((x) => x.id === c.id); for (const l of s.members.keys()) if (opensIn(s, l, c) && !(n && opensIn(now, l, n))) d.evict(l, room(s, c)); }
    tell([...s.members.keys(), ...(now ? now.members.keys() : [])], s.id); return now;
  }
  // `need`: the right this takes (0 = just be a member). Someone who isn't in the server gets the same answer as for one that doesn't exist.
  const inside = (method, path, need, fn) => route(method, "/api/v2/servers/:id" + path, async (req, res, me) => {
    const s = /^[1-9]\d{0,14}$/.test(req.params.id) ? await serverState(req.params.id) : null;
    if (!s || !s.members.has(me.login)) return bad(res, "not_found", 404);
    const p = rightsOf(s, me.login); if (need && !(p & need)) return bad(res, "forbidden", 403);
    return fn({ s, p, top: topOf(s, me.login), me, body: req.body || {}, params: req.params }, res);
  });
  const channel = (x, res) => { const c = x.s.channels.find((k) => k.id === Number(x.params.cid)); if (c && shownIn(x.s, x.me.login, c)) return c; bad(res, "not_found", 404); return null; };

  const online = (s) => [...s.members.keys()].filter((l) => !["offline", "invisible"].includes(d.effectiveStatus(l))).length;
  // Everything the list in the app shows: my servers, their channels, what's unread, who is talking where.
  async function list(me) {
    const [all, push, pings] = await Promise.all([serverIdsOf(me.login).then((l) => Promise.all(l.map(serverState))), d.prefsFor(me.login), channelPings(me.login)]);
    const mine = all.filter((s) => s?.members.has(me.login)).map((s) => ({ s, channels: s.channels.filter((c) => shownIn(s, me.login, c)) })), rooms = mine.flatMap(({ s, channels }) => channels.map((c) => room(s, c)));
    const [unread, lasts] = rooms.length ? await Promise.all([unreadCounts(me.login, rooms), lastMessagesFor(rooms, me.login)]) : [{}, []], ts = new Map(lasts.map((m) => [m.room, Number(m.ts)])), muted = push.muted || {};
    return mine.map(({ s, channels }) => {
      const p = rightsOf(s, me.login);
      // A heading with nothing under it that I may see stays out, unless I look after the channels.
      const cats = s.cats.filter((k) => p & PERM.channels || channels.some((c) => c.cat === k.id)), word = new Map(s.cats.map((k) => [k.id, k.name]));
      return { id: String(s.id), name: s.name, about: s.about, members: s.members.size, online: online(s), pic: s.pic, banner: s.banner, nsfw: s.nsfw, owner: s.owner === me.login, perms: p, level: levelOf(push, `@ch:${s.id}.1`), cats, channels: channels.map((c) => {
        const r = room(s, c), until = muted[r];
        return { id: String(c.id), room: r, link: toNew(parseLink(linkTo(r, me.login), me.login)), voice: VOICES.has(c.kind), stage: c.kind === "stage" || undefined, seats: c.seats || undefined, speaks: c.kind === "stage" ? !!(p & PERM.voice) || !!(c.speaks?.length && listed(s, me.login, c.speaks)) : undefined, name: c.name, topic: c.topic, in: c.cat, cat: word.get(c.cat) || null, closed: !!c.sees, emoji: c.emoji, pic: c.pic, nsfw: rough(s, c), locked: !opensIn(s, me.login, c), own: c.owner ?? undefined, write: writesIn(s, me.login, c), join: !!(p & PERM.join),
          unread: unread[r] || 0, pings: pings[r] || 0, ts: ts.get(r) || 0, muted: until !== undefined && (until === 0 || until > Date.now()), people: VOICES.has(c.kind) ? d.inVoice(r) : [] };
      }) };
    });
  }
  route("get", "/api/v2/servers", async (req, res, me) => res.json({ servers: await list(me) }));
  route("post", "/api/v2/servers", async (req, res, me) => {
    const b = req.body || {}, name = line(b.name, 64); if (!name) return bad(res, "sv_name");
    if (b.avatar && !d.okImage(b.avatar)) return bad(res, "bad_image");
    if ((await serversOwned(me.login)) >= MAX.owned || (await serverIdsOf(me.login)).length >= MAX.joined) return bad(res, "sv_limit");
    if (d.limited("sv:" + me.login, 10, 3600e3)) return bad(res, "rate_limited", 429);
    // The first channels are named in the language of whoever makes the server.
    const r = await createServer({ name, owner: me.login, avatar: b.avatar || null, perms: START, everyone: nameOf(b.everyone, 48) || "everyone", text: nameOf(b.text, 48) || "general", voice: nameOf(b.voice, 48) || "Lounge" });
    tell([me.login], r.id); res.json({ id: String(r.id), link: `/app/s/${r.id}/${r.channel}` });
  });
  // The settings window. Each part is there only for those who may use it.
  inside("get", "", 0, async ({ s, p, top, me }, res) => {
    const boss = (x) => !!(p & x), sees = s.channels.filter((c) => shownIn(s, me.login, c)), ok = new Set(sees.map((c) => c.id));
    res.json({ id: String(s.id), name: s.name, about: s.about, pic: s.pic, banner: s.banner, moving: s.moving, made: s.made, listed: s.listed, nsfw: s.nsfw, owner: s.owner, perms: p, cats: s.cats, top: top === Infinity ? 1e9 : top, everything: EVERYTHING, forAll: FOR_ALL,
      roles: s.roles.map((r) => ({ id: r.id, name: r.name, color: r.color || "", pos: r.pos, perms: r.perms, everyone: r.everyone })),
      channels: sees.map((c) => ({ id: c.id, voice: VOICES.has(c.kind), stage: c.kind === "stage", seats: c.seats, speaks: c.speaks, name: c.name, topic: c.topic, cat: c.cat, sees: c.sees, writes: c.writes, emoji: c.emoji, pic: c.pic, nsfw: c.nsfw, own: c.owner ?? undefined })),
      members: [...s.members].map(([login, m]) => ({ login, name: m.name, bot: m.bot || undefined, joined: m.joined, status: d.effectiveStatus(login), roles: [...m.roles], top: s.owner === login ? 1e9 : topOf(s, login) })),
      hooks: boss(PERM.hooks) ? s.hooks.filter((h) => ok.has(h.channel)).map((h) => ({ id: h.id, channel: h.channel, name: h.name, about: h.about, uses: h.uses, pic: h.pic, creator: h.creator, at: h.at, url: `${d.origin}/api/webhook/${h.id}/${h.secret}` })) : [],
      bans: boss(PERM.ban) ? await serverBans(s.id) : [], invites: boss(PERM.manage) ? await serverInvites(s.id) : [] });
  });
  const picture = (s, id) => { for (const l of s.members.keys()) notifyUser(l, "server-pic", { id }); };
  inside("post", "", PERM.manage, async ({ s, me, body: b }, res) => {
    const p = {};
    if (b.name !== undefined) { p.name = line(b.name, 64); if (!p.name) return bad(res, "sv_name"); }
    if (b.about !== undefined) p.about = String(b.about).trim().slice(0, 300) || null;
    if (b.avatar !== undefined) { if (!d.okImage(b.avatar)) return bad(res, "bad_image"); p.avatar = b.avatar || null; }
    if (b.banner !== undefined) { if (!d.okImage(b.banner)) return bad(res, "bad_image"); p.banner = b.banner || null;
      // A moving banner comes with a picture that stands still, for the places where many are shown.
      p.banner_still = null; if (b.banner && b.still) { if (!d.okImage(b.still)) return bad(res, "bad_image"); p.banner_still = b.still; } }
    if (typeof b.listed === "boolean") p.listed = b.listed ? 1 : 0;
    if (typeof b.nsfw === "boolean") { if (b.nsfw && !(await isAdult(me.login))) return bad(res, "age", 403); p.nsfw = b.nsfw ? 1 : 0; }
    const now = await change(s, () => updateServer(s.id, p)); for (const [k, x] of [["avatar", "s"], ["banner", "b"]]) if (p[k] !== undefined) picture(now, x + s.id);
    res.json({ ok: true });
  });
  inside("delete", "", 0, async ({ s, me }, res) => {
    if (s.owner !== me.login) return bad(res, "forbidden", 403);
    await change(s, () => deleteServer(s.id)); for (const c of s.channels) await dropChannelRoom(room(s, c));
    res.json({ ok: true });
  });
  inside("post", "/leave", 0, async ({ s, me }, res) => {
    if (s.owner === me.login) return bad(res, "sv_owner_leave");
    await change(s, () => dropServerMember(s.id, me.login)); res.json({ ok: true });
  });
  inside("post", "/owner", 0, async ({ s, me, body }, res) => {
    const to = String(body.login || ""); if (s.owner !== me.login) return bad(res, "forbidden", 403); if (!s.members.has(to) || to === me.login || s.members.get(to).bot) return bad(res, "bad_input");
    await change(s, () => updateServer(s.id, { owner: to })); res.json({ ok: true });
  });
  inside("post", "/notify", 0, async ({ s, me, body }, res) => {
    if (!["all", "mentions", "none"].includes(body.level)) return bad(res, "bad_input");
    const p = { ...(await d.prefsFor(me.login)) }; p.servers = { ...(p.servers || {}) }; if (body.level === "mentions") delete p.servers[s.id]; else p.servers[s.id] = body.level;
    await d.savePushPrefs(me.login, p); tell([me.login], s.id); res.json({ ok: true });
  });

  inside("get", "/stats", PERM.manage, async ({ s }, res) => {
    const all = [...s.members.values()], bots = all.filter((m) => m.bot).length, voice = s.channels.filter((c) => VOICES.has(c.kind)).length;
    res.json({ people: all.length - bots, bots: bots + s.hooks.length, text: s.channels.length - voice, voice, messages: await serverMessageCount(s.id), roles: s.roles.filter((r) => !r.everyone).length, bans: (await serverBans(s.id)).length });
  });

  // ---------- Discover ----------
  // Servers whose owner listed them. 18+ ones aren't shown to anyone known to be younger.
  route("get", "/api/v2/discover", async (req, res, me) => {
    const adult = await isAdult(me.login), all = (await Promise.all((await listedServers()).map(serverState))).filter((s) => s && !(s.nsfw && adult === false));
    // "Active" says only that somebody wrote in a channel open to everyone, and when.
    const open = all.flatMap((s) => s.channels.filter((c) => !c.sees && !c.nsfw).map((c) => room(s, c))), last = await roomLast(open), heard = (s) => Math.max(0, ...s.channels.map((c) => last[room(s, c)] || 0));
    res.json({ servers: all.map((s) => ({ id: String(s.id), name: s.name, about: s.about, pic: s.pic, banner: s.banner, nsfw: s.nsfw, members: s.members.size, online: online(s), created: s.made, active: heard(s), link: s.members.has(me.login) ? start(s, me.login).replace("/go/", "/app/") : "" })) });
  });
  route("post", "/api/v2/servers/:id/join", async (req, res, me) => {
    const s = /^[1-9]\d{0,14}$/.test(req.params.id) ? await serverState(req.params.id) : null; if (!s?.listed && !s?.members.has(me.login)) return bad(res, "not_found", 404);
    if (s.nsfw && (await isAdult(me.login)) !== true) return bad(res, "age", 403);
    const r = await enter(s, me); return r.ok ? res.json({ ok: true, link: r.link.replace("/go/", "/app/") }) : bad(res, r.status === "used_up" ? "sv_full" : "not_found", r.status === "used_up" ? 400 : 404);
  });

  // ---------- a voice channel of your own ----------
  // As many as somebody likes: each goes when it's empty. One of theirs that nobody is in yet is used again.
  const dropOwn = async (id, sid) => { const s = await serverState(sid), c = s?.channels.find((x) => x.id === Number(id)); if (!c || c.owner === null || d.inVoice(room(s, c)).length) return; await change(s, () => deleteChannel(c.id)); await dropChannelRoom(room(s, c)); };
  const later = (id, sid, ms) => setTimeout(() => dropOwn(id, sid).catch((e) => console.error("own voice", e.message)), ms).unref();
  voiceEmptied = (r, wait) => { const x = parseRoom(r); if (x?.kind === "server") later(x.id, x.server, wait); };
  setTimeout(() => ownVoiceChannels().then((l) => { for (const c of l) later(c.id, c.server, 0); }).catch(() => {}), d.voiceSweepMs || 120e3).unref();   // left over from before a restart
  inside("post", "/voice", PERM.join, async ({ s, me, body }, res) => {
    const old = s.channels.find((c) => c.owner === me.login && !d.inVoice(room(s, c)).length); if (old) return res.json({ room: room(s, old), name: old.name, old: true });
    if (s.channels.length >= MAX.channels) return bad(res, "sv_limit"); if (d.limited("svv:" + me.login, 20, 600e3)) return bad(res, "rate_limited", 429);
    const name = nameOf(body.name, 48) || line(me.name, 48); let id;
    // Two presses at once: the second one finds the first one's channel.
    if (making.has(s.id + me.login)) return bad(res, "rate_limited", 429); making.add(s.id + me.login);
    try { await change(s, async () => { id = await addChannel(s.id, { kind: "voice", name, topic: null, cat: (s.cats.find((k) => k.std === "voice")?.id ?? s.channels.find((c) => VOICES.has(c.kind))?.cat) || null, sees: null, writes: null, owner: me.login }); }); } finally { making.delete(s.id + me.login); }
    later(id, s.id, 45e3); res.json({ room: channelRoom(s.id, id), name });
  });
  const making = new Set();

  // ---------- channels ----------
  // A list of roles, or null for everyone. Roles that don't exist are dropped; an empty list means "only those who manage it".
  const some = (s, v) => (v === null || v === undefined || !Array.isArray(v) ? null : [...new Set(v.map(Number))].filter((id) => s.roles.some((r) => r.id === id && !r.everyone)));
  const channelOf = (s, b, old = {}) => ({ name: b.name === undefined ? old.name : nameOf(b.name, 48), topic: b.topic === undefined ? old.topic || null : line(b.topic, 200) || null, cat: b.cat === undefined ? old.cat || null : s.cats.find((k) => k.id === Number(b.cat))?.id || null,
    seats: b.seats === undefined ? old.seats || 0 : Math.max(0, Math.min(MAX.seats, Math.floor(Number(b.seats)) || 0)), speaks: b.speaks === undefined ? old.speaks || null : some(s, b.speaks),
    sees: b.sees === undefined ? old.sees || null : some(s, b.sees), writes: b.writes === undefined ? old.writes || null : some(s, b.writes), nsfw: b.nsfw === undefined ? !!old.nsfw : !!b.nsfw, icon: b.icon === undefined ? undefined : b.icon || null });
  // An icon is one emoji or a small picture.
  const badIcon = (v) => v && !(typeof v === "string" && ((v.length <= 24 && /^(\p{RI}\p{RI}|[#*\d]\uFE0F?\u20E3|\p{Extended_Pictographic}[\p{Extended_Pictographic}\p{M}\u200D\uFE0F\u{E0020}-\u{E007F}\u{1F3FB}-\u{1F3FF}]*)$/u.test(v)) || (v.length < 400000 && d.okImage(v))));
  const wrong = async (b, me, old) => (badIcon(b.icon) ? "bad_image" : b.nsfw && !old?.nsfw && !(await isAdult(me.login)) ? "age" : "");
  inside("post", "/channels", PERM.channels, async ({ s, me, body }, res) => {
    const no = await wrong(body, me); if (no) return bad(res, no, no === "age" ? 403 : 400);
    const c = { ...channelOf(s, body), kind: body.stage ? "stage" : body.voice ? "voice" : "text" }; if (!c.name) return bad(res, "sv_name"); if (s.channels.length >= MAX.channels) return bad(res, "sv_limit");
    let id; await change(s, async () => { id = await addChannel(s.id, c); }); res.json({ id: String(id), link: `/app/s/${s.id}/${id}` });
  });
  inside("post", "/channels/:cid", PERM.channels, async (x, res) => {
    const old = channel(x, res); if (!old) return; const c = channelOf(x.s, x.body, old); if (!c.name) return bad(res, "sv_name"); const no = await wrong(x.body, x.me, old); if (no) return bad(res, no, no === "age" ? 403 : 400);
    const now = await change(x.s, () => editChannel(old.id, c)); if (x.body.icon !== undefined) picture(now, "c" + old.id); res.json({ ok: true });
  });
  inside("delete", "/channels/:cid", PERM.channels, async (x, res) => {
    const c = channel(x, res); if (!c) return;
    await change(x.s, () => deleteChannel(c.id)); await dropChannelRoom(room(x.s, c)); res.json({ ok: true });
  });
  // Headings: the two a server starts with are like any other, they can be renamed and removed. Channels under a removed one stay, above the rest.
  const heading = (x, res) => x.s.cats.find((k) => k.id === Number(x.params.kid)) || (bad(res, "not_found", 404), null);
  inside("post", "/cats", PERM.channels, async ({ s, body }, res) => {
    const name = line(body.name, 48); if (!name) return bad(res, "sv_name"); if (s.cats.length >= MAX.cats) return bad(res, "sv_limit");
    let id; await change(s, async () => { id = await addCat(s.id, name); }); res.json({ id });
  });
  inside("post", "/cats/:kid", PERM.channels, async (x, res) => { const k = heading(x, res), name = line(x.body.name, 48); if (!k) return; if (!name) return bad(res, "sv_name"); await change(x.s, () => renameCat(k.id, name)); res.json({ ok: true }); });
  inside("delete", "/cats/:kid", PERM.channels, async (x, res) => { const k = heading(x, res); if (!k) return; await change(x.s, () => deleteCat(k.id)); res.json({ ok: true }); });
  // { cats: [id], channels: [{ id, cat }] }: everything I see, in the order I want. What is hidden from me keeps its place and heading.
  inside("post", "/layout", PERM.channels, async ({ s, me, body }, res) => {
    const mine = new Set(s.channels.filter((c) => shownIn(s, me.login, c)).map((c) => c.id)), want = (Array.isArray(body.channels) ? body.channels : []).map((c) => ({ id: Number(c?.id), cat: c?.cat ? Number(c.cat) : null })), cats = (Array.isArray(body.cats) ? body.cats : []).map(Number), has = new Set(s.cats.map((k) => k.id));
    if (want.length !== mine.size || new Set(want.map((c) => c.id)).size !== want.length || want.some((c) => !mine.has(c.id) || (c.cat && !has.has(c.cat))) || cats.length !== has.size || new Set(cats).size !== cats.length || cats.some((k) => !has.has(k))) return bad(res, "bad_input");
    let i = 0; await change(s, async () => { await orderCats(s.id, cats); await orderChannels(s.id, s.channels.map((c) => (mine.has(c.id) ? want[i++] : { id: c.id, cat: c.cat }))); }); res.json({ ok: true });
  });

  // ---------- roles and people ----------
  const roleOf = (x, res) => { const r = x.s.roles.find((k) => k.id === Number(x.params.rid)); if (!r) { bad(res, "not_found", 404); return null; } if (r.pos >= x.top) { bad(res, "sv_rank", 403); return null; } return r; };
  const color = (v) => (/^#[0-9a-f]{6}$/i.test(v || "") ? v.toLowerCase() : null), sum = (v) => (Number(v) | 0) & EVERYTHING;
  inside("post", "/roles", PERM.roles, async ({ s, p, top, body }, res) => {
    const name = line(body.name, 48).replace(/^@+/, ""), perms = sum(body.perms); if (!name) return bad(res, "sv_name"); if (s.roles.length >= MAX.roles) return bad(res, "sv_limit"); if (perms & ~p) return bad(res, "sv_rank", 403);
    // A new role starts at the bottom, just above "everyone"; the others move up one.
    if (top < 1) return bad(res, "sv_rank", 403);
    let id; await change(s, async () => { for (const r of s.roles) if (!r.everyone) await placeRole(r.id, r.pos + 1); id = await addRole(s.id, { name, color: color(body.color), pos: 1, perms }); }); res.json({ id });
  });
  inside("post", "/roles/:rid", PERM.roles, async (x, res) => {
    const r = roleOf(x, res), b = x.body; if (!r) return; const n = { name: b.name === undefined ? r.name : line(b.name, 48).replace(/^@+/, ""), color: b.color === undefined ? r.color : color(b.color), perms: b.perms === undefined ? r.perms : sum(b.perms) };
    if (!n.name) return bad(res, "sv_name"); if (r.everyone) { n.perms &= FOR_ALL; n.color = null; } if ((n.perms ^ r.perms) & ~x.p) return bad(res, "sv_rank", 403);
    await change(x.s, () => editRole(r.id, n)); res.json({ ok: true });
  });
  inside("post", "/roles/:rid/move", PERM.roles, async (x, res) => {
    const r = roleOf(x, res); if (!r) return; const l = x.s.roles.filter((k) => !k.everyone), i = l.indexOf(r), o = l[i + (x.body.up ? -1 : 1)];   // highest first
    if (r.everyone || !o) return bad(res, "bad_input"); if (o.pos >= x.top) return bad(res, "sv_rank", 403);
    l[i] = o; l[i + (x.body.up ? -1 : 1)] = r; await change(x.s, async () => { for (const [n, k] of l.entries()) await placeRole(k.id, l.length - n); }); res.json({ ok: true });
  });
  inside("delete", "/roles/:rid", PERM.roles, async (x, res) => {
    const r = roleOf(x, res); if (!r) return; if (r.everyone) return bad(res, "bad_input");
    // Taken out of the channels' lists too. A list that becomes empty stays: a closed channel must not open by itself.
    await change(x.s, async () => { for (const c of x.s.channels) if (c.sees?.includes(r.id) || c.writes?.includes(r.id)) await editChannel(c.id, { ...c, topic: c.topic || null, cat: c.cat || null, sees: c.sees && c.sees.filter((k) => k !== r.id), writes: c.writes && c.writes.filter((k) => k !== r.id) }); await deleteRole(r.id); });
    res.json({ ok: true });
  });
  inside("post", "/members/:login", PERM.roles, async ({ s, top, params, body }, res) => {
    const m = s.members.get(params.login); if (!m) return bad(res, "not_found", 404); const want = new Set((Array.isArray(body.roles) ? body.roles : []).map(Number)), real = s.roles.filter((r) => !r.everyone);
    if (real.some((r) => want.has(r.id) !== m.roles.has(r.id) && r.pos >= top)) return bad(res, "sv_rank", 403);   // only what changes has to be below me
    await change(s, () => setMemberRoles(s.id, params.login, real.filter((r) => want.has(r.id)).map((r) => r.id))); res.json({ ok: true });
  });
  const remove = async ({ s, top, me }, login, res, also) => {
    if (login === me.login || s.owner === login) return bad(res, "forbidden", 403); if (s.members.has(login) && topOf(s, login) >= top) return bad(res, "sv_rank", 403);
    await change(s, async () => { await also?.(); await dropServerMember(s.id, login); }); res.json({ ok: true });
  };
  inside("delete", "/members/:login", PERM.kick, async (x, res) => (x.s.members.has(x.params.login) ? remove(x, x.params.login, res) : bad(res, "not_found", 404)));
  inside("post", "/bans", PERM.ban, async (x, res) => { const l = String(x.body.login || "").toLowerCase().replace(/^@/, ""); if (!(await getUser(l))) return bad(res, "not_found", 404); return remove(x, l, res, () => banFromServer(x.s.id, l, x.me.login)); });
  inside("delete", "/bans/:login", PERM.ban, async ({ s, params }, res) => { await unbanFromServer(s.id, params.login); res.json({ ok: true }); });

  // A normal bot (one with a program behind it) joins like a member and gets roles like one. Only the owner and admins let one in.
  inside("post", "/bots", PERM.admin, async ({ s, me, body }, res) => {
    const l = String(body.login || "").toLowerCase().trim().replace(/^@/, ""); if (!(await isBot(l))) return bad(res, "sv_no_bot", 404);
    if (s.members.has(l)) return res.json({ ok: true, login: l }); if (await isServerBanned(s.id, l)) return bad(res, "sv_banned"); if (s.members.size >= MAX.members) return bad(res, "sv_limit"); if (d.limited("svb:" + me.login, 30, 3600e3)) return bad(res, "rate_limited", 429);
    await change(s, () => addServerMember(s.id, l)); res.json({ ok: true, login: l });
  });

  // ---------- invites ----------
  // Somebody by name: it waits under their Requests, with an alert. "Friends can add me to groups" switched off means nobody may ask.
  inside("get", "/asks", PERM.invite, async ({ s }, res) => res.json({ logins: await serverAsked(s.id) }));
  inside("post", "/asks", PERM.invite, async ({ s, me, body }, res) => {
    const l = String(body.login || "").toLowerCase().trim().replace(/^@/, ""), u = await getUser(l); if (!u || (await isBot(l))) return bad(res, "not_found", 404);
    if (s.members.has(l)) return bad(res, "sv_in"); if ((await isServerBanned(s.id, l))) return bad(res, "sv_banned");
    if (!(await getPrefs(l)).groupAdd || (await isBlockedBy(me.login, l)) || (await isBlockedBy(l, me.login))) return bad(res, "sv_ask_no", 403);
    if (d.limited("sva:" + me.login, 60, 3600e3)) return bad(res, "rate_limited", 429);
    if (await askIntoServer(s.id, l, me.login)) {
      notifyUser(l, "group-invite", { server: String(s.id) }); const what = { kind: "invite", title: s.name, body: me.name + " invited you to a server" };
      d.alertUser(l, { ...what, actor: me.login, room: "@sv:" + s.id, link: "/go/people/requests" }, { ...what, room: "", icon: `${d.origin}/api/server-avatar/${s.id}` });
    }
    res.json({ ok: true });
  });
  route("post", "/api/v2/server-asks/:id/:answer", async (req, res, me) => {
    const id = Number(req.params.id) || 0, a = req.params.answer; if (!["accept", "decline"].includes(a)) return bad(res, "bad_input"); if (!(await dropServerAsk(id, me.login))) return bad(res, "not_found", 404);
    readNotifications(me.login, { kind: "invite", room: "@sv:" + id }).then(() => notifyUser(me.login, "notif-read", { room: "@sv:" + id })).catch(() => {}); notifyUser(me.login, "chats-changed", {}); if (a === "decline") return res.json({ ok: true });
    const s = await serverState(id), r = s && (await enter(s, me)); return r?.ok ? res.json({ ok: true, link: r.link.replace("/go/", "/app/"), id: String(id) }) : bad(res, "not_found", 404);
  });
  inside("post", "/invites", PERM.invite, async ({ s, me, body }, res) => {
    if (d.limited("svi:" + me.login, 40, 3600e3) || (await serverInvites(s.id)).length >= MAX.invites * 2) return bad(res, "rate_limited", 429);
    const code = d.genInviteCode(), days = Math.max(0, Math.min(365, Number(body.days) || 0)), max = Math.max(0, Math.min(9999, Math.floor(Number(body.max) || 0))) || null;
    await addServerInvite(s.id, me.login, d.hashInviteCode(code), max, days ? Date.now() + days * 864e5 : null); res.json({ code, link: `${d.origin}/invite/${code}` });
  });
  inside("delete", "/invites/:iid", PERM.manage, async ({ s, params }, res) => { await dropServerInvite(s.id, Number(params.iid) || 0); res.json({ ok: true }); });

  // ---------- webhook bots ----------
  // Not a user and not a bot: a name and a picture. A program posts to its address, or an admin writes as it in the app.
  const hookOf = (x, res) => { const h = x.s.hooks.find((k) => k.id === Number(x.params.hid)), c = h && x.s.channels.find((k) => k.id === h.channel); if (h && c && seesIn(x.s, x.me.login, c)) return h; bad(res, "not_found", 404); return null; };
  const secret = () => crypto.randomBytes(16).toString("hex");
  inside("post", "/hooks", PERM.hooks, async (x, res) => {
    const b = x.body, name = line(b.name, 64), c = channel({ ...x, params: { cid: b.channel } }, res); if (!c) return; if (!name) return bad(res, "sv_name"); if (b.avatar && !d.okImage(b.avatar)) return bad(res, "bad_image"); if (x.s.hooks.length >= MAX.hooks) return bad(res, "sv_limit");
    let id; await change(x.s, async () => { id = await addHook({ server: x.s.id, channel: c.id, name, avatar: b.avatar, about: line(b.about, 200), uses: some(x.s, b.uses) || [], secret: secret(), creator: x.me.login }); }); res.json({ id });
  });
  inside("post", "/hooks/:hid", PERM.hooks, async (x, res) => {
    const h = hookOf(x, res), b = x.body, p = {}; if (!h) return;
    if (b.name !== undefined) { p.name = line(b.name, 64); if (!p.name) return bad(res, "sv_name"); }
    if (b.avatar !== undefined) { if (!d.okImage(b.avatar)) return bad(res, "bad_image"); p.avatar = b.avatar || null; }
    if (b.channel !== undefined) { const c = channel({ ...x, params: { cid: b.channel } }, res); if (!c) return; p.channel = c.id; }
    if (b.about !== undefined) p.about = line(b.about, 200) || null; if (b.uses !== undefined) p.uses = JSON.stringify(some(x.s, b.uses) || []);
    if (b.renew) p.secret = secret();
    const now = await change(x.s, () => editHook(h.id, p)); if (p.avatar !== undefined) for (const l of now.members.keys()) notifyUser(l, "server-pic", { id: "h" + h.id });
    res.json({ ok: true });
  });
  inside("delete", "/hooks/:hid", PERM.hooks, async (x, res) => { const h = hookOf(x, res); if (!h) return; await change(x.s, () => deleteHook(h.id)); res.json({ ok: true }); });
  // The card behind a webhook bot's message: the bot, never the person who typed. Nobody is told that, admins included.
  route("get", "/api/v2/hook-card", async (req, res, me) => {
    const m = await messageHook(req.query.m); if (!m?.hook || !(await seesChannel(me.login, m.room))) return bad(res, "not_found", 404);
    const { s, c } = await at(m.room), h = s.hooks.find((k) => k.id === Number(m.hook));
    res.json({ id: Number(m.hook), name: h?.name || m.name, about: h?.about || "", server: s.name, serverId: String(s.id), banner: s.banner, channel: c.name, since: h?.at || 0, gone: !h, boss: !!(rightsOf(s, me.login) & PERM.hooks), speak: speaksAs(s, me.login, c).some((k) => k.id === h?.id) });
  });
  app.get("/api/server-avatar/:id", (req, res) => sendPic(req, res, serverPic)); app.get("/api/hook-avatar/:id", (req, res) => sendPic(req, res, hookPic));
  app.get("/api/server-banner/:id", (req, res) => sendPic(req, res, req.query.still ? serverStill : serverBanner)); app.get("/api/channel-avatar/:id", (req, res) => sendPic(req, res, channelPic));

  // POST { text, name?, buttons? }. The names Discord uses ("content", "username", "embeds") work too, so ready-made programs can post here.
  const pace = new Map(); setInterval(() => pace.clear(), 600e3).unref();
  const flat = (e) => (e && typeof e === "object" ? [e.title && `**${line(e.title, 256)}**`, e.description, ...(Array.isArray(e.fields) ? e.fields.slice(0, 25).map((f) => f && `**${line(f.name, 256)}** ${f.value ?? ""}`) : []), e.url].filter(Boolean).join("\n") : "");
  app.post("/api/webhook/:id/:secret", async (req, res) => {
    try {
      const id = Number(req.params.id), s = Number.isSafeInteger(id) && id > 0 ? await serverState(await hookServer(id)) : null, h = s?.hooks.find((k) => k.id === id), given = Buffer.from(String(req.params.secret));
      if (!h || given.length !== h.secret.length || !crypto.timingSafeEqual(given, Buffer.from(h.secret))) return bad(res, "not_found", 404);
      const now = Date.now(), last = (pace.get(id) || []).filter((t) => now - t < 10e3); if (last.length >= 10) { res.set("Retry-After", "10"); return bad(res, "rate_limited", 429); }
      const b = req.body || {}, text = [b.text ?? b.content, ...(Array.isArray(b.embeds) ? b.embeds.slice(0, 10).map(flat) : [])].filter((x) => x !== undefined && x !== null && x !== "").map(String).join("\n").trim(); if (!text) return bad(res, "empty");
      last.push(now); pace.set(id, last);
      const buttons = d.normalizeButtons(b.reply_markup || b.buttons)?.map((r) => r.filter((x) => x.u)).filter((r) => r.length);   // only links: nobody is there to answer the other kind
      const m = await d.deliverMessage({ room: channelRoom(s.id, h.channel), fromLogin: null, name: line(b.name ?? b.username, 64) || h.name, type: "text", text: text.slice(0, 4000), buttons: buttons?.length ? buttons : null, hook: h.id });
      return m ? res.json({ ok: true, id: m.id }) : bad(res, "save_failed", 500);
    } catch (e) { console.error("webhook", e.message); bad(res, "server_error", 500); }
  });

  // ---------- joining by link (the same /invite/<code> page groups have) ----------
  async function invite(code) {
    const i = await serverInvite(d.hashInviteCode(code)), s = i && (await serverState(i.server)); if (!s) return { ok: false, status: "invalid" };
    if (i.expires != null && Number(i.expires) < Date.now()) return { ok: false, status: "expired" }; if (i.max != null && i.uses >= i.max) return { ok: false, status: "used_up" };
    return { ok: true, i, s };
  }
  const start = (s, login) => { const c = s.channels.find((x) => x.kind === "text" && opensIn(s, login, x)) || s.channels.find((x) => shownIn(s, login, x)); return c ? linkTo(room(s, c), login) : "/go/s/" + s.id; };
  // Into a server: the last checks are the same for a link and for Discover.
  async function enter(s, me, take) {
    if (s.members.has(me.login)) return { ok: true, status: "already", link: start(s, me.login) };
    if (await isServerBanned(s.id, me.login)) return { ok: false, status: "invalid" };   // the same words as for a code that doesn't exist
    if (s.members.size >= MAX.members || (await serverIdsOf(me.login)).length >= MAX.joined || (take && !(await take()))) return { ok: false, status: "used_up" };
    const now = await change(s, () => addServerMember(s.id, me.login)); await dropServerAsk(s.id, me.login); return { ok: true, status: "joined", link: "/go/s/" + now.id };   // first the welcome
  }
  return {
    list, asks: async (login) => (await serverAsks(login)).map((a) => ({ server: String(a.server), name: a.name, from: a.fromLogin, fromName: a.fromName })),
    async lookInvite(code) { const r = await invite(code); return r.ok ? { ok: true, server: true, group: { id: "s" + r.s.id, name: r.s.name, members: r.s.members.size }, remaining: r.i.max == null ? null : Math.max(0, r.i.max - r.i.uses), expires: r.i.expires == null ? null : Number(r.i.expires) } : r; },
    async useInvite(me, code) {
      const r = await invite(code); return r.ok ? enter(r.s, me, () => useServerInvite(r.i.id)) : r;
    },
  };
}
