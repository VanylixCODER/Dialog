// API for the new client (/app, source in beta/). The rule here: the client says what the person WANTS (open
// this link, send this, read up to here) and the server works out everything else — which room a
// link means, whether they may be there, what they may do in it, what a file is, what's unread.
//
// It shares the socket connection, rooms and message pipeline with the classic app (server.js), so
// both clients talk to each other. SQL stays in db.js; link shapes live in links.js.
import crypto from "crypto";
import { createWriteStream, existsSync, renameSync, unlink } from "fs";
import { statfs, writeFile } from "fs/promises";
import { join } from "path";
import {
  getUser, getGroup, isBot, getBot, isGroupMember, isGroupPublic, getGroupMembersDetailed, getProfileCard, getRelationsFull, getPrefs,
  getUserDMs, groupsOf, getPinnedChats, savePinnedChats, lastMessagesFor, namesFor, unreadCounts, markRead, hideDm,
  allDmAutoClear, mediaIn, messagesBefore, messagesFrom, getPinned, getDmSettings, favMessageIds, listGroupAddRequests,
  listNotifications, getNotification, unreadNotifications, readNotifications, deleteNotifications, pendingWarnings, isBlockedBy, mutualGroups,
  isAdult, setBorn, addFeedback, feedbackSince, feedbackOf, getFeedback, setFeedback, adminFeedback, adminReports, adminUsers, adminTrends, adminStats, reportMediaSummary, countPendingReports,
  listAwards, createAward, updateAward, deleteAward, grantAward, revokeAward, userAwards, awardOwners, shownAwards, setShownAwards, listAwardCodes, addAwardCode, dropAwardCode, redeemAwardCode, mutualFriends, hideMessages, pluginsWaiting,
} from "./db.js";
import { mountOutside } from "./outside.js";
import { mountShares } from "./shares.js";
import { mountPlugins } from "./plugins.js";
import { isOnceKind } from "./once.js";
import { asksAge, forgetPerson, channelHeader, channelRights, isChannel, mountServers, speakAs } from "./servers.js";
import { bigIsFine, MAX_IMAGE_BYTES, pictureInfo, pictureKind, tooManyPixels } from "./pictures.js";
import { mediaLink, pullMedia } from "./media-links.js";
import { parseLink, parseRoom, partnerOf, linkTo, toNew, toClassic } from "./links.js";

const PAGE = 40;

export function mountV2(app, io, d) {
  const { authUser, notifyUser, canAccessRoom } = d;
  // Every route: signed-in or 401, errors logged and answered, never cached.
  const route = (method, path, fn) => app[method](path, async (req, res) => {
    try {
      const me = await authUser(req);
      if (!me) return res.status(401).json({ error: "unauth" });
      res.set("Cache-Control", "no-store");
      await fn(req, res, me);
    } catch (e) {
      console.error("v2", method, path, e.message);
      if (!res.headersSent) res.status(500).json({ error: "server_error" });
    }
  });

  const shares = mountShares(route, io, d);   // files too big for this server
  mountOutside(route, d);                     // Spotify, YouTube, Steam: what a link or a game is
  const servers = mountServers(app, route, d);

  // ---------- links ----------
  const wantsNew = (req) => d.parseCookies(req).dlg_ui !== "classic";
  // One address for everything, in either client. Notifications, pushes and copied links all use it.
  app.get(/^\/go(?:\/.*)?$/, async (req, res) => {
    res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
    const isNew = wantsNew(req), to = isNew ? toNew : toClassic;
    try {
      const me = await authUser(req);
      if (!me) return res.redirect(302, isNew ? "/app/login?next=" + encodeURIComponent(req.originalUrl.slice(0, 300)) : "/login");
      res.redirect(302, to(await liveTarget(me, await followNotif(me, req.originalUrl))));
    } catch (e) { console.error("go", e.message); res.redirect(302, to(null)); }
  });
  // /go/n/<id> → mark that notification read (it's yours or it doesn't exist) and use its link.
  async function followNotif(me, path) {
    const m = /^\/(?:go|app|beta)\/n\/(\d{1,18})(?:\?.*)?$/.exec(path);
    if (!m) return path;
    const n = await getNotification(me.login, m[1]);
    if (!n) return "/go/alerts";
    if (!n.read) { await readNotifications(me.login, { id: n.id }); await tellUnread(me.login, { id: n.id }); }
    return n.link;
  }
  // A "join the call" link outlives the call. Following a stale one opens the chat, it must not ring anyone.
  async function liveTarget(me, path) {
    const t = parseLink(path, me.login);
    if (t && t.call && !d.callStatePayload(t.room).count) t.call = false;
    return t;
  }
  route("get", "/api/v2/resolve", async (req, res, me) => {
    const t = await liveTarget(me, await followNotif(me, String(req.query.path || "")));
    res.json({ path: toNew(t), known: !!t });
  });
  app.post("/api/v2/ui", (req, res) => {
    const classic = !!(req.body && (req.body.classic ?? !req.body.beta));   // {beta} = pages opened before the change
    d.appendCookie(res, `dlg_ui=${classic ? "classic" : ""}; Secure; SameSite=Lax; Path=/; Max-Age=${classic ? 400 * 86400 : 0}`);
    res.json({ ok: true, classic });
  });

  // ---------- the whole starting state, in one request ----------
  async function chatsOf(me) {
    const [dms, groups, pins, push] = await Promise.all([getUserDMs(me.login), groupsOf(me.login), getPinnedChats(me.login), d.prefsFor(me.login)]);
    const people = dms.filter((x) => partnerOf(x.key, me.login) === x.login);   // the classic client writes this list itself
    const rooms = [...people.map((x) => x.key), ...groups.map((g) => "@grp:" + g.id)];
    const adult = groups.some((g) => g.nsfw) ? await isAdult(me.login) : true, shut = new Set(groups.filter((g) => g.nsfw && adult !== true).map((g) => "@grp:" + g.id));   // 18+ and not theirs to read
    const [names, lasts, unread] = await Promise.all([namesFor(people.map((x) => x.login)), rooms.length ? lastMessagesFor(rooms, me.login) : [], unreadCounts(me.login, rooms)]);
    const last = new Map(lasts.map((m) => [m.room, { type: m.type, text: m.type === "e2e" ? "" : String(m.text || "").slice(0, 120), mediaName: m.mediaName || null, ts: Number(m.ts), ...(m.type === "call_started" && { name: m.name, from: m.fromLogin }) }]));
    const pinned = new Set(pins), muted = push.muted || {};
    const common = (room) => {
      const until = muted[room], l = (!shut.has(room) && last.get(room)) || null;
      return { room, link: toNew(parseLink(linkTo(room, me.login), me.login)), last: l, ts: l ? l.ts : 0, unread: shut.has(room) ? 0 : unread[room] || 0, pinned: pinned.has(room),
        muted: until !== undefined && (until === 0 || until > Date.now()), call: d.callStatePayload(room).count };
    };
    return [
      ...people.filter((x) => names.has(x.login)).map((x) => {
        const c = common(x.key), u = names.get(x.login);
        return { ...c, ts: c.ts || x.ts, kind: "dm", login: x.login, name: u.name, bot: u.bot, status: d.effectiveStatus(x.login) };
      }),
      ...groups.map((g) => ({ ...common("@grp:" + g.id), kind: g.channel ? "channel" : "group", id: String(g.id), name: g.name, owner: g.owner === me.login, nsfw: !!g.nsfw || undefined })),
    ];
  }
  async function peopleOf(me) {
    const [rel, invites, asks] = await Promise.all([getRelationsFull(me.login), listGroupAddRequests(me.login), servers.asks(me.login)]);
    const names = await namesFor([...rel.friends, ...rel.blocked, ...rel.sent, ...rel.incoming, ...invites.map((i) => i.fromLogin)]);
    const list = (ls) => ls.filter((l) => names.has(l)).map((l) => ({ login: l, name: names.get(l).name, bot: names.get(l).bot }));
    return {
      friends: list(rel.friends).map((f) => ({ ...f, status: d.effectiveStatus(f.login) })),
      incoming: list(rel.incoming), sent: list(rel.sent), blocked: list(rel.blocked),   // who blocked YOU is not sent
      asks,   // servers somebody wants me in
      invites: invites.map((i) => ({ id: i.id, groupId: String(i.groupId), name: i.groupName, channel: !!i.channel, from: i.fromLogin, fromName: (names.get(i.fromLogin) || {}).name || i.fromLogin })),
    };
  }
  const adminTodo = async () => (await countPendingReports()) + ((await adminFeedback({ limit: 1 })).counts.new || 0) + (await pluginsWaiting());
  route("get", "/api/v2/boot", async (req, res, me) => {
    const [chats, mine, people, card, prefs, push, alerts, warnings, adult] = await Promise.all([
      chatsOf(me), servers.list(me), peopleOf(me), getProfileCard(me.login), getPrefs(me.login), d.prefsFor(me.login), unreadNotifications(me.login), pendingWarnings(me.login), isAdult(me.login)]);
    const playing = Object.fromEntries((await Promise.all([me.login, ...people.friends.map((f) => f.login)].map(async (l) => [l, await d.activitiesFor(l, me.login)]))).filter((x) => x[1].length));
    res.json({ now: Date.now(), playing, me: { login: me.login, name: card.name, description: card.description || "", status: card.status, activity: card.activity, accountStatus: card.accountStatus, admin: d.isAdmin(me.login), adult },
      chats, servers: mine, people, prefs, push, alerts, warnings, todo: d.isAdmin(me.login) ? await adminTodo() : 0, pushKey: d.vapidPublic, maxFile: d.MAX_FILE_BYTES, maxImage: MAX_IMAGE_BYTES });
  });

  // ---------- opening a chat ----------
  // What `me` may do in a room right now. The client only draws this; each action re-checks it.
  async function rights(me, room) {
    const r = parseRoom(room);
    if (r.kind === "server") return channelRights(me.login, room);
    if (r.kind === "group") {
      const g = await getGroup(r.id), owner = g.owner === me.login;
      return { post: !g.channel || owner, why: g.channel && !owner ? "channel" : "", call: !g.channel, pin: owner, manage: owner, invite: true, moderate: owner };
    }
    const other = partnerOf(room, me.login), bot = await isBot(other);
    const base = { pin: true, manage: false, invite: false, moderate: false, call: false, post: false };
    if (await isBlockedBy(other, me.login)) return { ...base, why: "blocked" };
    if (bot) return { ...base, post: true, why: "" };
    if ((await isBlockedBy(me.login, other)) || !(await getUser(other))) return { ...base, why: "unavailable" };
    if (await d.mayReach(me.login, other)) return { ...base, post: true, call: true, why: "" };
    const rel = await getRelationsFull(me.login);
    const why = rel.incoming.includes(other) ? "incoming" : rel.sent.includes(other) ? "requested" : (await d.canFriendRequest(me.login, other)) ? "not_friends" : "closed";
    return { ...base, why };
  }
  const clean = (m, room) => ({ ...m, room, id: Number(m.id), ts: Number(m.ts) });
  async function page(me, room, { before, after, around } = {}) {
    let msgs, more = false, newer = false;
    if (before) { msgs = await messagesBefore(room, before, PAGE, me.login); more = msgs.length === PAGE; }
    else if (after) { msgs = (await messagesFrom(room, after + 1, PAGE, me.login)); newer = msgs.length === PAGE; }
    else if (around) {
      const [a, b] = await Promise.all([messagesBefore(room, around, 20, me.login), messagesFrom(room, around, PAGE, me.login)]);
      msgs = [...a, ...b]; more = a.length === 20; newer = b.length === PAGE;
    } else { msgs = await messagesBefore(room, Number.MAX_SAFE_INTEGER, PAGE, me.login); more = msgs.length === PAGE; }
    const keep = (await getDmSettings(me.login, room)).autoClearMs;
    if (keep) { const n = msgs.length; msgs = msgs.filter((m) => m.ts >= Date.now() - keep); if (msgs.length < n) more = false; }
    msgs = await d.onceStore.forMe(me.login, msgs);
    return { msgs: msgs.map((m) => clean(m, room)), more, newer };
  }
  // ?path=/app/dm/anna?m=12 → everything the chat screen needs, or why it can't be opened.
  route("get", "/api/v2/open", async (req, res, me) => {
    const t = parseLink(String(req.query.path || ""), me.login);
    if (!t || !t.room) return res.status(404).json({ error: "not_found" });
    if (t.kind === "dm" && (t.login === me.login || !(await getUser(t.login)))) return res.status(404).json({ error: "not_found" });
    if (t.kind === "group" && !(await isGroupMember(t.id, me.login))) {
      // Same answer for "doesn't exist" and "not yours", unless the owner listed it publicly.
      const g = (await isGroupPublic(t.id)) ? await getGroup(t.id) : null;
      return g ? res.status(403).json({ error: "join", id: String(g.id), name: g.name, channel: !!g.channel, about: g.about || "" }) : res.status(404).json({ error: "not_found" });
    }
    // Theirs, but 18+: the app asks for the date of birth, or says no (`young`).
    const old = await isAdult(me.login);
    if (t.kind === "group" && old !== true) { const g = await getGroup(t.id); if (g.nsfw) return res.status(403).json({ error: "age", name: g.name, young: old === false }); }
    if (t.kind === "server" && old === null && (await asksAge(me.login, t.room))) return res.status(403).json({ error: "age", name: "", young: false });
    if (t.kind === "server" && !(await canAccessRoom(me.login, t.room))) return res.status(404).json({ error: "not_found" });
    const room = t.room;
    const [head, can, hist, pinned, marks, favs, settings] = await Promise.all([
      header(me, t), rights(me, room), page(me, room, t.msg ? { around: t.msg } : {}), getPinned(room, me.login), d.getRoomWatermarkSnapshot(room), favMessageIds(me.login, room), getDmSettings(me.login, room)]);
    res.json({ room, link: toNew({ ...t, call: false, msg: 0 }), ...head, can, ...hist, pinned, marks, favs, autoClearMs: settings.autoClearMs, call: d.callStatePayload(room),
      focus: t.msg && hist.msgs.some((m) => m.id === t.msg) ? t.msg : 0 });
  });
  async function header(me, t) {
    if (t.kind === "dm") {
      const c = await getProfileCard(t.login);
      return { kind: "dm", login: c.login, name: c.name, bot: c.isBot, commands: c.commands, miniApp: c.miniApp, mine: c.isBot && (await getBot(c.login))?.bot_owner === me.login, status: d.effectiveStatus(c.login), about: c.description || "", activity: c.activity, accountStatus: c.accountStatus };
    }
    if (t.kind === "server") return channelHeader(t.room, d.effectiveStatus, me.login);
    const g = await getGroup(t.id), members = await getGroupMembersDetailed(t.id);
    return { kind: g.channel ? "channel" : "group", id: String(g.id), name: g.name, about: g.about || "", isPublic: !!g.is_public, nsfw: !!g.nsfw, owner: g.owner,
      members: members.map((m) => ({ login: m.login, name: m.name, bot: !!m.is_bot, status: d.effectiveStatus(m.login) })) };
  }
  // The date of birth, asked once, when something 18+ is opened. Only "adult or not" ever leaves the server.
  route("post", "/api/v2/age", async (req, res, me) => {
    const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(String((req.body || {}).born || "")), t = m && new Date(Date.UTC(+m[1], m[2] - 1, +m[3]));
    if (!m || t.getUTCDate() !== +m[3] || +m[1] < 1900 || t > new Date()) return res.status(400).json({ error: "bad_input" });
    await setBorn(me.login, m[0]); await forgetPerson(me.login); res.json({ adult: await isAdult(me.login) });
  });
  route("get", "/api/v2/history", async (req, res, me) => {
    const room = String(req.query.room || "");
    if (!(await canAccessRoom(me.login, room))) return res.status(403).json({ error: "no_access" });
    const n = (k) => Math.max(0, Math.floor(Number(req.query[k]) || 0));
    res.json(await page(me, room, { before: n("before"), after: n("after"), around: n("around") }));
  });
  // "Delete for me": gone from every device of mine, everybody else keeps it.
  route("post", "/api/v2/hide", async (req, res, me) => {
    const b = req.body || {}, room = String(b.room || ""), ids = [...new Set((Array.isArray(b.ids) ? b.ids : []).map(Number))].filter((n) => Number.isSafeInteger(n) && n > 0).slice(0, 200);
    if (!(await canAccessRoom(me.login, room))) return res.status(403).json({ error: "no_access" });
    const gone = await hideMessages(me.login, room, ids); if (gone.length) { notifyUser(me.login, "msg-hidden", { room, ids: gone }); notifyUser(me.login, "chats-changed", {}); }
    res.json({ ok: true, ids: gone });
  });
  // Every picture, GIF and film of the chats I can read, newest first, 60 at a time.
  route("get", "/api/v2/media", async (req, res, me) => {
    const before = Number(req.query.before) || Number.MAX_SAFE_INTEGER, [chats, servs, clear] = await Promise.all([chatsOf(me), servers.list(me), allDmAutoClear(me.login)]), adult = await isAdult(me.login);
    const links = new Map([...chats, ...servs.flatMap((s) => s.channels.filter((c) => !c.locked))].filter((c) => !c.nsfw || adult === true).map((c) => [c.room, c.link])), rows = await mediaIn(me.login, [...links.keys()], before);
    res.json({ items: rows.filter((m) => !clear[m.room] || Number(m.ts) > Date.now() - clear[m.room]).map((m) => ({ ...m, ts: Number(m.ts), mediaSize: Number(m.mediaSize) || 0, link: links.get(m.room) })), next: rows.length === 60 ? rows.at(-1).id : 0 });
  });
  route("get", "/api/v2/profile/:login", async (req, res, me) => {
    const login = String(req.params.login).toLowerCase(), c = await getProfileCard(login);
    if (!c) return res.status(404).json({ error: "not_found" });
    const self = login === me.login, [rel, med] = await Promise.all([getRelationsFull(me.login), medalsOf(login)]);
    const relation = login === me.login ? "me" : rel.blocked.includes(login) ? "blocked" : rel.friends.includes(login) ? "friend" : rel.incoming.includes(login) ? "incoming" : rel.sent.includes(login) ? "sent" : "none";
    res.json({ login, name: c.name, bot: c.isBot, about: c.description || "", activity: c.activity, since: Number(c.created_at) || 0, accountStatus: c.accountStatus,
      status: d.effectiveStatus(login), relation, groups: self ? [] : await mutualGroups(me.login, login),
      friends: self ? [] : await friendsInCommon(me.login, login), medals: med.all, shown: med.shown, commands: c.commands || [], miniApp: c.miniApp, mine: c.isBot && (await getBot(login))?.bot_owner === me.login });
  });

  async function friendsInCommon(a, b) {
    const l = (await mutualFriends(a, b)).slice(0, 100), n = await namesFor(l);
    return l.map((login) => ({ login, name: n.get(login)?.name || login, status: d.effectiveStatus(login) }));
  }

  // ---------- medals ----------
  // Ranked by value (tier), then by how few people have it. Someone's own choice of up to SHOW wins.
  const SHOW = 8;
  let owners = null;
  const ownersOf = async () => { if (!owners || Date.now() - owners.at > 60e3) owners = { at: Date.now(), n: await awardOwners() }; return owners.n; };
  const medal = (a, n) => ({ id: a.id, code: a.code, auto: !!a.auto, name: a.name, icon: a.icon, color: a.color, description: a.description || "", tier: a.tier || 1, owners: n.get(a.id) || 0, ...(a.grantedAt ? { at: Number(a.grantedAt) } : {}) });
  const byValue = (x, y) => y.tier - x.tier || x.owners - y.owners || (x.at || 0) - (y.at || 0);
  async function medalsOf(login) {
    const [list, pick, n] = await Promise.all([userAwards(login), shownAwards(login), ownersOf()]), all = list.map((a) => medal(a, n)).sort(byValue);
    // A chosen medal may have been taken away since; an empty choice means "show none".
    return { all, chosen: !!pick, shown: pick ? pick.filter((id) => all.some((m) => m.id === id)) : all.slice(0, SHOW).map((m) => m.id) };
  }
  route("get", "/api/v2/medals", async (req, res, me) => {
    if (await d.evaluateAwards(me.login)) owners = null;
    const [mine, every, ahead, n] = await Promise.all([medalsOf(me.login), listAwards(), d.awardProgress(me.login), ownersOf()]);
    const locked = ahead.map((p) => { const a = every.find((x) => x.code === p.code); return a && !mine.all.some((m) => m.id === a.id) ? { ...medal(a, n), have: Math.min(p.have, p.need), need: p.need } : null; }).filter(Boolean).sort((x, y) => y.have / y.need - x.have / x.need);
    res.json({ ...mine, max: SHOW, locked, special: every.filter((a) => !a.auto && !mine.all.some((m) => m.id === a.id)).length });
  });
  route("post", "/api/v2/medals/show", async (req, res, me) => {
    const ids = (req.body || {}).ids;
    if (ids === null) { await setShownAwards(me.login, null); return res.json(await medalsOf(me.login)); }
    if (!Array.isArray(ids)) return res.status(400).json({ error: "bad_input" });
    const have = new Set((await userAwards(me.login)).map((a) => a.id));
    await setShownAwards(me.login, [...new Set(ids.map(Number))].filter((id) => have.has(id)).slice(0, SHOW));
    res.json(await medalsOf(me.login));
  });
  const misses = new Map();   // login → times of recent wrong codes, so codes can't be guessed
  const cleanCode = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 32);
  route("post", "/api/v2/medals/redeem", async (req, res, me) => {
    const bad = (misses.get(me.login) || []).filter((x) => x > Date.now() - 6e5);
    if (bad.length >= 8) return res.status(429).json({ error: "rate_limited" });
    const code = cleanCode((req.body || {}).code); if (!code) return res.status(400).json({ error: "medal_code" });
    // Counted before the lookup: many tries sent at once are still many tries.
    bad.push(Date.now()); misses.set(me.login, bad); if (misses.size > 5000) misses.clear();
    const r = await redeemAwardCode(me.login, code);
    if (r.error) return res.status(400).json({ error: r.error });
    misses.delete(me.login); owners = null;
    const all = (await medalsOf(me.login)).all; res.json({ ok: true, medal: all.find((m) => m.id === r.id) });
  });

  // Per-chat switches: pinned, muted (0 = for good, a time = until then, null = off), hidden from the list.
  route("post", "/api/v2/chat", async (req, res, me) => {
    const b = req.body || {}, room = String(b.room || "");
    if (!(await canAccessRoom(me.login, room))) return res.status(403).json({ error: "no_access" });
    if (typeof b.pinned === "boolean") {
      const keys = (await getPinnedChats(me.login)).filter((k) => k !== room);
      await savePinnedChats(me.login, b.pinned ? [room, ...keys] : keys);
    }
    if (b.muted !== undefined) {
      const p = { ...(await d.prefsFor(me.login)) }; p.muted = { ...(p.muted || {}) };
      if (b.muted === null) delete p.muted[room]; else p.muted[room] = Math.max(0, Number(b.muted) || 0);
      await d.savePushPrefs(me.login, p);
    }
    if (b.hidden === true && room.startsWith("@dm:")) await hideDm(me.login, room);
    notifyUser(me.login, "chats-changed", {});
    res.json({ ok: true });
  });
  // Notification switches: a patch, so two devices can't overwrite each other's mutes.
  route("post", "/api/v2/push", async (req, res, me) => {
    const b = req.body || {}, p = { ...(await d.prefsFor(me.login)) };
    for (const k of ["dm", "group", "mention", "call", "friend", "invite", "preview", "alerts"]) if (typeof b[k] === "boolean") p[k] = b[k];
    if (b.quiet && typeof b.quiet === "object") {
      const hm = (v, def) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : def);
      p.quiet = { on: !!b.quiet.on, from: hm(b.quiet.from, "23:00"), to: hm(b.quiet.to, "08:00"), tz: Number(b.quiet.tz) || 0 };
    }
    await d.savePushPrefs(me.login, p);
    if (typeof b.alerts === "boolean") {   // the button comes and goes on every device
      if (!b.alerts) await readNotifications(me.login);
      notifyUser(me.login, "chats-changed", {});
    }
    res.json({ push: p });
  });

  // ---------- notifications ----------
  const tellUnread = async (login, what) => notifyUser(login, "notif-read", { ...what, unread: await unreadNotifications(login) });
  route("get", "/api/v2/notifs", async (req, res, me) => {
    const items = await listNotifications(me.login, Math.max(0, Number(req.query.before) || 0), 40);
    res.json({ items, more: items.length === 40, unread: await unreadNotifications(me.login) });
  });
  route("post", "/api/v2/notifs/read", async (req, res, me) => {
    const id = Number(req.body && req.body.id) || 0;
    if (!id && !(req.body && req.body.all)) return res.status(400).json({ error: "bad_args" });
    await readNotifications(me.login, id ? { id } : {});
    await tellUnread(me.login, id ? { id } : { all: true });
    res.json({ ok: true });
  });
  const drop = async (res, me, id) => {
    await deleteNotifications(me.login, id);
    notifyUser(me.login, "notif-gone", { ...(id ? { id } : { all: true }), unread: await unreadNotifications(me.login) });
    res.json({ ok: true });
  };
  route("delete", "/api/v2/notifs", (req, res, me) => drop(res, me, 0));
  route("delete", "/api/v2/notifs/:id", (req, res, me) => {
    const id = Number(req.params.id); if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: "bad_args" });
    return drop(res, me, id);
  });

  // ---------- uploads ----------
  // Raw bytes streamed straight to disk, with real progress on the client. (Files used to travel as
  // one base64 socket message, up to 100 MB, that blocked the connection and its keep-alive.)
  // The answer is a short-lived id only the uploader can attach; the client never names a file path.
  const uploads = new Map();       // id → { login, media, size, name, type, exp }
  d.waitingUploads.push((media) => { for (const u of uploads.values()) if (u.media === media && !u.used) return true; return false; });
  const usage = new Map();         // login → { since, bytes, active }
  const HOUR = 3600e3, HOURLY_BYTES = 1024 * 1024 * 1024;
  setInterval(() => { const now = Date.now(); for (const [k, u] of uploads) if (u.exp < now) uploads.delete(k); for (const [k, u] of usage) if (!u.active && now - u.since > HOUR) usage.delete(k); }, 300e3).unref();
  route("post", "/api/v2/upload", async (req, res, me) => {
    const fail = (code, error) => { req.resume(); res.set("Connection", "close"); res.status(code).json({ error }); };
    let u = usage.get(me.login);
    if (!u || Date.now() - u.since > HOUR) usage.set(me.login, (u = { since: Date.now(), bytes: 0, active: u ? u.active : 0 }));
    const claimed = Number(req.headers["content-length"]) || 0;
    if (u.active >= 4 || u.bytes + claimed > HOURLY_BYTES) return fail(429, "upload_limit");
    const mime = String(req.query.type || "").toLowerCase().split(";")[0].trim();
    const ext = d.MIME_EXT[mime] || "bin", kind = ext === "bin" || req.query.file ? "file" : mime.split("/")[0];
    // Pictures may be bigger than other files, but have to prove they are pictures (pictures.js).
    const max = kind === "image" ? MAX_IMAGE_BYTES : d.MAX_FILE_BYTES; let real = true;
    if (claimed > max) return fail(413, "file_too_big");
    if (claimed > d.MAX_FILE_BYTES) { const s = await statfs(d.UPLOAD_DIR).catch(() => null); if (s && s.bavail * s.bsize < 5 * 1024 ** 3) return fail(507, "no_room"); }
    // eslint-disable-next-line no-control-regex
    const name = String(req.query.name || "file").replace(/[\u0000-\u001f\\/]/g, "_").slice(0, 255);
    const id = crypto.randomBytes(18).toString("base64url"), tmp = join(d.UPLOAD_DIR, ".tmp-" + id);
    const hash = crypto.createHash("sha256"); let size = 0, over = false;
    u.active++;
    try {
      await new Promise((ok, no) => {
        const out = createWriteStream(tmp, { flags: "wx" });
        req.on("data", (b) => {
          size += b.length; u.bytes += b.length;
          if (size === b.length && claimed > d.MAX_FILE_BYTES && b.length > 32 && pictureKind(b) !== mime) { real = false; req.pause(); out.destroy(); no(new Error("not a picture")); return; }
          if (size > max) { over = true; req.pause(); out.destroy(); no(new Error("too big")); return; }
          hash.update(b); if (!out.write(b)) { req.pause(); out.once("drain", () => req.resume()); }
        });
        req.on("end", () => out.end()); req.on("aborted", () => { out.destroy(); no(new Error("aborted")); }); req.on("error", no);
        out.on("error", no); out.on("finish", ok);
      });
      if (!size) throw new Error("empty");
      let type = kind, end = ext;
      if (kind === "image") {
        const p = await pictureInfo(tmp); if (size > d.MAX_FILE_BYTES && !bigIsFine(p, size, mime)) { real = false; throw new Error("not a picture"); }
        if (tooManyPixels(p)) { type = "file"; end = "bin"; }   // small on the disk, huge on a screen: to download, not to show
      }
      const file = hash.digest("hex") + "." + end, to = join(d.UPLOAD_DIR, file);
      if (existsSync(to)) unlink(tmp, () => {}); else renameSync(tmp, to);
      const up = { login: me.login, media: "/uploads/" + file, size, name: req.query.voice && kind === "audio" ? "voice" : name, type, exp: Date.now() + HOUR };
      uploads.set(id, up);
      res.json({ id, type: up.type, size, name: up.name, media: up.media });
    } catch (e) {
      unlink(tmp, () => {});
      if (!req.aborted) fail(over ? 413 : !real ? 415 : e.message === "empty" ? 400 : 500, over ? "file_too_big" : !real ? "not_picture" : e.message === "empty" ? "empty" : "save_failed");
    } finally { u.active--; }
  });

  // A link to a GIF, picture, film or a file from Discord → a copy of it here, sent like any upload. This server fetches it, so the
  // reader's device never talks to a stranger's site, and links that stop working after a day (Discord's do) don't matter.
  let pulling = 0;
  route("post", "/api/v2/fetch-media", async (req, res, me) => {
    const url = mediaLink(String((req.body || {}).url || "")), no = (code, error) => res.status(code).json({ error }); if (!url) return no(400, "not_media");
    if (d.limited("pull:" + me.login, 40, 600e3)) return no(429, "rate_limited"); if (pulling >= 6) return no(429, "upload_limit");
    let u = usage.get(me.login); if (!u || Date.now() - u.since > HOUR) usage.set(me.login, (u = { since: Date.now(), bytes: 0, active: u ? u.active : 0 })); if (u.active >= 4 || u.bytes > HOURLY_BYTES) return no(429, "upload_limit");
    const id = crypto.randomBytes(18).toString("base64url"), tmp = join(d.UPLOAD_DIR, ".tmp-" + id); pulling++; u.active++;
    try {
      const f = await pullMedia(url, tmp, { safeFetch: d.safeFetch, mimeExt: d.MIME_EXT }); u.bytes += f.size;
      const file = f.hash + "." + f.ext, to = join(d.UPLOAD_DIR, file); if (existsSync(to)) unlink(tmp, () => {}); else renameSync(tmp, to);
      const up = { login: me.login, media: "/uploads/" + file, size: f.size, name: f.name, type: f.type, exp: Date.now() + HOUR }; uploads.set(id, up);
      res.json({ id, type: up.type, size: up.size, name: up.name, media: up.media });
    } catch (e) { unlink(tmp, () => {}); no(e.code === "big" ? 413 : 415, e.code === "big" ? "file_too_big" : "not_media"); } finally { pulling--; u.active--; }
  });

  // A smaller copy of a heavy picture, made by the sender's device: chats show this one, the original comes on request.
  route("post", "/api/v2/upload/:id/preview", async (req, res, me) => {
    const up = uploads.get(String(req.params.id)), no = (code, error) => { req.resume(); res.set("Connection", "close"); res.status(code).json({ error }); };
    if (!up || up.login !== me.login || up.type !== "image") return no(404, "upload_gone");
    const parts = []; let size = 0; for await (const b of req) { size += b.length; if (size > 3 * 1024 * 1024) return no(413, "file_too_big"); parts.push(b); }
    const to = join(d.UPLOAD_DIR, up.media.slice(9).replace(/\.\w+$/, ".thumb")), tmp = join(d.UPLOAD_DIR, ".tmp-" + crypto.randomBytes(18).toString("base64url")), b = Buffer.concat(parts);
    if (pictureKind(b) !== "image/jpeg") return no(415, "not_picture");
    if (!existsSync(to)) { await writeFile(tmp, b); const p = await pictureInfo(tmp); if (!p.w || p.w > 4096 || p.h > 4096) { unlink(tmp, () => {}); return no(415, "not_picture"); } renameSync(tmp, to); }
    res.json({ ok: true });
  });

  // ---------- live ----------
  // Answers kept for a while by the sender's own id: after a reconnect the client simply repeats
  // what it never got an answer for, and the message is not posted twice.
  const sent = new Map();          // login:localId → { at, p: Promise<answer> }
  setInterval(() => { const old = Date.now() - 15 * 60e3; for (const [k, v] of sent) if (v.at < old) sent.delete(k); }, 60e3).unref();

  async function send(socket, m, msg) {
    const room = String(msg.room || "");
    if (!parseRoom(room) || !(await canAccessRoom(m.login, room))) return { error: "no_access" };
    const can = await rights(m, room);
    if (!can.post || (can.asOnly && !msg.as)) return { error: can.why || "role" };
    const out = { type: "text", text: typeof msg.text === "string" ? msg.text : "", media: null, mediaName: "", mediaSize: null };
    if (msg.forwardOf) {
      const f = await d.forwardOf(m.login, msg.forwardOf);
      if (!f || !f.type) return { error: "cant_forward" };
      Object.assign(out, f);
    } else if (msg.upload) {
      const up = uploads.get(String(msg.upload));
      if (!up || up.login !== m.login || up.exp < Date.now()) return { error: "upload_gone" };
      Object.assign(out, { type: up.type, media: up.media, mediaName: up.name, mediaSize: up.size });
    } else if (msg.share) {
      const s = await shares.attach(m.login, String(msg.share)); if (!s) return { error: "upload_gone" };
      Object.assign(out, s);
    } else if (msg.gif || msg.sticker) {
      const media = d.safeMedia(msg.gif || msg.sticker), ok = media && (msg.gif ? media.startsWith("https://") : media.startsWith("/uploads/"));
      if (!ok) return { error: "bad_media" };
      Object.assign(out, { type: msg.gif ? "gif" : "sticker", media, mediaName: msg.sticker ? String(msg.name || "").slice(0, 64) : "" });
    } else if (msg.e2e) {
      if (!room.startsWith("@dm:") || out.text.length > 64000) return { error: "bad_message" };
      out.type = "e2e";
    }
    // To be seen once (once.js): a picture, film or voice message, among people.
    const once = !!msg.once && !!msg.upload; if (once && (!isOnceKind(out.type) || msg.as || isChannel(room))) return { error: "once_kind" };
    out.text = out.type === "e2e" ? out.text : out.text.trim();
    if (!out.media && !out.text) return { error: "empty" };
    if (out.type === "text" && out.text.length > 4000) return { error: "too_long" };
    const spam = d.spamReason(socket, out.text, !!out.media);
    if (spam) return { error: spam };
    const share = shares.idOf(out.media);
    // Speaking as a webhook bot: the message has its name, no login, and not the connection it came from.
    const as = msg.as ? await speakAs(m.login, room, msg.as) : null;
    if (msg.as && !as) return { error: "sv_no_hook" };
    if (as && share) return { error: "sv_hook_big" };   // these files say whose device they are on
    if (share) shares.before(share, room);
    const only = once ? await d.onceStore.take(out.media, out.type, out.text.slice(0, 1024)) : null, was = out.media; if (once) Object.assign(out, { type: "once", text: "", media: null, mediaName: out.type, once: only });
    const p = await d.deliverMessage({ ...out, room, ...(as ? { fromLogin: null, name: as.name, hook: as.id, hookBy: m.login } : { fromLogin: m.login, name: m.name, from: socket.id }), localId: String(msg.localId), replyTo: msg.replyTo });
    if (!p) { if (only) await d.onceStore.drop(only); return { error: "save_failed" }; }
    if (once) { uploads.delete(String(msg.upload)); d.sweepFiles([was]); }
    else if (msg.upload) uploads.get(String(msg.upload)).used = true;
    if (share) await shares.after(share, p.id);
    if (!isChannel(room)) d.deliverToOnline(room, m.login, p.id);
    return { ok: true, msg: p };
  }

  io.on("connection", (socket) => {
    const me = () => (socket._me ? socket._me() : null);
    socket.on("send", async (msg, ack) => {
      if (typeof ack !== "function") return;
      const m = me();
      if (!m) return ack({ error: "not_ready" });
      if (!msg || typeof msg !== "object" || !/^[\w-]{6,64}$/.test(String(msg.localId || ""))) return ack({ error: "bad_message" });
      const key = m.login + ":" + msg.localId;
      let job = sent.get(key);
      if (!job) {
        job = { at: Date.now(), p: send(socket, m, msg).catch((e) => { console.error("send", e.message); return { error: "server_error" }; }) };
        sent.set(key, job);
      }
      const r = await job.p;
      if (r.error) sent.delete(key);   // a refusal may be retried
      ack(r);
    });
    socket.on("read", async ({ room, id } = {}) => {
      const m = me();
      try { if (m) await read(m, room, id); } catch (e) { console.error("read", e.message); }
    });
  });
  async function read(m, room, id) {
    if (!(await canAccessRoom(m.login, room))) return false;
    const at = await markRead(room, m.login, id);
    if (!at) return true;
    const n = await readNotifications(m.login, { room, upTo: at });
    d.clearPushed(m.login, room);
    notifyUser(m.login, "read", { room, id: at });
    if (n) await tellUnread(m.login, { room });
    // Others learn you've read it only if you share read receipts.
    if ((await getPrefs(m.login)).readReceipts) await d.applyWatermarkBump(room, [m.login], { seen: at, delivered: at });
    return true;
  }

  // ---------- buttons on a phone notification ----------
  // The Android app calls these itself: the page usually isn't running when they're pressed.
  const quick = new Map();   // login → what the flood limit remembers, as a socket would
  setInterval(() => { if (quick.size > 500) quick.clear(); }, 600e3).unref();
  route("post", "/api/v2/quick/reply", async (req, res, me) => {
    const b = req.body || {};
    if (!/^[\w-]{6,64}$/.test(String(b.localId || ""))) return res.status(400).json({ error: "bad_message" });
    if (!quick.has(me.login)) quick.set(me.login, { id: me.login });
    const key = me.login + ":" + b.localId;
    if (!sent.has(key)) sent.set(key, { at: Date.now(), p: send(quick.get(me.login), me, { room: b.room, text: b.text, localId: b.localId }) });
    const r = await sent.get(key).p;
    if (r.error) { sent.delete(key); return res.status(400).json({ error: r.error }); }
    await read(me, b.room, r.msg.id);
    res.json({ ok: true, id: r.msg.id });
  });
  route("post", "/api/v2/quick/read", async (req, res, me) => {
    if (!(await read(me, String((req.body || {}).room || ""), Number.MAX_SAFE_INTEGER))) return res.status(403).json({ error: "no_access" });
    res.json({ ok: true });
  });

  // ---------- feedback ----------
  const FB_KINDS = ["idea", "problem", "question"], FB_STATUS = ["new", "progress", "done", "closed"];
  const tellAdmins = (ev, x) => { for (const a of d.adminLogins) notifyUser(a, ev, x); };
  route("get", "/api/v2/feedback", async (req, res, me) => res.json({ items: await feedbackOf(me.login) }));
  route("post", "/api/v2/feedback", async (req, res, me) => {
    const b = req.body || {}, text = String(b.text || "").trim();
    if (!FB_KINDS.includes(b.kind)) return res.status(400).json({ error: "bad_args" });
    if (text.length < 3) return res.status(400).json({ error: "fb_short" });
    if (text.length > 4000) return res.status(400).json({ error: "too_long" });
    if ((await feedbackSince(me.login, Date.now() - 86400e3)) >= 10) return res.status(429).json({ error: "fb_limit" });
    let media = null;
    if (b.upload) { const u = uploads.get(String(b.upload)); if (!u || u.login !== me.login || u.exp < Date.now()) return res.status(400).json({ error: "upload_gone" }); if (u.type !== "image") return res.status(400).json({ error: "bad_image" }); media = u.media; }
    const client = [String(b.where || "").slice(0, 60), String(req.headers["user-agent"] || "").slice(0, 220)].filter(Boolean).join(" · ");
    const id = await addFeedback({ login: me.login, kind: b.kind, text, media, client });
    if (media) uploads.get(String(b.upload)).used = true;
    tellAdmins("admin-news", { what: "feedback", id });
    res.json({ ok: true, id });
  });

  // ---------- admin panel ----------
  const admin = (method, path, fn) => route(method, path, async (req, res, me) => (d.isAdmin(me.login) ? fn(req, res, me) : res.status(403).json({ error: "forbidden" })));
  mountPlugins(route, admin, { ...d, tellAdmins, everyone: (ev, x) => io.emit(ev, x) }, uploads);
  const one = (v, list) => (list.includes(v) ? v : ""), text = (v) => String(v || "").trim().slice(0, 80).toLowerCase(), from = (v) => Math.max(0, Math.min(100000, Number(v) || 0));
  let trends = null;   // counting two weeks of messages once a minute is plenty
  admin("get", "/api/v2/admin/overview", async (req, res) => {
    if (!trends || Date.now() - trends.at > 60e3) trends = { at: Date.now(), days: await adminTrends(14), stats: await adminStats() };
    const [reports, feedback, sys, plugins] = await Promise.all([adminReports({ status: "pending", limit: 5 }), adminFeedback({ status: "new", limit: 5 }), d.sysInfo(), pluginsWaiting()]);
    res.json({ stats: { ...trends.stats, online: d.onlineLogins().size }, days: trends.days, reports, feedback, sys, plugins });
  });
  admin("get", "/api/v2/admin/system", async (req, res) => res.json(await d.sysInfo()));
  admin("get", "/api/v2/admin/reports", async (req, res) => {
    const r = await adminReports({ status: one(req.query.status, ["pending", "actioned", "false"]), reason: String(req.query.reason || "").replace(/\W/g, "").slice(0, 40), q: text(req.query.q), sort: req.query.sort, offset: from(req.query.offset) });
    const media = await reportMediaSummary([...new Set(r.items.map((x) => x.messageId).filter(Boolean))]);
    res.json({ ...r, items: r.items.map((x) => { const m = media.get(x.messageId); return m ? { ...x, msgType: m.msgType, media: m.msgMedia, mediaInline: m.msgMediaInline } : x; }) });
  });
  admin("get", "/api/v2/admin/feedback", async (req, res) => res.json(await adminFeedback({ status: one(req.query.status, FB_STATUS), kind: one(req.query.kind, FB_KINDS), q: text(req.query.q), sort: req.query.sort, offset: from(req.query.offset) })));
  admin("post", "/api/v2/admin/feedback/:id", async (req, res, me) => {
    const f = await getFeedback(req.params.id); if (!f) return res.status(404).json({ error: "not_found" });
    const b = req.body || {}, status = one(b.status, FB_STATUS) || f.status, reply = b.reply === undefined ? f.reply : String(b.reply || "").trim().slice(0, 2000);
    await setFeedback(f.id, { status, reply, by: me.login });
    // The person hears back when there's something to hear: an answer, or that it's done.
    if ((reply && reply !== f.reply) || (status === "done" && f.status !== "done"))
      await d.alertUser(f.login, { kind: "feedback", title: "Dialog", body: reply || "", link: "/go/settings/feedback" }, { kind: "feedback", title: "Dialog", body: reply || "Your feedback is done ✓" });
    tellAdmins("admin-news", { what: "feedback", id: f.id });
    res.json({ ok: true, item: await getFeedback(f.id) });
  });
  admin("get", "/api/v2/admin/users", async (req, res) => {
    const on = d.onlineLogins(), r = await adminUsers({ filter: one(req.query.filter, ["online", "banned", "unstable", "unverified", "admins", "bots"]), q: text(req.query.q), online: [...on.keys()].slice(0, 5000), admins: [...d.adminLogins], offset: from(req.query.offset) });
    res.json({ ...r, items: r.items.map((u) => ({ ...u, admin: d.isAdmin(u.login), online: on.has(u.login), devices: on.get(u.login)?.size || 0 })) });
  });
  // Medals: what they're worth, who gets them, and codes that hand them out.
  const cleanMedal = (b) => {
    const name = String(b.name || "").trim().slice(0, 48), icon = ([...new Intl.Segmenter().segment(String(b.icon || "").trim())][0]?.segment || "🏅").slice(0, 8);
    return { name, icon, color: /^#[0-9a-f]{6}$/i.test(b.color) ? b.color : "#f0b93a", description: String(b.description || "").trim().slice(0, 190), tier: Math.max(1, Math.min(5, Math.floor(Number(b.tier)) || 4)) };
  };
  admin("get", "/api/v2/admin/medals", async (req, res) => {
    const [list, codes, n] = await Promise.all([listAwards(), listAwardCodes(), awardOwners()]);
    res.json({ medals: list.map((a) => ({ ...medal(a, n), codes: codes.filter((c) => c.awardId === a.id) })).sort(byValue) });
  });
  const findMedal = async (id) => (await listAwards()).find((a) => a.id === Number(id));
  admin("post", "/api/v2/admin/medals", async (req, res) => {
    const m = cleanMedal(req.body || {}); if (!m.name) return res.status(400).json({ error: "bad_input" });
    const id = await createAward({ ...m, code: "m_" + crypto.randomBytes(6).toString("hex"), auto: 0 }); owners = null;
    res.json({ ok: true, id });
  });
  admin("post", "/api/v2/admin/medals/:id", async (req, res) => {
    const a = await findMedal(req.params.id); if (!a) return res.status(404).json({ error: "not_found" });
    const m = cleanMedal({ ...a, ...req.body }); if (!m.name) return res.status(400).json({ error: "bad_input" });
    await updateAward(a.id, a.auto ? { ...a, tier: m.tier } : m);   // the built-in ones are named by the app, in every language
    res.json({ ok: true });
  });
  admin("delete", "/api/v2/admin/medals/:id", async (req, res) => {
    const a = await findMedal(req.params.id); if (!a) return res.status(404).json({ error: "not_found" });
    if (a.auto) return res.status(400).json({ error: "bad_input" });   // it would come back by itself
    await deleteAward(a.id); owners = null; res.json({ ok: true });
  });
  admin("post", "/api/v2/admin/medals/:id/give", async (req, res, me) => {
    const a = await findMedal(req.params.id); if (!a) return res.status(404).json({ error: "not_found" });
    const b = req.body || {}, list = [...new Set(String(b.logins || "").toLowerCase().split(/[\s,;]+/).map((x) => x.replace(/^@/, "")).filter(Boolean))].slice(0, 200), done = [], missing = [];
    for (const l of list) {
      if (!(await getUser(l))) { missing.push(l); continue; }
      if (b.revoke) await revokeAward(l, a.id);
      else if (await grantAward(l, a.id, me.login)) await d.alertUser(l, { kind: "medal", title: a.icon + " " + a.name, body: a.description || "", link: "/go/settings/medals" }, { kind: "medal", title: "Dialog", body: a.icon + " " + a.name });
      done.push(l);
    }
    owners = null; res.json({ ok: true, done, missing });
  });
  admin("post", "/api/v2/admin/medals/:id/code", async (req, res, me) => {
    const a = await findMedal(req.params.id); if (!a) return res.status(404).json({ error: "not_found" });
    const b = req.body || {}, own = cleanCode(b.code); if (own && own.length < 6) return res.status(400).json({ error: "code_short" });
    const abc = "ABCDEFGHJKMNPQRSTUVWXYZ23456789", code = own || Array.from({ length: 12 }, () => abc[crypto.randomInt(abc.length)]).join("");
    const ok = await addAwardCode({ code, awardId: a.id, uses: Math.max(1, Math.min(100000, Math.floor(Number(b.uses)) || 1)), expires: Number(b.days) > 0 ? Date.now() + Math.min(3650, Number(b.days)) * 864e5 : 0, by: me.login });
    if (!ok) return res.status(400).json({ error: "code_taken" });
    res.json({ ok: true, code });
  });
  admin("delete", "/api/v2/admin/medals/code/:code", async (req, res) => { await dropAwardCode(cleanCode(req.params.code)); res.json({ ok: true }); });
  return { servers };
}
