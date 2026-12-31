// =====================================================================
// REQUIRED ENVIRONMENT VARIABLES (read this before deploying!)
// ---------------------------------------------------------------------
// When DB_HOST is set, you MUST also set DB_PORT — otherwise db.js silently
// defaults to port 4000 (its TiDB/Cloud-test fallback). With MySQL on 3306
// you will get ECONNREFUSED retries forever. Set DB_PORT=3306 explicitly.
//
// Also recommended when DB_HOST is set:
//   DB_USER     — sql user
//   DB_PASS     — sql password (use a secret manager; do NOT commit)
//   DB_NAME     — schema name
//   DB_SSL=true — for managed MySQL/TiDB
//   REDIS_HOST  — 127.0.0.1 in dev, your cache host in prod
//   DB_POOL     — connection-pool size (default 10)
//
// Examples:
//   Dev (local MySQL):   DB_HOST=127.0.0.1 DB_PORT=3306 DB_USER=dialog DB_PASS=dialog DB_NAME=dialog
//   Prod (managed/TLS):  DB_HOST=mysql.example.com DB_PORT=3306 DB_USER=app DB_PASS=*** DB_NAME=dialog DB_SSL=true
// =====================================================================
import "dotenv/config";
import { renderErrorPage, pickLang } from "./errors.js";
import express from "express";
import { createServer as createHttp } from "http";
import { createServer as createHttps } from "https";
import { Server } from "socket.io";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { readFileSync, existsSync, mkdirSync, writeFileSync } from "fs";
import { statfs, readdir, rm, unlink } from "fs/promises";
import { exec } from "child_process";
import { networkInterfaces, totalmem, freemem, loadavg, availableParallelism, uptime as osUptime } from "os";
import crypto from "crypto";
import { lookup as dnsLookup } from "dns";
import { promisify } from "util";
const dnsLookupAll = promisify(dnsLookup);
import webpush from "web-push";
import { AccessToken } from "livekit-server-sdk";
import * as auth from "./auth.js";
import {
  initSchema, waitForDb, saveMessage, recentMessages, messagesBefore, deleteMessage, editMessage, editMessageMarkup, getMessageMeta, toggleReaction,
  createGroup, getUserGroups, lastMessagesFor, lastMessageIds, isGroupMember, getGroupMembers, getGroup, leaveGroup, regenGroupHook,
  isGroupOwner, getGroupAvatar, getGroupBanner, setGroupBanner, isGroupPublic, getGroupMembersDetailed, addGroupMembers, removeGroupMember, renameGroup, setGroupAvatar, setGroupOwner, deleteGroup,
  createGroupInvite, getGroupInvites, revokeGroupInvite, getInviteByHash, createPendingInvite, getGroupPending, deletePendingInvite,
  updateProfile, getAvatar, getBanner, getProfileCard, getStatus, getUser, searchUsers,
  createBot, isBot, getBotByTokenHash, getBot, listBotsByOwner, countBotsByOwner, updateBot, setBotTokenHash, deleteBot,
  queueBotUpdate, getBotUpdates, deleteBotUpdatesBelow, pruneBotUpdates,
  setRelation, removeRelation, getRelationsFull, getFriendLogins, areFriends, shareGroup, isBlockedBy,
  sendFriendRequest, acceptFriend, declineFriend, removeFriend, cancelFriendRequest, haveMutualFriend, mutualFriends, mutualGroups, mutualCounts,
  getPrefs, setPrefs, dmOpen, bumpInviteUse,
  getUserThemes, getTheme, saveTheme, deleteTheme, setThemePublished, countPublished, listWorkshop, incThemeInstalls, THEME_LIMITS,
  getUserDMs, saveUserDMs, getPushPrefs, setPushPrefs,
  getPinnedChats, savePinnedChats,
  savePushSub, getPushSubs, deletePushSub, saveFcmToken, getFcmTokens, deleteFcmToken,
  getRoomWatermarks, bumpWatermarks,
  getUserByEmail, setUserEmail, markEmailVerified, setNagDismissed,
  createEmailToken, getEmailToken, deleteEmailToken,
  adminListUsers, adminStats, setUserBanned, setUserName, setUserLastIp,
  isIpBanned, banIp, unbanIp, listBannedIps,
  createReport, listReports, getReport, resolveReport, countPendingReports,
  reportMediaSummary, reportMedia, addWarning, pendingWarnings, ackWarning, warningsFor,
  favMessage, unfavMessage, favMessageIds, listFavMessages,
  registerE2eDevice, e2eDevices,
  setUserReportBan, clearUserReport, setEmailWithStamp,
  messagesFrom, firstMessageIdAtOrAfter, searchMessages, pinMessage, getPinned, replySnippet,
  listSessions, sessionInfo, deleteSessionOf, deleteOtherSessions, touchSession,
  setTotpSecret, enableTotp, disableTotp, getTotp,
  setGroupPublic, setBotPublic, listPublicGroups, listPublicBots,
  createScheduled, listScheduled, dueScheduled, markScheduledSent, deleteScheduled,
  exportAccount, eraseAccount, isGoneLogin, onMediaFreed, mediaInUse,
  createGroupAddRequest, listGroupAddRequests, getGroupAddRequest, deleteGroupAddRequest, deleteGroupAddRequestsFor,
  setUserBannedWithReason, getBanReason,
  getRichPresencePref, setRichPresencePref, listPresenceHidden, setPresenceHidden,
  listAwards, getAwardByCode, createAward, deleteAward, grantAward, revokeAward, userAwards, hasAward, awardStats, updateAward,
  getDmSettings, setDmAutoClear, allDmAutoClear,
  createSticker, editSticker, stickerSet, addStickerSet, listStickers, deleteSticker, listFavStickers, favSticker, unfavSticker,
  setSessionExpiry, getSessionExpiry, sweepExpiredSessions,
  groupPeople, isAdult, setGroupNsfw, touchDm, getMessage, addNotification, readNotifications, pruneNotifications, removeMessage, editHookMessage, messageHook, hiddenIn,
} from "./db.js";
import { cacheDel } from "./cache.js";
import { parseRoom, linkTo } from "./links.js";
import { mountPluginHost } from "./plugins.js";
import { mountSpeech } from "./speech.js";
import { mountOnce } from "./once.js";
import { allowed, mountDeviceKeys, proveSocket, watchSocket } from "./device-key.js";
import { mountV2 } from "./v2.js";
import { botServers, channelBots, channelName, channelPeople, forgetPerson, isChannel, keepsHook, levelOf, mayInChannel, outranks, PERM, seesChannel, serversErased, voiceEmpty, voiceSeat, writesChannel } from "./servers.js";
import { sendVerifyEmail, sendResetEmail, sendWelcomeEmail, mailEnabled } from "./mail.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const HISTORY_LIMIT = 25; // one chunk — initial load + each scroll-up page
// Max file attachment size — must match the client composer cap and the JSON/Socket.IO HTTP limits
// above. Increasing here without bumping the buffer limits silently drops messages with socket.io's
// PayloadTooLarge error; bumping everything in lockstep is required. Value is shared so the push
// preview and the client-side alert stay in sync.
const MAX_FILE_SIZE_MB = 75;
const MAX_FILE_BYTES = MAX_FILE_SIZE_MB * 1024 * 1024;

// ---------- Log capture (admin panel: GET /api/admin/logs) ----------
// Keep the last N console lines in a ring buffer without losing normal stdout.
const LOG_RING = [];
const LOG_RING_MAX = 500;
function pushLog(level, args) {
  try {
    const line = args.map((a) => (typeof a === "string" ? a : (() => { try { return JSON.stringify(a); } catch { return String(a); } })())).join(" ");
    LOG_RING.push({ t: Date.now(), level, line: line.slice(0, 2000) });
    if (LOG_RING.length > LOG_RING_MAX) LOG_RING.shift();
  } catch {}
}
for (const level of ["log", "info", "warn", "error"]) {
  const orig = console[level].bind(console);
  console[level] = (...args) => { pushLog(level, args); orig(...args); };
}

// Last-resort resilience: a stray DB error or unhandled rejection must NEVER take the whole
// server down — a crash drops every Socket.IO connection and kills all in-progress calls.
// Log loudly and stay up. (An ER_DUP_ENTRY from a racing user_dms save was crash-looping us.)
process.on("unhandledRejection", (e) => console.error("unhandledRejection:", (e && e.stack) || (e && e.message) || e));
process.on("uncaughtException", (e) => console.error("uncaughtException:", (e && e.stack) || (e && e.message) || e));

// In-memory mirror of banned_ips (ip -> expires|null) so the gate stays synchronous.
const bannedIps = new Map();
// Normalize IPv4-mapped IPv6 (::ffff:1.2.3.4) down to the v4 form for consistent matching.
const normIp = (ip) => String(ip || "").replace(/^::ffff:/, "").trim();
// Synchronous ban check with expiry — lazily forgets a lapsed temporary IP ban.
function ipIsBanned(ip) {
  if (!bannedIps.has(ip)) return false;
  const exp = bannedIps.get(ip);
  if (exp != null && exp < Date.now()) { bannedIps.delete(ip); unbanIp(ip).catch(() => {}); return false; }
  return true;
}

// ---------- Web Push ----------
const VAPID_PUBLIC = process.env.VAPID_PUBLIC || "";
const VAPID_PRIVATE = process.env.VAPID_PRIVATE || "";
const pushOn = !!(VAPID_PUBLIC && VAPID_PRIVATE);
if (pushOn) webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:admin@dialog.app", VAPID_PUBLIC, VAPID_PRIVATE);
// What this person wants pushed: their mutes, quiet hours and per-kind switches (synced from the
// app, since a closed app can't be asked). Cached; refreshed whenever they save.
const pushPrefs = new Map();
async function prefsFor(login) {
  if (!pushPrefs.has(login)) { try { pushPrefs.set(login, await getPushPrefs(login)); } catch { pushPrefs.set(login, {}); } }
  return pushPrefs.get(login);
}
function pushAllowed(p, payload) {
  if (payload.kind === "call") return p.call !== false && !inQuiet(p);
  if (inQuiet(p)) return false;
  if (payload.kind === "missed") return p.call !== false;
  if (payload.kind === "friend") return p.friend !== false;
  if (payload.kind === "invite") return p.invite !== false;
  const isGroup = /^@(grp|ch):/.test(String(payload.room || "")), level = isChannel(payload.room) ? levelOf(p, payload.room) : "all";
  if (level === "none" || (level === "mentions" && !payload.mention)) return false;
  if (payload.mention) return p.mention !== false;                 // mentions ping through a mute
  if (isGroup ? p.group === false : p.dm === false) return false;
  const until = p.muted && p.muted[payload.room];
  if (until !== undefined && (until === 0 || Date.now() < until)) return false;
  return true;
}
function inQuiet(p) {
  const q = p.quiet; if (!q || !q.on) return false;
  const d = new Date(Date.now() - (Number(q.tz) || 0) * 60000), mins = d.getUTCHours() * 60 + d.getUTCMinutes();
  const parse = (v) => { const [h, m] = String(v || "0:00").split(":").map(Number); return (h || 0) * 60 + (m || 0); };
  const a = parse(q.from), b = parse(q.to);
  return a <= b ? mins >= a && mins < b : mins >= a || mins < b;
}
async function sendPush(login, payload) {
  const prefs = await prefsFor(login);
  if (!pushAllowed(prefs, payload)) return;
  if (prefs.preview === false && !/^(call|missed)$/.test(payload.kind)) payload = { ...payload, body: "New message" };
  try { // «не беспокоить» — не шлём уведомления
    const st = userStatus.has(login) ? userStatus.get(login) : await getStatus(login);
    if (st === "dnd") return;
  } catch {}
  // The desktop apps have no push service: their page hands this to the shell (see desktop/README.md).
  // Same rules as every other push, because they were applied above.
  notifyUser(login, "push", payload);
  // Web Push (browsers) — VAPID.
  if (pushOn) {
    let subs = [];
    try { subs = await getPushSubs(login); } catch { subs = []; }
    const body = JSON.stringify(payload);
    await Promise.all(subs.map((s) =>
      webpush.sendNotification(s, body, payload.kind === "call" ? { TTL: 45, urgency: "high" } : { TTL: 3 * 86400 }).catch((e) => { if (e.statusCode === 404 || e.statusCode === 410) deletePushSub(s.endpoint).catch(() => {}); })
    ));
  }
  // FCM (native Android app) — the WebView can't receive Web Push.
  if (/^(msg|missed)$/.test(payload.kind) && payload.room) { if (!pushedRooms.has(login)) pushedRooms.set(login, new Set()); pushedRooms.get(login).add(payload.room); }
  sendFcm(login, payload).catch(() => {});
}
// Chats with a notification possibly still showing on a phone. Read somewhere else → take it down.
const pushedRooms = new Map();
function clearPushed(login, room) {
  const s = pushedRooms.get(login); if (!s || !s.delete(room)) return;
  if (!s.size) pushedRooms.delete(login);
  sendFcm(login, { kind: "read", room }).catch(() => {});
}

// ---------- FCM (Firebase Cloud Messaging, HTTP v1) ----------
// Service account JSON via env FCM_SA (raw JSON) or FCM_SA_PATH (file). Dependency-free:
// we mint the OAuth2 token by signing a JWT with the SA private key (RS256, node:crypto).
let fcmSA = null;
try {
  const raw = process.env.FCM_SA || (process.env.FCM_SA_PATH ? readFileSync(process.env.FCM_SA_PATH, "utf8") : "");
  if (raw) fcmSA = JSON.parse(raw);
} catch (e) { console.warn("FCM_SA parse failed:", e.message); }
const fcmOn = !!(fcmSA && fcmSA.client_email && fcmSA.private_key && fcmSA.project_id);
if (fcmOn) console.log("FCM push enabled for project", fcmSA.project_id);
let _fcmTok = null, _fcmTokExp = 0;
const b64url = (buf) => Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
async function fcmAccessToken() {
  if (_fcmTok && Date.now() < _fcmTokExp - 60000) return _fcmTok;
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = b64url(JSON.stringify({
    iss: fcmSA.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600,
  }));
  const sig = b64url(crypto.createSign("RSA-SHA256").update(header + "." + claim).sign(fcmSA.private_key));
  const jwt = `${header}.${claim}.${sig}`;
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: jwt }),
  });
  const j = await r.json();
  if (!j.access_token) throw new Error("no fcm access_token");
  _fcmTok = j.access_token; _fcmTokExp = Date.now() + (j.expires_in || 3600) * 1000;
  return _fcmTok;
}
// Stop ringing for this person everywhere (socket tabs/apps, and the Android app if it's closed).
function cancelRing(login, room) {
  notifyUser(login, "call-cancelled", { room });
  sendFcm(login, { kind: "call-cancel", room }).catch(() => {});
}
// One entry point for "tell this person something happened": store it (so it's in their Alerts on
// every device), show it live, and push it. `link` decides where a click goes, everywhere.
// `push` is optional: messages and calls send their own richer push.
async function alertUser(login, n, push) {
  try {
    const row = await addNotification(login, n, (await prefsFor(login)).alerts === false);
    notifyUser(login, "notif", row);
    if (push) sendPush(login, { ...push, link: "/go/n/" + row.id });
    return row;
  } catch (e) { console.error("alert", e.message); return null; }
}
setInterval(() => pruneNotifications().catch(() => {}), 6 * 3600000).unref();
async function sendFcm(login, payload) {
  if (!fcmOn) return;
  let tokens = [];
  try { tokens = await getFcmTokens(login); } catch { return; }
  if (!tokens.length) return;
  let at; try { at = await fcmAccessToken(); } catch (e) { console.warn("fcm token", e.message); return; }
  const url = `https://fcm.googleapis.com/v1/projects/${fcmSA.project_id}/messages:send`;
  // Data-only message so the app renders it (fires even when backgrounded/killed).
  await Promise.all(tokens.map((tk) => fetch(url, {
    method: "POST", headers: { Authorization: "Bearer " + at, "Content-Type": "application/json" },
    body: JSON.stringify({ message: {
      // A ring that arrives late is worse than none: it expires with the call.
      token: tk, android: { priority: payload.kind === "read" ? "normal" : "high", ttl: /^call/.test(payload.kind) ? "45s" : payload.kind === "read" ? "3600s" : "259200s" },
      data: { kind: String(payload.kind || ""), title: String(payload.title || "Dialog"), body: String(payload.body || ""), room: String(payload.room || ""), icon: String(payload.icon || ""), link: String(payload.link || ""),
        sender: String(payload.sender || ""), group: String(payload.group || ""), at: String(Date.now()) },
    } }),
  }).then((r) => { if (r.status === 404 || r.status === 400) deleteFcmToken(tk).catch(() => {}); }).catch(() => {})));
}

// ---------- Express ----------
const app = express();
app.set("trust proxy", 1);
// Client cap is MAX_FILE_SIZE_MB raw bytes, but base64 inflates by ~4/3;
// the JSON/Socket.IO buffer must fit the encoded payload. Compute from the raw limit.
const B64_BUFFER_MB = Math.ceil(MAX_FILE_BYTES * 4 / 3 / (1024 * 1024)) + 8; // +8 MB slack for JSON envelope
app.use(express.json({ limit: B64_BUFFER_MB + "mb" }));

// IP-ban gate — refuse everything from a banned IP (checked against the in-memory mirror).
app.use((req, res, next) => {
  if (ipIsBanned(normIp(req.ip))) return sendError(req, res, 403, { heading: "This network is blocked", headingRu: "Эта сеть заблокирована", body: "Access from your IP address has been blocked by the Dialog moderators.", bodyRu: "Доступ с вашего IP-адреса заблокирован модераторами Dialog.", error: "ip_banned" });
  next();
});

const keyPath = join(__dirname, "certs", "key.pem");
const certPath = join(__dirname, "certs", "cert.pem");
const useHttps = existsSync(keyPath) && existsSync(certPath);
const httpServer = useHttps
  ? createHttps({ key: readFileSync(keyPath), cert: readFileSync(certPath) }, app)
  : createHttp(app);

// Ping every 15s, give up after 15s more: a vanished client (closed laptop, dead network) is
// noticed in ~30s instead of socket.io's default ~45s — that's how long a call partner waits.
httpServer.requestTimeout = 30 * 60e3;   // a 75 MB upload on a slow phone takes longer than the default 5 min
const io = new Server(httpServer, { maxHttpBufferSize: B64_BUFFER_MB * 1024 * 1024, pingInterval: 15000, pingTimeout: 15000 });
// Session identity now comes from the HttpOnly cookie on the WebSocket handshake.
// Stash the token on the handshake; identify/join fall back to it when the client
// sends no token in the payload (the new default). Never blocks the connection.
io.use((socket, next) => {
  try { socket.handshake._sessTok = cookieToken({ headers: socket.handshake.headers }); } catch {}
  // Tied to a key and not proven: the page signs, then connects again (public/js/device-key.js).
  allowed(socket.handshake._sessTok, parseCookies(socket.handshake)).then((ok) => next(ok ? undefined : new Error("prove")), () => next(new Error("prove")));
});

// The native apps (Electron desktop / Android WebView) must never see the
// marketing landing or downloads pages — they should stay in the chat. They
// send a recognizable User-Agent, so we bounce any such request to /login.
// This runs BEFORE express.static so it also catches /landing.html etc.
const isNativeApp = (req) =>
  /\b(Electron|DialogApp)\b/i.test(req.headers["user-agent"] || "");
const MARKETING_PATHS = new Set([
  "/", "/landing.html", "/download", "/downloads", "/download.html", "/dialos"
]);
app.use((req, res, next) => {
  if (isNativeApp(req) && MARKETING_PATHS.has(req.path)) {
    return res.redirect(302, "/login");
  }
  next();
});

// Drop-in sound pack: the client asks which sound slots have a file in public/src/sounds/
// and uses those, keeping its built-in tones for the rest (see the README in that folder).
// Read per request, so a newly dropped file is picked up without a restart.
const SOUND_DIR = join(__dirname, "public", "src", "sounds");
app.get("/src/sounds/manifest.json", async (req, res) => {
  let files = [];
  try { files = (await readdir(SOUND_DIR)).filter((f) => /^[a-z0-9_-]+\.(mp3|ogg|wav|m4a|webm)$/i.test(f)).sort(); } catch {}
  res.set("Cache-Control", "no-cache");
  res.json({ files });
});

// The app (source in beta/, built into public/beta/). Its assets have hashed names, so they are
// cached forever; the page is served at /app further down. It used to live at /beta: those
// addresses still work.
app.get(/^\/beta(?:\/(?!assets\/).*)?$/, (req, res) => res.redirect(302, "/app" + req.originalUrl.slice(5)));
app.use("/beta/assets", express.static(join(__dirname, "public", "beta", "assets"), { immutable: true, maxAge: "1y", fallthrough: false }));

// The emoji pictures and fonts never change under one name.
app.use("/emoji", express.static(join(__dirname, "public", "emoji"), { index: false, setHeaders: (res, f) => { if (f.endsWith(".avif")) res.type("image/avif"); if (!f.endsWith(".json")) res.setHeader("Cache-Control", "public, max-age=2592000, immutable"); } }));

// index:false so "/" is not auto-served as the SPA — the marketing landing
// page owns "/", the messenger SPA lives at /login and /{lang}/... routes.
app.use(express.static(join(__dirname, "public"), { index: false }));

// ---------- Security headers ----------
// Cheap, and they close real doors: HSTS keeps the browser on TLS after the first visit (a
// downgrade is how a network attacker gets between you and the server), frame-ancestors stops
// the app being embedded and clickjacked, and a strict referrer policy keeps room ids and
// invite codes out of other sites' logs.
app.use((req, res, next) => {
  res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Content-Security-Policy", "frame-ancestors 'none'");
  res.setHeader("Permissions-Policy", "geolocation=(), payment=(), usb=()");
  next();
});

mountPluginHost(app);
mountSpeech(app, process.env.UPLOAD_DIR || join(__dirname, ".uploads"));

// ── CSRF guard ────────────────────────────────────────────────────────────────
// Now that a session can ride an ambient cookie, a cross-site page could try to
// POST with the victim's cookie attached. SameSite=Lax already stops the cookie
// being sent on cross-site POST/fetch; this is defence-in-depth. It applies ONLY
// to cookie-authenticated mutating requests, so the Bearer bot API and the
// HMAC-signed /webhook (neither carries our cookie) are untouched.
app.use((req, res, next) => {
  if (!/^(POST|PUT|PATCH|DELETE)$/.test(req.method)) return next();
  if (!req.path.startsWith("/api/")) return next();
  const c = parseCookies(req);
  const cookied = !!(c.dlg_active || c.dlg_sess || Object.keys(c).some((k) => k.startsWith("dlg_sess_")));
  if (!cookied) return next();                    // Bearer / no-cookie callers exempt
  const origin = req.headers.origin;
  if (!origin) return next();                      // no Origin: SameSite=Lax already covers it
  try { if (new URL(origin).host === req.headers.host) return next(); } catch {}
  return res.status(403).json({ error: "bad_origin" });
});

// ---------- A sign-in belongs to one browser (device-key.js) ----------
// "Chrome, Windows": what a person recognises their devices by.
const deviceName = (ua) => { const u = String(ua || ""), has = (l) => (l.find(([r]) => r.test(u)) || ["", ""])[1]; return [has([[/DialogApp|Electron/, "Dialog"], [/Edg/, "Edge"], [/OPR|Opera/, "Opera"], [/YaBrowser/, "Yandex"], [/Firefox|FxiOS/, "Firefox"], [/Chrome|CriOS/, "Chrome"], [/Safari/, "Safari"]]), has([[/Android/, "Android"], [/iPhone|iPad/, "iOS"], [/Windows/, "Windows"], [/Mac OS/, "macOS"], [/Linux|X11/, "Linux"]])].filter(Boolean).join(", ") || "?"; };
const toldStolen = new Map();
mountDeviceKeys(app, {
  cookies: parseCookies, setCookie: (res, s) => appendCookie(res, s), used: (token) => { touchSession(token).catch(() => {}); },
  drop: (res, n) => appendCookie(res, n + "=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0"),
  // The session is in use elsewhere and somebody without its key came with it. Somebody who just cleared their own browser
  // looks the same as before (same device, same address), and isn't told.
  stolen: async (token, req) => {
    try {
      const x = await sessionInfo(token), ip = normIp(req.ip) || "", name = deviceName(req.headers["user-agent"]); if (!x || (x.ip === ip && deviceName(x.ua) === name) || Date.now() - (toldStolen.get(token) || 0) < 864e5) return;
      if (toldStolen.size > 5000) toldStolen.clear(); toldStolen.set(token, Date.now());
      await alertUser(x.login, { kind: "copied", title: name, body: ip, link: "/go/settings/devices" }, { kind: "copied", title: "Dialog", body: `Somebody tried to use a copied sign-in of yours and was blocked: ${name}` });
    } catch (e) { console.error("copied", e.message); }
  },
});
// Somebody signed in with the password on a device this account hasn't been used on: its owner hears about it.
async function newDevice(login, token, req) {
  const name = deviceName(req.headers["user-agent"]), l = (await listSessions(login)).filter((s) => s.token !== token); if (!l.length || l.some((s) => deviceName(s.ua) === name)) return;
  const ip = normIp(req.ip) || ""; await alertUser(login, { kind: "signin", title: name, body: ip, link: "/go/settings/devices" }, { kind: "signin", title: "Dialog", body: "New sign-in to your account: " + name });
}

// ---------- Auth rate limiting ----------
// Brute force is the realistic attack on a login form, and there was nothing in the way.
// Two buckets: per IP (someone spraying many accounts) and per login (someone grinding one).
const authHits = new Map();   // key -> { n, until }
function authLimited(key, max, windowMs) {
  const now = Date.now();
  const e = authHits.get(key);
  if (!e || now > e.until) { authHits.set(key, { n: 1, until: now + windowMs }); return false; }
  e.n++;
  return e.n > max;
}
setInterval(() => { const now = Date.now(); for (const [k, v] of authHits) if (now > v.until) authHits.delete(k); }, 60000);
function authGuard(req, res) {
  const ip = normIp(req.ip) || "?";
  const who = String(req.body && (req.body.login || req.body.email) || "").toLowerCase().slice(0, 24);
  // 20 attempts / 5 min from one address, 8 / 5 min against one account.
  if (authLimited("ip:" + ip, 20, 300000) || (who && authLimited("who:" + who, 8, 300000))) {
    res.status(429).json({ error: "too_many_attempts" });
    return true;
  }
  return false;
}

// ---------- Uploaded media (files live on disk, NOT in MySQL) ----------
// A 75 MB attachment used to be stored as ~100 MB of base64 in messages.media and re-read in
// full on every history load. Now deliverMessage() writes the bytes once, keyed by content
// hash, and the row keeps a /uploads/<hash>.<ext> URL. Old data: rows still render as-is.
const UPLOAD_DIR = process.env.UPLOAD_DIR || join(__dirname, ".uploads");
try { mkdirSync(UPLOAD_DIR, { recursive: true }); } catch (e) { console.error("[uploads] mkdir", e.message); }
// Extension → what we're willing to hand back, and how. Anything not listed is served as an
// opaque download: never let user bytes come back as text/html or image/svg+xml, both of which
// execute script on our own origin.
const UPLOAD_TYPES = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif",
  webp: "image/webp", avif: "image/avif", bmp: "image/bmp", thumb: "image/jpeg",   // thumb: a heavy picture's small copy (v2.js)
  mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime", mkv: "video/x-matroska",
  mp3: "audio/mpeg", ogg: "audio/ogg", oga: "audio/ogg", opus: "audio/ogg",
  wav: "audio/wav", m4a: "audio/mp4", weba: "audio/webm",
};
const MIME_EXT = {
  "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp",
  "image/avif": "avif", "image/bmp": "bmp",
  "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov", "video/x-matroska": "mkv",
  "audio/mpeg": "mp3", "audio/ogg": "ogg", "audio/wav": "wav", "audio/x-wav": "wav",
  "audio/mp4": "m4a", "audio/webm": "weba", "audio/opus": "opus",
};
app.get("/uploads/:file", (req, res) => {
  const name = String(req.params.file || "");
  // Hash-derived names only — no traversal, no guessing at other people's paths.
  const m = /^([a-f0-9]{64})\.([a-z0-9]{1,5})$/.exec(name);
  if (!m) return res.status(404).end();
  const p = join(UPLOAD_DIR, name);
  if (!existsSync(p)) return res.status(404).end();
  const type = UPLOAD_TYPES[m[2]];
  res.setHeader("Content-Type", type || "application/octet-stream");
  if (!type) res.setHeader("Content-Disposition", "attachment");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
  res.setHeader("Cache-Control", "public, max-age=31536000, immutable"); // content-addressed: never changes
  res.sendFile(p);
});
// Write a data: URL to disk and return its public URL. Returns the input unchanged for
// anything that isn't worth offloading (already a URL, or small enough that a file costs more
// than the row does). Never throws — a failed write just falls back to storing the data: URL.
const OFFLOAD_MIN_BYTES = 64 * 1024;
// minBytes lets a caller force a file even for small payloads. Stickers do: they are
// referenced by URL from the picker and from every message that sends them, so they
// have to live on disk no matter how small the PNG is.
function offloadMedia(media, minBytes = OFFLOAD_MIN_BYTES) {
  try {
    if (typeof media !== "string" || !media.startsWith("data:")) return media;
    const comma = media.indexOf(",");
    if (comma < 0) return media;
    const header = media.slice(5, comma);
    if (!/;base64$/i.test(header)) return media;
    const mime = header.replace(/;base64$/i, "").toLowerCase().split(";")[0];
    const b64 = media.slice(comma + 1);
    if (Math.floor(b64.length * 3 / 4) < minBytes) return media;
    const buf = Buffer.from(b64, "base64");
    if (!buf.length) return media;
    const ext = MIME_EXT[mime] || "bin";
    const hash = crypto.createHash("sha256").update(buf).digest("hex");
    const file = `${hash}.${ext}`;
    const p = join(UPLOAD_DIR, file);
    if (!existsSync(p)) writeFileSync(p, buf);   // content-addressed → identical files dedupe
    return { media: "/uploads/" + file, size: buf.length };
  } catch (e) { console.error("[uploads] offload", e.message); return media; }
}
// Messages were deleted: their files go too, unless something else still uses them (a forward, a
// sticker, a file just uploaded and about to be sent). One at a time, so a big chat can't load the DB.
const waitingUploads = [];   // v2.js adds "is this one about to be sent?"
let sweeping = Promise.resolve();
const sweepFiles = (list) => {
  sweeping = sweeping.then(async () => {
    for (const media of list) {
      if (!/^\/uploads\/[a-f0-9]{64}\.[a-z0-9]{1,5}$/.test(media)) continue;
      if (waitingUploads.some((f) => f(media))) { setTimeout(() => sweepFiles([media]), 65 * 60e3).unref(); continue; }
      try { if (!(await mediaInUse(media))) { await rm(join(UPLOAD_DIR, media.slice(9).replace(/\.\w+$/, ".thumb")), { force: true }); await unlink(join(UPLOAD_DIR, media.slice(9))); } }
      catch (e) { if (e.code !== "ENOENT") console.error("[uploads] sweep", e.message); }
    }
  });
};
onMediaFreed(sweepFiles);
// Wrapper so callers get a uniform { media, size } no matter which branch ran.
function offloadResult(media, minBytes) {
  const out = offloadMedia(media, minBytes);
  if (out && typeof out === "object") return out;
  return { media: out, size: typeof out === "string" && out.startsWith("data:") ? Math.floor((out.length - out.indexOf(",") - 1) * 3 / 4) : 0 };
}

// Public marketing pages (must be registered before the SPA fallback below).
app.get("/", (_req, res) =>
  res.sendFile(join(__dirname, "public", "landing.html"))
);
app.get(["/download", "/downloads"], (_req, res) =>
  res.sendFile(join(__dirname, "public", "download.html"))
);
app.get(["/help", "/faq"], (_req, res) =>
  res.sendFile(join(__dirname, "public", "help.html"))
);
app.get(["/privacy", "/privacy-policy"], (_req, res) =>
  res.sendFile(join(__dirname, "public", "privacy.html"))
);
app.get(["/terms", "/tos", "/terms-of-service"], (_req, res) =>
  res.sendFile(join(__dirname, "public", "terms.html"))
);
app.get(["/guidelines", "/dcg", "/rules"], (_req, res) =>
  res.sendFile(join(__dirname, "public", "guidelines.html"))
);
// DialOS: the easter egg (a pretend OS with a terminal, tetris, snake and a dramatic exit to the app).
app.get(["/dialos", "/dialos/"], (_req, res) =>
  res.sendFile(join(__dirname, "public", "dialos.html"))
);
// Bot API documentation.
app.get(["/plugins", "/plugin-api"], (_req, res) =>
  res.sendFile(join(__dirname, "public", "plugins.html"))
);
app.get(["/bots", "/bot-api", "/docs", "/api-docs"], (_req, res) =>
  res.sendFile(join(__dirname, "public", "bots.html"))
);
// Group-invite join page (a dedicated confirmation page, not the full app).
app.get(["/invite/:code", "/join/:code"], (_req, res) =>
  res.sendFile(join(__dirname, "public", "invite.html"))
);

const bearer = (req) => (req.headers.authorization || "").replace(/^Bearer\s+/i, "");

// ── Session cookies ───────────────────────────────────────────────────────────
// The session token lives in an HttpOnly cookie the page's JS cannot read, so an
// injected script (past the CSP) still can't lift it out of localStorage — there
// is nothing there to lift. Keyed per-login so the multi-account switcher keeps
// working: dlg_sess_<login> holds each account's token, dlg_active names the one
// in use. Authorization: Bearer is still accepted as a fallback (bot API; and a
// safety net for any client still sending it).
function parseCookies(req) {
  const out = {}; const raw = req.headers && req.headers.cookie;
  if (!raw) return out;
  for (const part of raw.split(";")) {
    const i = part.indexOf("="); if (i < 0) continue;
    try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch {}
  }
  return out;
}
const COOKIE_MAXAGE = 400 * 24 * 3600; // 400d — the browser cap; session row TTL still governs
const COOKIE_ATTRS = "HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=" + COOKIE_MAXAGE;
function cookieToken(req) {
  const c = parseCookies(req);
  const active = /^[a-z0-9_]{3,24}$/.test(c.dlg_active || "") ? c.dlg_active : null;
  if (active && c["dlg_sess_" + active]) return c["dlg_sess_" + active];
  return c.dlg_sess || ""; // single-account fallback
}
// The token that authenticates a human session: cookie first, Bearer as fallback.
function sessionToken(req) { return cookieToken(req) || bearer(req); }
function appendCookie(res, str) {
  const prev = res.getHeader("Set-Cookie");
  res.setHeader("Set-Cookie", prev ? [].concat(prev, str) : str);
}
function setSession(res, login, token) {
  appendCookie(res, "dlg_sess_" + login + "=" + token + "; " + COOKIE_ATTRS);
  appendCookie(res, "dlg_active=" + login + "; " + COOKIE_ATTRS);
}
function clearSession(res, login) {
  const gone = "=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0";
  if (login) appendCookie(res, "dlg_sess_" + login + gone);
  appendCookie(res, "dlg_active" + gone);
  appendCookie(res, "dlg_sess" + gone);
}
async function authUser(req) { return auth.userByToken(sessionToken(req)); }
// Whose live connection is this? The account the page shows (`login`), if one of the sign-ins that came along is really its own; else
// the same order as every request: cookie, then token. A phone app can still hold the token of the account it used before.
async function socketUser(socket, token, login) {
  const mine = typeof login === "string" && /^[a-z0-9_]{3,24}$/.test(login) ? parseCookies(socket.handshake)["dlg_sess_" + login] : "", first = login ? [socket.handshake._sessTok, token] : [token, socket.handshake._sessTok]; let any = null;
  for (const tok of new Set([mine, ...first])) { if (!tok || typeof tok !== "string" || !(await proveSocket(socket, tok, parseCookies(socket.handshake)).catch(() => false))) continue; const p = await auth.userByToken(tok); if (p && (!login || p.login === login)) return { p, tok }; if (p) any ||= { p, tok }; }
  return any;
}
// Accounts this browser is really signed into (expired sessions don't count), the active one first.
const MAX_ACCOUNTS = 5;
async function browserAccounts(req) {
  const c = parseCookies(req), toks = Object.keys(c).filter((k) => /^dlg_sess_[a-z0-9_]{3,24}$/.test(k)).slice(0, 20);
  const users = (await Promise.all(toks.map((k) => auth.userByToken(c[k]).catch(() => null)))).filter(Boolean);
  return users.map((u) => ({ login: u.login, name: u.name })).sort((a, b) => (b.login === c.dlg_active) - (a.login === c.dlg_active));
}

// ---------- REST: аутентификация ----------
app.post("/api/register", async (req, res) => {
  try {
    if (authGuard(req, res)) return;
    const { login, name, password, email } = req.body;
    if ((await browserAccounts(req)).length >= MAX_ACCOUNTS) throw new Error("too_many_accounts");
    const out = await auth.register(login, name, password, email);
    setUserLastIp(out.profile.login, normIp(req.ip)).catch(() => {});
    const addr = String(email).trim().toLowerCase();
    // Fire-and-forget the verification + welcome emails (never block/break signup).
    sendVerification(out.profile.login, addr, out.profile.name).catch((e) => console.error("verify mail", e.message));
    sendWelcomeEmail(addr, out.profile.name).catch((e) => console.error("welcome mail", e.message));
    setSession(res, out.profile.login, out.token);
    res.json(out);
  } catch (e) { res.status(400).json({ error: e.message }); }
});
app.post("/api/login", async (req, res) => {
  try {
    if (authGuard(req, res)) return;
    const { login, password, code } = req.body;
    // ua/ip are stamped on the session row so Settings → Account can list real devices.
    const out = await auth.login(login, password, code, { ua: req.headers["user-agent"], ip: normIp(req.ip) });
    // Checked after sign-in: only now is it known whether this is one of the accounts already here.
    if ((await browserAccounts(req)).filter((a) => a.login !== out.profile.login).length >= MAX_ACCOUNTS) { await auth.logout(out.token); throw new Error("too_many_accounts"); }
    setUserLastIp(out.profile.login, normIp(req.ip)).catch(() => {});
    newDevice(out.profile.login, out.token, req).catch((e) => console.error("new device", e.message));
    evaluateAwards(out.profile.login).catch(() => {});
    setSession(res, out.profile.login, out.token);
    res.json(out);
  } catch (e) { res.status(400).json({ error: e.message }); }
});
app.get("/api/me", async (req, res) => {
  const me = await authUser(req);
  if (!me) return res.status(401).json({ error: "unauth" });
  // One write per app load keeps the device list's "last active" honest without taxing
  // every authenticated request.
  touchSession(sessionToken(req)).catch(() => {});
  res.json({ profile: me });
});
app.post("/api/logout", async (req, res) => {
  await auth.logout(sessionToken(req));
  res.json({ ok: true, next: leaveAccount(req, res) });
});
function leaveAccount(req, res) {
  const c = parseCookies(req);
  const active = c.dlg_active || null;
  // Sign out only the active account; if another account is still logged into
  // this browser, promote it so the switcher survives a logout.
  if (active) appendCookie(res, "dlg_sess_" + active + "=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0");
  const other = Object.keys(c).filter((k) => k.startsWith("dlg_sess_") && k !== "dlg_sess_" + active)
    .map((k) => k.slice("dlg_sess_".length))[0] || null;
  if (other) appendCookie(res, "dlg_active=" + other + "; " + COOKIE_ATTRS);
  else clearSession(res, null);
  return other;
}

// Multi-account: flip the active account to another one this browser is already
// signed into. Only succeeds if that account's HttpOnly session cookie exists —
// the client never holds the token, so it cannot forge a switch to an account it
// hasn't logged into in this browser.
app.get("/api/session/accounts", async (req, res) => {
  try { res.set("Cache-Control", "no-store").json({ accounts: await browserAccounts(req), max: MAX_ACCOUNTS }); } catch { res.status(500).json({ error: "server_error" }); }
});
app.post("/api/session/activate", async (req, res) => {
  const login = String(req.body.login || "").toLowerCase();
  if (!/^[a-z0-9_]{3,24}$/.test(login)) return res.status(400).json({ error: "bad_login" });
  const tok = parseCookies(req)["dlg_sess_" + login];
  if (!tok || !(await auth.userByToken(tok))) return res.status(401).json({ error: "no_session" });
  appendCookie(res, "dlg_active=" + login + "; " + COOKIE_ATTRS);
  res.json({ ok: true, login });
});
// Sign one stored account out of this browser (used by the switcher's remove).
app.post("/api/session/signout", async (req, res) => {
  const login = String(req.body.login || "").toLowerCase();
  if (!/^[a-z0-9_]{3,24}$/.test(login)) return res.status(400).json({ error: "bad_login" });
  const tok = parseCookies(req)["dlg_sess_" + login];
  if (tok) { try { await auth.logout(tok); } catch {} }
  appendCookie(res, "dlg_sess_" + login + "=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0");
  if (parseCookies(req).dlg_active === login) appendCookie(res, "dlg_active=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0");
  res.json({ ok: true });
});

// ---------- Email verification + password reset ----------
const APP_ORIGIN = process.env.APP_URL || "https://dialogmsg.xyz";
const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");
// Create a single-use token, store only its hash, return the raw token for the URL.
async function makeEmailToken(login, email, purpose, ttlMs) {
  const raw = crypto.randomBytes(32).toString("hex");
  await createEmailToken(sha256(raw), login, email, purpose, Date.now() + ttlMs);
  return raw;
}
async function sendVerification(login, email, name) {
  if (!email) return;
  const raw = await makeEmailToken(login, email, "verify", 24 * 3600 * 1000);
  await sendVerifyEmail(email, name || login, `${APP_ORIGIN}/verify?token=${raw}`);
}
// Consume a token: valid, unexpired, right purpose → returns the row, else null.
async function consumeToken(raw, purpose) {
  if (!raw) return null;
  const row = await getEmailToken(sha256(String(raw)));
  if (!row || row.purpose !== purpose) return null;
  await deleteEmailToken(row.token_hash);
  if (Number(row.expires) < Date.now()) return null;
  return row;
}
function htmlPage(title, heading, body, ok) {
  return renderErrorPage(ok ? 200 : 400, { title, heading, body, showCode: false, action: { href: "/login", en: "Open Dialog", ru: "Открыть Dialog" } });
}

// Click-through from the verification email.
app.get("/verify", async (req, res) => {
  try {
    const row = await consumeToken(req.query.token, "verify");
    if (!row) return res.status(400).send(htmlPage("Verification", "Link expired or invalid", "Request a new verification email from Dialog settings.", false));
    // Only verify if the address still matches the account's current email.
    const u = await getUser(row.login);
    if (!u || (u.email || "").toLowerCase() !== row.email.toLowerCase()) return res.status(400).send(htmlPage("Verification", "Link no longer valid", "This email address has changed. Request a new verification email.", false));
    await markEmailVerified(row.login);
    for (const tk of await import("./db.js").then((m) => m.tokensForLogin(row.login))) await import("./cache.js").then((c) => c.cacheDel("sess:" + tk));
    res.send(htmlPage("Verified", "Email verified ✓", "Your email is confirmed. You can now recover your account if you ever lose access.", true));
  } catch (e) { console.error("verify", e.message); res.status(500).send(htmlPage("Verification", "Something went wrong", "Please try again later.", false)); }
});

// Reset-password page (standalone) — reached from the reset email link.
app.get("/reset", (req, res) => res.sendFile(join(__dirname, "public", "reset.html")));

// Add / change email from the app (nag modal, settings). Changing an existing
// address is rate-limited to once a week; first-time linking is always allowed.
const EMAIL_COOLDOWN_MS = 7 * 24 * 3600 * 1000;
app.post("/api/account/email", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const email = String(req.body.email || "").trim().toLowerCase();
    if (!auth.EMAIL_RE.test(email) || email.length > 190) return res.status(400).json({ error: "bad_email" });
    const u = await getUser(me.login);
    if (email === (u.email || "")) return res.status(400).json({ error: "same_email" });
    const last = Number(u.email_changed_at) || 0;
    if (u.email && last && Date.now() - last < EMAIL_COOLDOWN_MS) {
      return res.status(429).json({ error: "cooldown", retryAt: last + EMAIL_COOLDOWN_MS });
    }
    const taken = await getUserByEmail(email);
    if (taken && taken.login !== me.login) return res.status(400).json({ error: "email_taken" });
    await setEmailWithStamp(me.login, email);      // resets email_verified → 0, stamps time
    await setNagDismissed(me.login, false);
    for (const tk of await import("./db.js").then((m) => m.tokensForLogin(me.login))) await import("./cache.js").then((c) => c.cacheDel("sess:" + tk));
    await sendVerification(me.login, email, me.name);
    res.json({ ok: true, email, mailSent: mailEnabled(), retryAt: Date.now() + EMAIL_COOLDOWN_MS });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

// Change own display name (nickname) from the Account tab.
app.post("/api/account/nickname", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const name = String(req.body.name || "").trim().slice(0, 32);
    if (!name) return res.status(400).json({ error: "empty" });
    await setUserName(me.login, name); await forgetPerson(me.login);
    for (const tk of await import("./db.js").then((m) => m.tokensForLogin(me.login))) await import("./cache.js").then((c) => c.cacheDel("sess:" + tk));
    try {
      const friends = await getFriendLogins(me.login);
      for (const f of friends) notifyUser(f, "profile-updated", { login: me.login, name, avatarChanged: false });
      notifyUser(me.login, "profile-updated", { login: me.login, name, avatarChanged: false });
    } catch {}
    res.json({ ok: true, name });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

// ---------- Reports (moderation) ----------
// Report-reason codes double as the Dialog Community Guidelines (DCG) sections.
const REPORT_REASONS = new Set(["harassment", "hate", "threats", "nsfw", "spam", "doxxing", "illegal", "impersonation", "selfharm", "other"]);
app.post("/api/report", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const target = String(req.body.target || "").trim().toLowerCase();
    const reason = String(req.body.reason || "").trim();
    const description = String(req.body.description || "").trim();
    if (!target || target === me.login) return res.status(400).json({ error: "bad_target" });
    if (!REPORT_REASONS.has(reason)) return res.status(400).json({ error: "bad_reason" });
    // A message is linked when reporting from chat; profile/member-list reports may omit it.
    if (!(await getUser(target))) return res.status(400).json({ error: "no_user" });
    const id = await createReport({
      reporter: me.login, target, room: String(req.body.room || "").slice(0, 64),
      message_id: Number(req.body.messageId) || null, msg_preview: String(req.body.msgPreview || ""),
      reason, description,
    });
    // Ping every admin in realtime so the queue badge updates.
    for (const a of auth.ADMIN_LOGINS) notifyUser(a, "new-report", { id, target, reason });
    res.json({ ok: true, id });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

// Resend the verification email for the current address.
app.post("/api/account/resend-verify", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const u = await getUser(me.login);
    if (!u || !u.email) return res.status(400).json({ error: "no email on file" });
    if (u.email_verified) return res.json({ ok: true, alreadyVerified: true });
    await sendVerification(u.login, u.email, u.name);
    res.json({ ok: true, mailSent: mailEnabled() });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

// "Don't show the email reminder again."
app.post("/api/account/dismiss-nag", async (req, res) => {
  const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
  await setNagDismissed(me.login, true);
  for (const tk of await import("./db.js").then((m) => m.tokensForLogin(me.login))) await import("./cache.js").then((c) => c.cacheDel("sess:" + tk));
  res.json({ ok: true });
});

// Change password from the profile — requires the current password, and can
// only be done once every 3 days.
const PW_COOLDOWN_MS = 3 * 24 * 3600 * 1000;
app.post("/api/account/password", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const { current, password } = req.body || {};
    const u = await getUser(me.login);
    if (!u) return res.status(400).json({ error: "not found" });
    if (!(await auth.verifyPassword(u, String(current || "")))) return res.status(400).json({ error: "wrong_current" });
    const last = Number(u.pw_changed_at) || 0;
    if (last && Date.now() - last < PW_COOLDOWN_MS) {
      return res.status(429).json({ error: "cooldown", retryAt: last + PW_COOLDOWN_MS });
    }
    await auth.setPassword(me.login, String(password || "")); // validates length, stamps time
    // Keep THIS session, drop all others.
    const keep = sessionToken(req);
    for (const tk of await import("./db.js").then((m) => m.tokensForLogin(me.login))) {
      if (tk === keep) { await import("./cache.js").then((c) => c.cacheDel("sess:" + tk)); continue; }
      await import("./db.js").then((m) => m.deleteSession(tk)); await import("./cache.js").then((c) => c.cacheDel("sess:" + tk)); dropSockets(tk);
    }
    res.json({ ok: true, changedAt: Date.now(), retryAt: Date.now() + PW_COOLDOWN_MS });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

// Delete the account for good. Password again (and the code, with two-factor on): a borrowed
// unlocked phone must not be enough. What goes and what stays: eraseAccount in db.js.
app.post("/api/account/delete", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    if (authLimited("del:" + me.login, 8, 300000)) return res.status(429).json({ error: "too_many_attempts" });
    if (auth.isAdmin(me.login)) return res.status(403).json({ error: "admin_account" });
    const u = await getUser(me.login), { password, code } = req.body || {};
    if (!u || !(await auth.verifyPassword(u, String(password || "")))) return res.status(400).json({ error: "bad_password" });
    const t = await getTotp(me.login);
    if (t && t.enabled && t.secret) {
      if (!code) return res.status(400).json({ error: "totp_required" });
      if (!auth.totpVerifyOnce(me.login, t.secret, String(code))) return res.status(400).json({ error: "totp_invalid" });
    }
    // Connections first: hanging up writes to the chat, which must not happen after the chat is gone.
    const own = sessionToken(req);
    for (const id of [...(userSockets.get(me.login) || [])]) {
      const s = io.sockets.sockets.get(id); if (!s) continue;
      if (s._token !== own) s.emit("force-logout", { reason: "deleted" });
      s.disconnect(true);
    }
    const gone = await eraseAccount(me.login);
    if (!gone) return res.status(404).json({ error: "not_found" });
    for (const m of [userStatus, pushPrefs, pushedRooms, rpPrefCache, richPresence]) m.delete(me.login);
    for (const r of gone.rooms) watermarks.delete(r);
    await serversErased(gone);
    for (const g of gone.goneGroups) for (const l of g.members) { evict(l, "@grp:" + g.id); notifyUser(l, "group-deleted", { id: g.id }); }
    for (const g of gone.groups) { watermarks.delete("@grp:" + g.id); for (const l of g.members) notifyUser(l, "group-updated", { id: g.id }); }
    for (const l of gone.partners) { notifyUser(l, "room-cleared", { room: "@dm:" + [l, me.login].sort().join("~") }); notifyUser(l, "relations-changed", {}); }
    res.json({ ok: true, next: leaveAccount(req, res) });
  } catch (e) { console.error("account delete", e.message); res.status(500).json({ error: "server_error" }); }
});

// Forgot password → email a reset link. Always 200 (don't reveal which emails exist).
app.post("/api/forgot", async (req, res) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    // Rate-limit so this can't be used to email-bomb a victim (or probe by
    // timing). Still always answers 200 so it never reveals which emails exist.
    const ip = normIp(req.ip) || "?";
    if (authLimited("forgot-ip:" + ip, 5, 3600000) || (email && authLimited("forgot-em:" + email, 3, 3600000)))
      return res.json({ ok: true });
    if (auth.EMAIL_RE.test(email)) {
      const u = await getUserByEmail(email);
      if (u && u.email_verified) {
        const raw = await makeEmailToken(u.login, email, "reset", 3600 * 1000);
        await sendResetEmail(email, u.name || u.login, `${APP_ORIGIN}/reset?token=${raw}`).catch((e) => console.error("reset mail", e.message));
      }
    }
    res.json({ ok: true });
  } catch (e) { res.json({ ok: true }); }
});

// Perform the reset with a valid token.
app.post("/api/reset", async (req, res) => {
  try {
    const { token, password } = req.body || {};
    const row = await consumeToken(token, "reset");
    if (!row) return res.status(400).json({ error: "reset_link_invalid" });
    await auth.setPassword(row.login, password);
    // Invalidate every existing session for safety.
    for (const tk of await import("./db.js").then((m) => m.tokensForLogin(row.login))) { await import("./db.js").then((m) => m.deleteSession(tk)); await import("./cache.js").then((c) => c.cacheDel("sess:" + tk)); dropSockets(tk); }
    res.json({ ok: true });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

// ---------- REST: профиль ----------
app.post("/api/profile", async (req, res) => {
  try {
    const me = await authUser(req);
    if (!me) return res.status(401).json({ error: "unauth" });
    const { name, avatar, banner, description, status, activity } = req.body || {};
    const patch = {};
    if (typeof name === "string" && name.trim()) patch.name = name.trim().slice(0, 64);
    if ((avatar != null && !okImage(avatar)) || (banner != null && !okImage(banner))) return res.status(400).json({ error: "bad_image" });
    if (typeof avatar === "string") patch.avatar = avatar;
    if (typeof banner === "string") patch.banner = banner;
    if (typeof description === "string") patch.description = description.slice(0, 280);
    if (typeof activity === "string") patch.activity = activity.trim().slice(0, 80);
    if (["online", "dnd", "invisible"].includes(status)) patch.status = status;
    await updateProfile(me.login, patch);
    if (patch.status) { userStatus.set(me.login, patch.status); broadcastPresence(me.login); }
    // Broadcast name/avatar/banner changes to friends and own devices in realtime
    if (patch.name || "avatar" in patch || "banner" in patch) {
      try {
        const friends = await getFriendLogins(me.login);
        const payload = { login: me.login, name: patch.name || me.name, avatarChanged: "avatar" in patch, bannerChanged: "banner" in patch };
        for (const f of friends) notifyUser(f, "profile-updated", payload);
        notifyUser(me.login, "profile-updated", payload);
      } catch (e) { console.error("profile broadcast", e.message); }
    }
    for (const tk of await import("./db.js").then((m) => m.tokensForLogin(me.login))) await import("./cache.js").then((c) => c.cacheDel("sess:" + tk));
    const card = await getProfileCard(me.login);
    res.json({ profile: { ...me, ...patch, ...card } });
  } catch (e) { console.error(e); res.status(500).json({ error: "server error" }); }
});
app.get("/api/profile/:login", async (req, res) => {
  const card = await getProfileCard(req.params.login.toLowerCase());
  if (!card) return res.status(404).json({ error: "not found" });
  res.json({ ...card, status: effectiveStatus(card.login) });
});
// 1×1 прозрачный PNG — отдаём при отсутствии аватара вместо 404, чтобы не сыпались ошибки в консоли
// у клиентов с большим списком чатов (каждый видимый собеседник без аватара иначе логирует ERR).
// Avatars and banners come from users, and the declared type used to be echoed as Content-Type:
// "data:text/html;base64,…" as an avatar was a page running script on our own origin.
const SAFE_IMAGE = /^data:(image\/(?:png|jpe?g|gif|webp|avif|bmp));base64,([A-Za-z0-9+/=\s]*)$/i;
const IMG_CAP = 5_000_000;
// "" clears the picture, a valid image sets it, anything else is refused.
const okImage = (v) => v === "" || (typeof v === "string" && v.length <= IMG_CAP && SAFE_IMAGE.test(v));
const TRANSPARENT_PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");
const sendTransparent = (res) => { res.set("Content-Type", "image/png"); res.set("Cache-Control", "public, max-age=60"); res.send(TRANSPARENT_PNG); };
// Default PFP fallback chain: pfp.svg (when user drops the file) > lil_dialog.webp (mini-logo) > 1×1 transparent.
// Served as image/svg+xml so <img> in the browser renders it directly without a data-URL round-trip.
const PFP_DEFAULT_PATH  = join(__dirname, "public", "src", "pfp.svg");
const PFP_FALLBACK_PATH = join(__dirname, "public", "src", "lil_dialog.webp");
const sendPfpDefault = (res) => {
  res.set("Cache-Control", "public, max-age=60");
  if (existsSync(PFP_DEFAULT_PATH))  return res.type("image/svg+xml").sendFile(PFP_DEFAULT_PATH);
  if (existsSync(PFP_FALLBACK_PATH)) return res.type("image/webp").sendFile(PFP_FALLBACK_PATH);
  sendTransparent(res);
};
app.get("/api/avatar/:login", async (req, res) => {
  try {
    const dataUrl = await getAvatar(req.params.login.toLowerCase());
    if (!dataUrl) return sendPfpDefault(res);
    const m = SAFE_IMAGE.exec(dataUrl);
    if (!m) return sendPfpDefault(res);
    res.set("Content-Type", m[1]); res.set("Cache-Control", "public, max-age=60");
    res.send(Buffer.from(m[2], "base64"));
  } catch { sendPfpDefault(res); }
});
// Profile banner — no default image (unset = 404, client hides the banner strip).
app.get("/api/banner/:login", async (req, res) => {
  try {
    const dataUrl = await getBanner(req.params.login.toLowerCase());
    if (!dataUrl) return res.status(404).end();
    const m = SAFE_IMAGE.exec(dataUrl);
    if (!m) return res.status(404).end();
    res.set("Content-Type", m[1]); res.set("Cache-Control", "public, max-age=60");
    res.send(Buffer.from(m[2], "base64"));
  } catch { res.status(404).end(); }
});
app.get("/api/group-avatar/:id", async (req, res) => {
  try {
    const dataUrl = await getGroupAvatar(req.params.id);
    if (!dataUrl && req.query.own) return res.status(204).end();   // the beta draws initials instead
    if (!dataUrl) return sendPfpDefault(res);
    const m = SAFE_IMAGE.exec(dataUrl); if (!m) return sendPfpDefault(res);
    res.set("Content-Type", m[1]); res.set("Cache-Control", "public, max-age=60");
    res.send(Buffer.from(m[2], "base64"));
  } catch { sendPfpDefault(res); }
});
// Group / channel banner — unset = 404 (the client falls back to a gradient).
app.get("/api/group-banner/:id", async (req, res) => {
  try {
    if (!/^\d+$/.test(req.params.id)) return res.status(404).end();
    const dataUrl = await getGroupBanner(req.params.id);
    const m = dataUrl && SAFE_IMAGE.exec(dataUrl);
    if (!m) return res.status(404).end();
    res.set("Content-Type", m[1]); res.set("Cache-Control", "public, max-age=60");
    res.send(Buffer.from(m[2], "base64"));
  } catch { res.status(404).end(); }
});
app.get("/api/user/:login", async (req, res) => {
  try {
    const u = await getUser(req.params.login.toLowerCase());
    if (!u) return res.status(404).json({ error: "not found" });
    res.json({ ok: true, login: u.login, name: u.name });
  } catch (e) { console.error("user get", e.message); res.status(500).json({ error: "server error" }); }
});
// Public user search (session-authed so anonymous clients can't scrape the roster).
// Powers the "find anyone" chat-search suggestions.
app.get("/api/users/search", async (req, res) => {
  const me = await authUser(req);
  if (!me) return res.status(401).json({ error: "unauthorized" });
  try {
    const users = (await searchUsers(req.query.q, 8)).filter((u) => u.login !== me.login);
    res.json({ ok: true, users });
  } catch (e) { console.error("user search", e.message); res.status(500).json({ error: "server error" }); }
});
// Основные CRUD для групп: list / create / leave.
// ВАЖНО: эти маршруты идут ПЕРВЫМИ — Express сопоставляет по порядку объявления. Если поставить их после , GET /api/groups уйдёт в POST с :id='', а POST /api/groups/:id/leave может перепутаться.
// Клиент (app.js) вызывает вот эти три маршрута, но раньше сервер возвращал 404 — отсюда жалобы «группы сломались».

// Chat-list previews: the last message of each of your chats, in one query. Only rooms you're
// in are answered (DMs you're part of, groups you're a member of). E2E text never leaves.
app.post("/api/chat-previews", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const asked = Array.isArray(req.body && req.body.rooms) ? req.body.rooms.filter((r) => typeof r === "string").slice(0, 200) : [];
    const myGroups = new Set((await getUserGroups(me.login)).map((g) => "@grp:" + g.id));
    const rooms = asked.filter((r) => (r.startsWith("@dm:") && r.slice(4).split("~").includes(me.login)) || myGroups.has(r));
    const out = {};
    for (const m of await lastMessagesFor(rooms, me.login)) out[m.room] = { type: m.type, text: m.type === "e2e" ? "" : m.text || "", mediaName: m.mediaName, ts: Number(m.ts), ...(m.type === "call_started" && { name: m.name, from: m.fromLogin }) };
    res.json(out);
  } catch (e) { console.error("chat previews", e.message); res.status(500).json({ error: "server error" }); }
});
app.get("/api/groups", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    res.json({ groups: await getUserGroups(me.login) });
  } catch (e) { console.error("group list", e.message); res.status(500).json({ error: "server error" }); }
});
app.get("/api/groups/:id", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const id = req.params.id;
    if (!/^\d+$/.test(id)) return res.status(400).json({ error: "bad id" });
    const g = await getGroup(id); if (!g) return res.status(404).json({ error: "not found" });
    const inside = await isGroupMember(id, me.login);
    if (!inside && !(await isGroupPublic(id))) return res.status(404).json({ error: "not found" });
    const members = inside ? await getGroupMembersDetailed(id) : [];
    const hook = (g.channel && g.owner === me.login && g.hook_secret) ? `${APP_ORIGIN}/api/hook/${g.id}/${g.hook_secret}` : null;
    res.json({ ok: true, id: g.id, name: g.name, owner: g.owner, members, channel: !!g.channel, hook, isPublic: !!g.is_public, about: g.about || "" });
  } catch (e) { console.error("group get", e.message); res.status(500).json({ error: "server error" }); }
});
app.post("/api/groups", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const name = String(req.body?.name || "").trim();
    if (!name) return res.status(400).json({ error: "name required" });
    // Дублирруем name обрезкой и лимитом (VARCHAR(64) в schema), отбрасываем пустые.
    const cleanName = name.slice(0, 64);
    // members — comma-list (UI пикер может отправить несколько за раз). createGroup() сам добавляет owner
    // и дедупит INSERT IGNORE по (group_id,login) — дубли и owner-дубли безопасно.
    const memberList = [...new Set(String(req.body?.members || "").split(",").map((s) => s.trim().toLowerCase()).filter((l) => l && l !== me.login))];
    const isChannel = !!req.body?.channel;
    const hookSecret = isChannel ? crypto.randomBytes(16).toString("hex") : null;
    const id = await createGroup(cleanName, me.login, [], isChannel, hookSecret);
    await bringIn(me, id, memberList.slice(0, 100));
    // Опциональный аватар: если передали — ставим отдельным UPDATE (не в createGroup, тот его не принимает). Лимит 3 MB как в rename/avatar верху.
    if (req.body?.avatar && okImage(req.body.avatar)) await setGroupAvatar(id, req.body.avatar);
    // Рассылаем group-updated всем новым участникам (включая овнера), чтобы их клиенты показали группу в списке чатов без ручного refetch.
    try { for (const l of await getGroupMembers(id)) notifyUser(l, "group-updated", { id }); } catch {}
    res.json({ ok: true, id, name: cleanName });
  } catch (e) { console.error("group create", e.message); res.status(500).json({ error: "server error" }); }
});
// Incoming webhook — external services POST here to publish a message into a channel.
const _hookLast = new Map();
app.post("/api/hook/:id/:secret", async (req, res) => {
  const id = req.params.id; if (!/^\d+$/.test(id)) return res.status(404).json({ error: "not_found" });
  const g = await getGroup(id);
  if (!g || !g.channel || !g.hook_secret || g.hook_secret !== req.params.secret) return res.status(404).json({ error: "not_found" });
  if (Date.now() - (_hookLast.get(id) || 0) < 800) return res.status(429).json({ error: "rate_limited" });
  const text = String(req.body?.text || "").trim(); if (!text) return res.status(400).json({ error: "empty" });
  _hookLast.set(id, Date.now());
  const name = String(req.body?.name || g.name || "Webhook").slice(0, 64);
  const buttons = normalizeButtons(req.body?.reply_markup || req.body?.buttons);
  try { await deliverMessage({ room: "@grp:" + id, fromLogin: g.owner, name, type: "text", text: text.slice(0, 4000), buttons }); res.json({ ok: true }); }
  catch (e) { console.error("hook", e.message); res.status(500).json({ error: "server error" }); }
});
// Owner: rotate the channel webhook secret (invalidates the old URL).
app.post("/api/groups/:id/hook/regen", async (req, res) => {
  const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
  const id = req.params.id; if (!/^\d+$/.test(id)) return res.status(400).json({ error: "bad_id" });
  const g = await getGroup(id); if (!g || !g.channel) return res.status(404).json({ error: "not_found" });
  if (g.owner !== me.login) return res.status(403).json({ error: "forbidden" });
  const secret = crypto.randomBytes(16).toString("hex");
  await regenGroupHook(id, secret);
  res.json({ ok: true, hook: `${APP_ORIGIN}/api/hook/${id}/${secret}` });
});
app.post("/api/groups/:id/leave", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const id = req.params.id;
    if (!/^\d+$/.test(id)) return res.status(400).json({ error: "bad id" });
    // Проверяем что группа вообще существует и пользователь её участник — иначе 404 вместо молчаливого 200.
    const g = await getGroup(id); if (!g) return res.status(404).json({ error: "not found" });
    if (!(await isGroupMember(id, me.login))) return res.status(404).json({ error: "not a member" });
    // Если уходит овнер — группа становится «безхозной». Мы не передаём владение автоматом (это большой UX-шок) — вместо этого: если овнер в группе один, автоматически удаляем группу; иначе просто выводим из group_members.
    const wasOwner = g.owner === me.login;
    const membersBefore = await getGroupMembers(id);
    const willDelete = wasOwner && membersBefore.length === 1;
    if (!willDelete) {
      saveSystemMessage("@grp:" + id, me.login, me.name, "leave", "");
    }
    await leaveGroup(id, me.login);
    evict(me.login, "@grp:" + id);
    if (willDelete) {
      // Одинокий участник — он же овнер; после leaveGroup() группа пуста, а сообщения в нёй орфаны. Проще всё удалить целиком.
      await deleteGroup(id);
      notifyUser(me.login, "group-deleted", { id });
    } else {
      // Если ушёл овнер и в группе остались люди — передаём владение первому по алфавиту
      // (getGroupMembersDetailed сортирует по u.name). Иначе chat_groups.owner останется указывать
      // на ушедшего, и все owner-only маршруты (rename/avatar/members/delete/pending) начнут 403'ить.
      if (wasOwner) {
        const remaining = await getGroupMembersDetailed(id);
        if (remaining.length) await setGroupOwner(id, remaining[0].login);
      }
      // Оповещаем оставшихся участников — они должны увидеть обновлённый список без этого юзера.
      try { for (const l of await getGroupMembers(id)) notifyUser(l, "group-updated", { id }); } catch {}
    }
    res.json({ ok: true });
  } catch (e) { console.error("group leave", e.message); res.status(500).json({ error: "server error" }); }
});

// Redeem an invite code → auto-join (must be BEFORE "/api/groups/:id" or Express
// matches :id="redeem" and this never runs — that was why joining silently failed).
// Unauthenticated → {loginRequired:true}; authenticated → joins directly.
app.post("/api/groups/redeem", async (req, res) => {
  try {
    const me = await authUser(req);
    if (!me) return res.json({ loginRequired: true });
    const code = String(req.body.code || "").trim();
    if (!code) return res.status(400).json({ error: "no code" });
    const inv = await getInviteByHash(hashInviteCode(code));
    if (!inv) return res.json(await v2.servers.useInvite(me, code));   // a server's, or nobody's
    if (inv.expires != null && inv.expires < Date.now()) { await revokeGroupInvite(inv.id).catch(() => {}); return res.json({ ok: false, status: "expired" }); }
    if (inv.max_uses != null && inv.uses >= inv.max_uses) { await revokeGroupInvite(inv.id).catch(() => {}); return res.json({ ok: false, status: "used_up" }); }
    if (await isGroupMember(inv.group_id, me.login)) return res.json({ ok: true, status: "already", group: inv.group_id });
    await addGroupMembers(inv.group_id, [me.login]); // the link IS the invitation — no approval
    const u = await getUser(me.login);
    if (u) saveSystemMessage("@grp:" + inv.group_id, me.login, u.name, "join", "");
    await bumpInviteUse(inv.id);
    for (const l of await getGroupMembers(inv.group_id)) notifyUser(l, "group-updated", { id: inv.group_id });
    res.json({ ok: true, status: "joined", group: inv.group_id });
  } catch (e) { console.error("redeem", e.message); res.status(500).json({ error: "server error" }); }
});

// Управление (только владелец): rename / avatar / add / remove / delete
// Membership is checked when a socket enters a room, so losing it has to push the socket out:
// otherwise a removed member keeps receiving (and posting) until they reload.
function evict(login, room) {
  for (const sid of [...(userSockets.get(login) || [])]) {
    const c = callRooms.get(room);
    if (c && c.has(sid)) { io.to(sid).emit("call-kicked", { by: "" }); removeFromCall(room, sid); }
    if (socketRoom.get(sid) !== room) continue;
    const sock = io.sockets.sockets.get(sid);
    if (sock && sock._leaveRoom) sock._leaveRoom();
    io.to(sid).emit("room-closed", { room });
  }
}
// A signed-out session must not live on in an open socket.
function dropSockets(token) {
  for (const sock of io.sockets.sockets.values()) if (sock._sess && sock._sess === token) { sock.emit("force-logout", { reason: "revoked" }); sock.disconnect(true); }
}
// Somebody was asked into a group. A friend's group is entered at once ("Enter groups by itself", on unless switched
// off); a stranger's, and an 18+ one for somebody who isn't known to be an adult, stays a question.
// "Friends can add me to groups" switched off means nobody may even ask. → who couldn't be asked
async function bringIn(me, id, logins) {
  const g = await getGroup(id), room = "@grp:" + id, blocked = [], icon = `${APP_ORIGIN}/api/group-avatar/${id}`, a = g.channel ? "a channel" : "a group";
  for (const login of logins) {
    const p = await getPrefs(login);
    if (!p.groupAdd || (await isBlockedBy(me.login, login)) || !(await getUser(login))) { blocked.push(login); continue; }
    if (await isGroupMember(id, login)) continue;
    if (p.groupAuto && (await areFriends(me.login, login)) && !(await tooYoung(login, room))) {
      await addGroupMembers(id, [login]); await deleteGroupAddRequestsFor(id, login); saveSystemMessage(room, login, (await getUser(login)).name, "join", ""); notifyUser(login, "groups-changed", {});
      const what = { kind: "invite", title: g.name, body: me.name + " added you to " + a }; alertUser(login, { ...what, actor: me.login, room, link: linkTo(room, login) }, { ...what, room, icon }); continue;
    }
    const reqId = await createGroupAddRequest(id, me.login, login);
    notifyUser(login, "group-invite", { id: reqId, groupId: Number(id), groupName: g.name, channel: !!g.channel, fromLogin: me.login, fromName: me.name });
    const what = { kind: "invite", title: g.name, body: me.name + " invited you to " + a };
    alertUser(login, { ...what, actor: me.login, room, link: "/go/people/requests" }, { ...what, room: "", icon });
  }
  return blocked;
}
async function notifyGroup(id, event, data) { try { for (const l of await getGroupMembers(id)) notifyUser(l, event, data); } catch {} }
app.post("/api/groups/:id", async (req, res) => {
  const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
  const id = req.params.id;
  if (!(await isGroupOwner(id, me.login))) return res.status(403).json({ error: "not owner" });
  const { name, avatar, banner, nsfw } = req.body || {};
  if (typeof nsfw === "boolean") {
    if (nsfw && (await isAdult(me.login)) !== true) return res.status(403).json({ error: "age" });
    await setGroupNsfw(id, nsfw); const room = "@grp:" + id;
    if (nsfw) for (const l of await getGroupMembers(id)) if (await tooYoung(l, room)) evict(l, room);
  }
  if (typeof name === "string" && name.trim()) await renameGroup(id, name.trim().slice(0, 64));
  if ((avatar != null && !okImage(avatar)) || (banner != null && !okImage(banner))) return res.status(400).json({ error: "bad_image" });
  if (typeof avatar === "string") await setGroupAvatar(id, avatar);
  // banner: a data:image URL sets it, "" removes it.
  if (typeof banner === "string") {
    await setGroupBanner(id, banner || null);
  }
  await notifyGroup(id, "group-updated", { id }); res.json({ ok: true });
});
app.post("/api/groups/:id/members", async (req, res) => {
  const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
  const id = req.params.id;
  if (!(await isGroupOwner(id, me.login))) return res.status(403).json({ error: "not owner" });
  const room = "@grp:" + id;
  const before = await getGroupMembers(id);
  if (Array.isArray(req.body.add)) {
    const requested = req.body.add.map((l) => String(l).toLowerCase()), blocked = await bringIn(me, id, requested);
    if (blocked.length && blocked.length === requested.length) { res.json({ ok: false, error: "add_blocked", blocked }); return; }
  }
  if (req.body.remove) {
    const login = String(req.body.remove).toLowerCase();
    const u = await getUser(login);
    await removeGroupMember(id, login);
    evict(login, room);
    if (u) saveSystemMessage(room, login, u.name, "leave", "");
  }
  const after = await getGroupMembers(id);
  for (const l of new Set([...before, ...after])) notifyUser(l, "group-updated", { id });
  res.json({ ok: true });
});
app.delete("/api/groups/:id", async (req, res) => {
  const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
  const id = req.params.id;
  if (!(await isGroupOwner(id, me.login))) return res.status(403).json({ error: "not owner" });
  const members = await getGroupMembers(id);
  await deleteGroup(id);
  for (const l of members) { evict(l, "@grp:" + id); notifyUser(l, "group-deleted", { id }); }
  res.json({ ok: true });
});

// ---------- REST: приглашения в группу (invite-codes + suggestion queue) ----------
// Шарабельные коды. Все участники могут создать (любой код — входная точка в группу, можно расшарить).
// Приватный ключ: SHA-256 хеш кода хранится в БД; plaintext 22-символьный код отдаётся клиенту
// ОДИН РАЗ при создании (как пароль). Поиск при redeem — по UNIQUE(code_hash), O(log n).
function genInviteCode() {
  // 16 случайных байт в base64url (~22 символа без pad). Трим хвостовых '=' для URL-чистоты.
  return crypto.randomBytes(16).toString("base64url").replace(/=+$/, "").slice(0, 22);
}
function hashInviteCode(code) {
  // Lowercase trim — чтобы случайные leading/trailing spaces в pasted-коде не ломали lookup.
  return crypto.createHash("sha256").update(String(code || "").trim().toLowerCase()).digest("hex");
}
app.post("/api/groups/:id/invites", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const id = req.params.id;
    if (!/^\d+$/.test(id) || !(await isGroupMember(id, me.login))) return res.status(403).json({ error: "no access" });
    const code = genInviteCode();
    // Optional limits: maxUses (>=1) and days (>=1). 0/absent = unlimited / never expires.
    const maxUses = Math.max(0, Math.min(9999, Number(req.body.maxUses) || 0)) || null;
    const days = Math.max(0, Math.min(365, Number(req.body.days) || 0));
    const expires = days > 0 ? Date.now() + days * 86400000 : null;
    await createGroupInvite(id, me.login, hashInviteCode(code), maxUses, expires);
    // Овнеру И создателю — обоим полезно видеть новую точку входа в списке инвайтов. Создатель не
    // получит повторного socket-event потому что генерирует код в своём клиенте и сразу ре-фетчит,
    // но emit «на всякий случай» — для апдейта UI без ручного refetch.
    const g = await getGroup(id);
    if (g) notifyUser(g.owner, "invite-created", { id });
    notifyUser(me.login, "invite-created", { id });
    res.json({ ok: true, code, url: "/invite/" + encodeURIComponent(code) });
  } catch (e) { console.error("invite create", e.message); res.status(500).json({ error: "server error" }); }
});
app.get("/api/groups/:id/invites", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const id = req.params.id;
    if (!/^\d+$/.test(id) || !(await isGroupMember(id, me.login))) return res.status(403).json({ error: "no access" });
    res.json({ invites: await getGroupInvites(id) });
  } catch (e) { console.error("invite list", e.message); res.status(500).json({ error: "server error" }); }
});
app.delete("/api/groups/:id/invites/:invId", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const id = req.params.id;
    if (!/^\d+$/.test(id)) return res.status(400).json({ error: "bad id" });
    const g = await getGroup(id); if (!g) return res.status(404).json({ error: "not found" });
    // Владелец ЛЮБОЙ код может отозвать; обычный участник — только свои (созданные им самим).
    const invId = parseInt(req.params.invId, 10);
    const all = await getGroupInvites(id);
    const target = all.find((x) => x.id === invId);
    if (!target) return res.status(404).json({ error: "not found" });
    if (g.owner !== me.login && target.creator_login !== me.login) return res.status(403).json({ error: "not allowed" });
    await revokeGroupInvite(invId);
    notifyGroup(id, "invites-changed", { id });
    res.json({ ok: true });
  } catch (e) { console.error("invite revoke", e.message); res.status(500).json({ error: "server error" }); }
});

// Public invite preview (no auth) — powers the /invite/<code> join page.
app.get("/api/invite/:code", async (req, res) => {
  try {
    const inv = await getInviteByHash(hashInviteCode(req.params.code));
    if (!inv) return res.json(await v2.servers.lookInvite(req.params.code));
    if (inv.expires != null && inv.expires < Date.now()) return res.json({ ok: false, status: "expired" });
    if (inv.max_uses != null && inv.uses >= inv.max_uses) return res.json({ ok: false, status: "used_up" });
    const g = await getGroup(inv.group_id);
    if (!g) return res.json({ ok: false, status: "invalid" });
    const members = await getGroupMembers(inv.group_id);
    res.json({ ok: true, group: { id: g.id, name: g.name, members: members.length },
      remaining: inv.max_uses == null ? null : Math.max(0, inv.max_uses - inv.uses), expires: inv.expires });
  } catch (e) { console.error("invite preview", e.message); res.status(500).json({ error: "server error" }); }
});

// In-app suggestion (любой участник может предложить друга). Цель НЕ добавляется в группу сразу —
// заявка попадает в pending и ждёт одобрения овнера. target — comma-list: пикер в одном сабмите
// может отправить несколько логинов; невалидные/уже-участники/уже-pending молча пропускаются.
app.post("/api/groups/:id/suggest", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const id = req.params.id;
    if (!/^\d+$/.test(id) || !(await isGroupMember(id, me.login))) return res.status(403).json({ error: "no access" });
    const targets = [...new Set(String(req.body.target || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean))]
      .filter((l) => l !== me.login);
    if (!targets.length) return res.status(400).json({ error: "bad target" });
    let created = 0;
    for (const target of targets) {
      if (!(await getUser(target))) continue;
      if (await isGroupMember(id, target)) continue;
      if (!(await getPrefs(target)).groupAdd) continue; // target disallows being added to groups
      const d = await createPendingInvite(id, target, me.login);
      if (!d.duplicate) {
        created++;
        const g = await getGroup(id);
        if (g) notifyUser(g.owner, "pending-new", { id, login: target, by: me.login });
        notifyUser(target, "pending-new", { id, login: target, by: me.login });
      }
    }
    res.json({ ok: true, status: "pending", created });
  } catch (e) { console.error("suggest", e.message); res.status(500).json({ error: "server error" }); }
});

// Owner-only: список ожидающих заявок (для UI в settings → groups + для refresh после socket-event).
app.get("/api/groups/:id/pending", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const id = req.params.id;
    if (!/^\d+$/.test(id) || !(await isGroupOwner(id, me.login))) return res.status(403).json({ error: "not owner" });
    res.json({ pending: await getGroupPending(id) });
  } catch (e) { console.error("pending list", e.message); res.status(500).json({ error: "server error" }); }
});

// Owner-only: approve/decline. Сначала ВЕРИФИЦИРУЕМ что pid принадлежит именно группе :id
// (подбором из getGroupPending(id) — pid это глобальный PK, но матчим по id для подстраховки).
app.post("/api/groups/:id/pending/:pid", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const id = req.params.id;
    if (!/^\d+$/.test(id) || !(await isGroupOwner(id, me.login))) return res.status(403).json({ error: "not owner" });
    const pid = parseInt(req.params.pid, 10);
    const all = await getGroupPending(id);
    const pending = all.find((p) => p.id === pid);
    if (!pending) return res.status(404).json({ error: "not found" });
    const action = String(req.body.action || "");
    if (action !== "approve" && action !== "decline") return res.status(400).json({ error: "bad action" });
    await deletePendingInvite(pid);
    const gid = parseInt(id, 10);
    if (action === "approve") {
      await addGroupMembers(id, [pending.login]);
      const u = await getUser(pending.login);
      if (u) saveSystemMessage("@grp:" + id, pending.login, u.name, "join", "");
      // group-updated рассылается notifyGroup/include через addGroupMembers; pending-resolved уходит
      // целевому юзеру только. Ид — просто id (не дублируем как group, клиент использует p.id).
      notifyUser(pending.login, "pending-resolved", { id: gid, action: "approve" });
    } else {
      notifyUser(pending.login, "pending-resolved", { id: gid, action: "decline" });
    }
    res.json({ ok: true });
  } catch (e) { console.error("pending resolve", e.message); res.status(500).json({ error: "server error" }); }
});

// ---------- REST: друзья / блокировки ----------
app.get("/api/relations", async (req, res) => {
  const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
  res.json(await getRelationsFull(me.login));
});
app.post("/api/relations", async (req, res) => {
  const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
  const target = String(req.body.target || "").toLowerCase();
  const action = req.body.action;
  if (!target || target === me.login) return res.status(400).json({ error: "bad target" });
  if (action === "block") { await setRelation(me.login, target, "block"); await removeFriend(me.login, target); notifyUser(target, "relations-changed", {}); }
  else if (action === "unblock") await removeRelation(me.login, target, "block");
  else return res.status(400).json({ error: "bad action" });
  notifyUser(me.login, "relations-changed", {});
  res.json({ ok: true });
});
// Can `from` send `to` a friend request, given `to`'s privacy preference?
async function canFriendRequest(from, to) {
  const p = await getPrefs(to);
  if (p.friendReq === "nobody") return false;
  if (p.friendReq === "fof") return await haveMutualFriend(from, to); // friends-of-friends only
  return true; // everyone
}

// ---------- REST: privacy preferences ----------
app.get("/api/prefs", async (req, res) => {
  const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
  res.json(await getPrefs(me.login));
});
app.post("/api/prefs", async (req, res) => {
  const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
  const patch = {};
  if (["everyone", "fof", "nobody"].includes(req.body.friendReq)) patch.friendReq = req.body.friendReq;
  if (typeof req.body.groupAdd === "boolean") patch.groupAdd = req.body.groupAdd;
  if (typeof req.body.groupAuto === "boolean") patch.groupAuto = req.body.groupAuto;
  if (typeof req.body.readReceipts === "boolean") patch.readReceipts = req.body.readReceipts;
  if (typeof req.body.dmOpen === "boolean") patch.dmOpen = req.body.dmOpen;
  await setPrefs(me.login, patch);
  for (const tk of await import("./db.js").then((m) => m.tokensForLogin(me.login))) await import("./cache.js").then((c) => c.cacheDel("sess:" + tk));
  res.json({ ok: true, prefs: await getPrefs(me.login) });
});

// ---------- REST: Themes (studio + workshop) ----------
app.get("/api/themes", async (req, res) => {
  const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
  res.json({ themes: await getUserThemes(me.login), limits: THEME_LIMITS, published: await countPublished(me.login) });
});
app.post("/api/themes", async (req, res) => {
  const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
  const { id, name, tokens } = req.body || {};
  if (!tokens || typeof tokens !== "object") return res.status(400).json({ error: "bad_tokens" });
  const out = await saveTheme(me.login, { id: id || null, name, tokens });
  if (out.error) return res.status(400).json(out);
  res.json({ ok: true, id: out.id });
});
app.delete("/api/themes/:id", async (req, res) => {
  const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
  await deleteTheme(me.login, Number(req.params.id) || 0);
  res.json({ ok: true });
});
app.post("/api/themes/:id/publish", async (req, res) => {
  const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
  const id = Number(req.params.id) || 0;
  const th = await getTheme(id);
  if (!th || th.owner !== me.login) return res.status(404).json({ error: "not_found" });
  const publish = !!req.body.published;
  if (publish && !th.published && (await countPublished(me.login)) >= THEME_LIMITS.published) {
    return res.status(400).json({ error: "publish_limit", limit: THEME_LIMITS.published });
  }
  await setThemePublished(me.login, id, publish);
  res.json({ ok: true, published: publish });
});
app.get("/api/themes/workshop", async (req, res) => {
  const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
  res.json({ themes: await listWorkshop(String(req.query.q || ""), String(req.query.sort || "popular")) });
});
app.post("/api/themes/:id/install", async (req, res) => {
  const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
  const th = await getTheme(Number(req.params.id) || 0);
  if (!th || !th.published) return res.status(404).json({ error: "not_found" });
  await incThemeInstalls(th.id);
  res.json({ ok: true, theme: { name: th.name, tokens: th.tokens, owner: th.owner } });
});

function friendAlert(to, me, body, link) {
  const what = { kind: "friend", title: me.name, body };
  return alertUser(to, { ...what, actor: me.login, link }, { ...what, room: "", icon: `${APP_ORIGIN}/api/avatar/${me.login}` });
}
app.post("/api/friend", async (req, res) => {
  const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
  const target = String(req.body.target || "").toLowerCase();
  const action = req.body.action;
  if (!target || target === me.login) return res.status(400).json({ error: "bad target" });
  if (action === "request") {
    if (!(await getUser(target))) return res.status(404).json({ error: "not found" });
    if (await isBlockedBy(me.login, target)) return res.status(403).json({ error: "req_blocked" });
    const relBefore = await getRelationsFull(me.login), repeat = relBefore.sent.includes(target) || relBefore.friends.includes(target);
    // Bots skip the privacy gate and auto-accept (handled in sendFriendRequest).
    if (!(await isBot(target)) && !(await canFriendRequest(me.login, target))) return res.status(403).json({ error: "req_blocked" });
    await sendFriendRequest(me.login, target);
    if (!repeat && !(await isBot(target))) friendAlert(target, me, "wants to be your friend", "/go/people/requests");
  }
  else if (action === "accept") {
    // Only a request that exists can be accepted — this used to befriend anyone who was named.
    if (!(await getRelationsFull(me.login)).incoming.includes(target)) return res.status(404).json({ error: "no_request" });
    await acceptFriend(me.login, target);
    readNotifications(me.login, { kind: "friend", actor: target }).then(() => notifyUser(me.login, "notif-read", { actor: target })).catch(() => {});
    friendAlert(target, me, "accepted your friend request", "/go/dm/" + me.login);
  }
  else if (action === "decline") { await declineFriend(me.login, target); readNotifications(me.login, { kind: "friend", actor: target }).then(() => notifyUser(me.login, "notif-read", { actor: target })).catch(() => {}); }
  else if (action === "remove") await removeFriend(me.login, target);
  // Take back a request you sent (the row is keyed the other way round from "decline").
  else if (action === "cancel") await cancelFriendRequest(me.login, target);
  else return res.status(400).json({ error: "bad action" });
  notifyUser(target, "relations-changed", {}); notifyUser(me.login, "relations-changed", {});
  res.json({ ok: true });
});

// Mutual friends: a per-contact list, and a one-shot map of counts for all my friends.
app.get("/api/mutual/:login", async (req, res) => {
  const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
  try {
    const other = String(req.params.login).toLowerCase();
    const [mutual, groups] = await Promise.all([mutualFriends(me.login, other), other === me.login ? [] : mutualGroups(me.login, other)]);
    res.json({ ok: true, mutual, groups });
  }
  catch (e) { console.error("mutual", e.message); res.status(500).json({ error: "server error" }); }
});
app.get("/api/mutuals", async (req, res) => {
  const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
  try { res.json({ ok: true, counts: await mutualCounts(me.login) }); }
  catch (e) { console.error("mutuals", e.message); res.status(500).json({ error: "server error" }); }
});

// ---------- REST: DM синхронизация ----------
app.get("/api/dms", async (req, res) => {
  const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
  res.json(await getUserDMs(me.login));
});
app.post("/api/dms", async (req, res) => {
  const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
  const list = Array.isArray(req.body.dms) ? req.body.dms.slice(0, 50) : [];
  try { await saveUserDMs(me.login, list); res.json({ ok: true }); }
  catch (e) { console.error("saveUserDMs", e.message); res.status(500).json({ error: "save_failed" }); }
});

// ---------- REST: закреплённые чаты (серверная синхронизация) ----------
app.get("/api/pins", async (req, res) => {
  const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
  res.json(await getPinnedChats(me.login));
});
app.post("/api/pins", async (req, res) => {
  const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
  const keys = Array.isArray(req.body.keys) ? req.body.keys.slice(0, 200) : [];
  await savePinnedChats(me.login, keys);
  res.json({ ok: true });
});

// ---------- REST: Админка (только для ADMIN_LOGINS) ----------
async function requireAdmin(req, res) {
  const me = await authUser(req);
  if (!me) { res.status(401).json({ error: "unauth" }); return null; }
  if (!auth.isAdmin(me.login)) { res.status(403).json({ error: "forbidden" }); return null; }
  return me;
}
// Invalidate every session for a login and disconnect all its live sockets.
async function kickAllDevices(login) {
  for (const tk of await import("./db.js").then((m) => m.tokensForLogin(login))) {
    await import("./db.js").then((m) => m.deleteSession(tk));
    await import("./cache.js").then((c) => c.cacheDel("sess:" + tk));
  }
  const ids = userSockets.get(login);
  if (ids) for (const id of [...ids]) {
    const s = io.sockets.sockets.get(id);
    if (s) { s.emit("force-logout", { reason: "kicked" }); s.disconnect(true); }
  }
}

app.get("/api/admin/stats", async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  res.json({ ...(await adminStats()), online: userSockets.size, reports: await countPendingReports() });
});
// ---- Reports review ----
app.get("/api/admin/reports", async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const list = await listReports({ filter: String(req.query.filter || "pending"), q: String(req.query.q || ""), sort: String(req.query.sort || "new") });
  // Attach what the reported message actually was, so a reported image or voice
  // note can be reviewed instead of guessed at from a text preview.
  const ids = [...new Set(list.map((r) => Number(r.message_id)).filter(Boolean))];
  const media = await reportMediaSummary(ids);
  res.json(list.map((r) => ({ ...r, ...(media.get(Number(r.message_id)) || {}) })));
});
// Legacy rows keep the attachment inline as base64; too big to ship with the whole
// list, so the admin pulls one at a time.
app.get("/api/admin/reports/:id/media", async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const rep = await getReport(req.params.id);
  if (!rep || !rep.message_id) return res.status(404).json({ error: "no_media" });
  const m = await reportMedia(rep.message_id);
  if (!m || !m.media) return res.status(404).json({ error: "no_media" });
  res.json({ type: m.type, media: m.media, mediaName: m.media_name || null });
});
app.get("/api/admin/reports-count", async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  res.json({ pending: await countPendingReports() });
});
// Resolve a report: IP-ban the target (days or life) OR mark it a false report.
app.post("/api/admin/reports/:id/resolve", async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const rep = await getReport(req.params.id);
  if (!rep) return res.status(404).json({ error: "no_report" });
  const action = String(req.body.action || "");
  if (action === "false") {
    await resolveReport(rep.id, { status: "false", resolution: "false", by: (await authUser(req)).login });
    return res.json({ ok: true });
  }
  // Warn: deliver a custom notice to the reported user and close the report.
  // No ban, no "unstable" mark — the point is the message.
  if (action === "warn") {
    const text = String(req.body.text || "").trim().slice(0, 2000);
    if (!text) return res.status(400).json({ error: "empty_text" });
    const by = (await authUser(req)).login;
    const id = await addWarning({ login: rep.target, text, by, reportId: rep.id });
    notifyUser(rep.target, "admin-warning", { id, text, by, createdAt: Date.now() });
    await resolveReport(rep.id, { status: "actioned", resolution: "warned", by });
    return res.json({ ok: true, warned: rep.target });
  }
  if (action === "ipban") {
    const life = !!req.body.life;
    const days = life ? 0 : Math.max(1, Number(req.body.days) || 1);
    const until = life ? null : Date.now() + days * 86400000;
    const durationMs = life ? 0 : days * 86400000;   // 0 = life (for the unstable tooltip)
    // Mark the account "unstable" (guilty) + set the login-block window; life = hard ban.
    await setUserReportBan(rep.target, { until, reason: rep.reason, durationMs });
    if (life) await setUserBanned(rep.target, true);
    // IP-ban the target's last-known IP for the same window.
    const u = await getUser(rep.target);
    const ip = normIp(u && u.last_ip);
    if (ip) await applyIpBan(ip, "report:" + rep.reason, until);
    await kickAllDevices(rep.target);
    await resolveReport(rep.id, { status: "actioned", resolution: life ? "ipban_life" : ("ipban_" + days + "d"), ban_until: until, by: (await authUser(req)).login });
    return res.json({ ok: true });
  }
  res.status(400).json({ error: "bad_action" });
});
// Lift a user's "unstable" mark (reporter forgave / appeal granted).
app.post("/api/admin/clear-unstable", async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const login = String(req.body.login || "").toLowerCase();
  if (!login) return res.status(400).json({ error: "bad_target" });
  await clearUserReport(login);
  if (!(await getUser(login)).banned) { /* allow login again if not hard-banned */ }
  for (const tk of await import("./db.js").then((m) => m.tokensForLogin(login))) await import("./cache.js").then((c) => c.cacheDel("sess:" + tk));
  res.json({ ok: true });
});
app.get("/api/admin/users", async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const users = await adminListUsers(String(req.query.q || ""), 200);
  const onlineSet = new Set(userSockets.keys());
  res.json(users.map((u) => ({ ...u, online: onlineSet.has(u.login), devices: (userSockets.get(u.login) || new Set()).size })));
});
app.get("/api/admin/logs", async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  res.json(LOG_RING.slice(-300));
});
// Server resource usage for the admin Logs tab (RAM + disk + load).
app.get("/api/admin/sys", async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const mem = { total: totalmem(), free: freemem(), rss: process.memoryUsage().rss };
  let disk = null;
  try { const s = await statfs("/"); disk = { total: s.blocks * s.bsize, free: s.bavail * s.bsize }; } catch (e) { console.warn("statfs", e.message); }
  res.json({ mem, disk, load: loadavg(), uptime: osUptime(), procUptime: process.uptime() });
});
app.get("/api/admin/banned-ips", async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  res.json(await listBannedIps());
});
// Live devices for a user (socket id + ip), so an admin can kick a single device.
app.get("/api/admin/devices", async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const login = String(req.query.login || "").toLowerCase();
  const ids = userSockets.get(login) || new Set();
  const out = [];
  for (const id of ids) {
    const s = io.sockets.sockets.get(id);
    out.push({ id, ip: s ? s._ip : null, room: socketRoom.get(id) || null });
  }
  res.json(out);
});
app.post("/api/admin/ban", async (req, res) => {
  const me = await requireAdmin(req, res); if (!me) return;
  const login = String(req.body.login || "").toLowerCase();
  const banned = !!req.body.banned;
  if (!login || auth.isAdmin(login)) return res.status(400).json({ error: "bad_target" });
  // A ban carries a reason: one of the guideline codes, or free text the admin typed.
  const reason = String(req.body.reason || "").slice(0, 300).trim();
  await setUserBannedWithReason(login, banned, reason);
  if (banned) await kickAllDevices(login); // block login + kick everywhere
  res.json({ ok: true });
});
app.post("/api/admin/kick", async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const login = String(req.body.login || "").toLowerCase();
  if (!login) return res.status(400).json({ error: "bad_target" });
  await kickAllDevices(login);
  res.json({ ok: true });
});
app.post("/api/admin/kick-device", async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const id = String(req.body.socketId || "");
  const s = io.sockets.sockets.get(id);
  if (!s) return res.status(404).json({ error: "no_device" });
  if (s._token) { await import("./db.js").then((m) => m.deleteSession(s._token)); await import("./cache.js").then((c) => c.cacheDel("sess:" + s._token)); }
  s.emit("force-logout", { reason: "kicked" }); s.disconnect(true);
  res.json({ ok: true });
});
// Apply an IP ban (expires = null for life), sync the in-memory map, and kick live sockets on it.
async function applyIpBan(ip, reason, expires = null) {
  await banIp(ip, reason, expires);
  bannedIps.set(ip, expires);
  for (const s of io.sockets.sockets.values()) if (s._ip === ip) { s.emit("banned", { ip: true }); s.disconnect(true); }
}
app.post("/api/admin/ban-ip", async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  // Ban a raw IP, or the last-known IP of a login. Optional `days` → temporary.
  let ip = normIp(req.body.ip || "");
  const login = String(req.body.login || "").toLowerCase();
  const days = Number(req.body.days) || 0;
  const expires = days > 0 ? Date.now() + days * 86400000 : null;
  if (!ip && login) { const u = await getUser(login); ip = normIp(u && u.last_ip); if (login && !days) await setUserBanned(login, true); }
  if (!ip) return res.status(400).json({ error: "no_ip" });
  await applyIpBan(ip, req.body.reason || (login ? "user:" + login : null), expires);
  if (login && !days) await kickAllDevices(login);
  res.json({ ok: true, ip });
});
app.post("/api/admin/unban-ip", async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const ip = normIp(req.body.ip || "");
  await unbanIp(ip); bannedIps.delete(ip);
  res.json({ ok: true });
});
app.post("/api/admin/rename", async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const login = String(req.body.login || "").toLowerCase();
  const name = String(req.body.name || "").trim();
  if (!login || !name) return res.status(400).json({ error: "bad_input" });
  await setUserName(login, name); await forgetPerson(login);
  for (const tk of await import("./db.js").then((m) => m.tokensForLogin(login))) await import("./cache.js").then((c) => c.cacheDel("sess:" + tk));
  try {
    const friends = await getFriendLogins(login);
    for (const f of friends) notifyUser(f, "profile-updated", { login, name, avatarChanged: false });
    notifyUser(login, "profile-updated", { login, name, avatarChanged: false });
  } catch {}
  res.json({ ok: true });
});
app.post("/api/admin/set-email", async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const login = String(req.body.login || "").toLowerCase();
  const email = String(req.body.email || "").trim().toLowerCase();
  if (!login || !auth.EMAIL_RE.test(email) || email.length > 190) return res.status(400).json({ error: "bad_input" });
  const taken = await getUserByEmail(email);
  if (taken && taken.login !== login) return res.status(400).json({ error: "email_taken" });
  await setUserEmail(login, email);
  for (const tk of await import("./db.js").then((m) => m.tokensForLogin(login))) await import("./cache.js").then((c) => c.cacheDel("sess:" + tk));
  res.json({ ok: true });
});
// Email the user a password-reset link (admin-triggered).
app.post("/api/admin/send-reset", async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const login = String(req.body.login || "").toLowerCase();
  const u = await getUser(login);
  if (!u || !u.email) return res.status(400).json({ error: "no_email" });
  const raw = await makeEmailToken(u.login, u.email, "reset", 3600 * 1000);
  await sendResetEmail(u.email, u.name || u.login, `${APP_ORIGIN}/reset?token=${raw}`);
  res.json({ ok: true, email: u.email, mailSent: mailEnabled() });
});

// ---------- REST: присутствие (батч) ----------
app.post("/api/presence", async (req, res) => {
  const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
  const logins = Array.isArray(req.body.logins) ? req.body.logins.slice(0, 200) : [];
  const out = {};
  for (const l of logins) out[String(l).toLowerCase()] = effectiveStatus(String(l).toLowerCase());
  res.json(out);
});

// ---------- REST: ICE (STUN + TURN от Metered) ----------
let cachedIce = null, iceExp = 0;
// Our own coturn relay (docker-compose.prod.yml): TCP on port 80. Credentials are the standard
// TURN REST scheme — username "<expiry>:<random>", password HMAC-SHA1(TURN_SECRET, username) —
// so they expire on their own and nothing is stored.
function ownTurn() {
  const secret = process.env.TURN_SECRET; if (!secret) return [];
  const user = (Math.floor(Date.now() / 1000) + 6 * 3600) + ":" + crypto.randomBytes(6).toString("hex");
  const cred = crypto.createHmac("sha1", secret).update(user).digest("base64");
  return [{ urls: ["turn:" + new URL(APP_ORIGIN).hostname + ":80?transport=tcp"], username: user, credential: cred }];
}
app.get("/api/ice", async (req, res) => {
  // Auth-gated: these are real TURN relay credentials. Unauthenticated, anyone
  // could pull them and use the relay's bandwidth on your dime.
  if (!(await authUser(req))) return res.status(401).json({ error: "unauth" });
  const own = ownTurn(); const withOwn = (c) => ({ iceServers: [...own, ...c.iceServers] });
  if (cachedIce && Date.now() < iceExp) return res.json(withOwn(cachedIce));
  let servers = [];
  // Cloudflare Realtime TURN (free, 1 TB/month, works on 443/TCP+TLS so strict networks can't block it).
  // Needs CF_TURN_KEY_ID + CF_TURN_API_TOKEN from dash.cloudflare.com → Realtime → TURN.
  if (process.env.CF_TURN_KEY_ID && process.env.CF_TURN_API_TOKEN) {
    try {
      const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${process.env.CF_TURN_KEY_ID}/credentials/generate-ice-servers`, {
        method: "POST", headers: { Authorization: "Bearer " + process.env.CF_TURN_API_TOKEN, "Content-Type": "application/json" }, body: JSON.stringify({ ttl: 86400 }),
      });
      const j = await r.json();
      if (r.ok && Array.isArray(j.iceServers)) servers.push(...j.iceServers);
      else console.error("cloudflare turn", r.status, JSON.stringify(j).slice(0, 200));
    } catch (e) { console.error("cloudflare turn", e.message); }
  }
  const mk = process.env.METERED_API_KEY;
  if (mk) {
    try {
      const r = await fetch(`https://dialogs.metered.live/api/v1/turn/credentials?apiKey=${mk}`);
      const creds = await r.json();
      if (Array.isArray(creds)) {
        servers.push(...creds.filter((c) => /^(stun|turn|turns):/.test(c.urls || "")));
      }
    } catch (e) { console.error("metered", e.message); }
  }
  if (!servers.length) {
    servers = [{ urls: "stun:stun.l.google.com:19302" }];
    if (process.env.TURN_URL) servers.push({ urls: process.env.TURN_URL, username: process.env.TURN_USER || "", credential: process.env.TURN_PASS || "" });
  }
  cachedIce = { iceServers: servers }; iceExp = Date.now() + 1800e3;   // short, so a fixed/rotated relay is picked up quickly
  res.json(withOwn(cachedIce));
});

// ---------- REST: GIPHY-прокси ----------
app.get("/api/gif", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const key = process.env.GIPHY_KEY || "";
    if (!key) return res.json({ results: [], nokey: true });
    const q = String(req.query.q || "").slice(0, 80);
    const offset = parseInt(req.query.offset) || 0;
    const url = q
      ? `https://api.giphy.com/v1/gifs/search?api_key=${key}&q=${encodeURIComponent(q)}&limit=24&offset=${offset}&rating=pg-13`
      : `https://api.giphy.com/v1/gifs/trending?api_key=${key}&limit=24&offset=${offset}&rating=pg-13`;
    const d = await (await fetch(url)).json();
    const results = (d.data || []).map((g) => ({ preview: g.images?.fixed_width_small?.url, url: g.images?.original?.url })).filter((x) => x.url && x.preview);
    res.json({ results });
  } catch (e) { console.error("gif", e.message); res.json({ results: [], error: true }); }
});

// ---------- REST: Link preview (OpenGraph) ----------
const lpCache = new Map();
app.get("/api/link-preview", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const url = String(req.query.url || "");
    if (!/^https?:\/\//i.test(url)) return res.json({});
    if (lpCache.has(url)) return res.json(lpCache.get(url));
    const ctrl = new AbortController(); const tm = setTimeout(() => ctrl.abort(), 5000);
    let html = "";
    try {
      // safeFetch resolves the host (and every redirect hop) and refuses private IPs.
      const r = await safeFetch(url, { signal: ctrl.signal, headers: { "User-Agent": "Mozilla/5.0 (compatible; DialogBot/1.0)" } });
      clearTimeout(tm);
      if (!r) { lpCache.set(url, {}); return res.json({}); }
      if (!(r.headers.get("content-type") || "").includes("text/html")) { lpCache.set(url, {}); return res.json({}); }
      html = Buffer.from((await r.arrayBuffer()).slice(0, 200000)).toString("utf8");
    } catch { clearTimeout(tm); return res.json({}); }
    const meta = (p) => { const m = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${p}["'][^>]+content=["']([^"']*)["']`, "i")) || html.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']${p}["']`, "i")); return m ? m[1] : ""; };
    const dec = (s) => (s || "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'");
    const title = dec(meta("og:title") || (html.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1] || "");
    const data = { site: dec(meta("og:site_name")) || new URL(url).hostname.replace(/^www\./, ""), title, description: dec(meta("og:description") || meta("description")).slice(0, 200), image: meta("og:image"), url };
    const out = (data.title || data.image) ? data : {};
    if (lpCache.size > 500) lpCache.clear();
    lpCache.set(url, out);
    res.json(out);
  } catch { res.json({}); }
});

// ---------- REST: LiveKit (SFU) токен ----------
const LK_URL = process.env.LIVEKIT_URL || "";
const LK_KEY = process.env.LIVEKIT_API_KEY || "";
const LK_SECRET = process.env.LIVEKIT_API_SECRET || "";
const lkOn = !!(LK_URL && LK_KEY && LK_SECRET);
const lkRoom = (room) => "d_" + Buffer.from(room).toString("base64url"); // валидное имя комнаты для LiveKit
async function lkToken(login, name, room) {
  const at = new AccessToken(LK_KEY, LK_SECRET, { identity: login, name, ttl: "2h" });
  at.addGrant({ roomJoin: true, room: lkRoom(room), canPublish: true, canSubscribe: true });
  return at.toJwt();
}
app.get("/api/livekit/token", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    if (!lkOn) return res.json({ enabled: false });
    const room = String(req.query.room || "");
    // доступ к приватным комнатам — как в join
    if (room.startsWith("@dm:")) { if (!room.slice(4).split("~").includes(me.login)) return res.status(403).json({ error: "no access" }); }
    else if (room.startsWith("@grp:")) { const g = room.slice(5); if (!/^\d+$/.test(g) || !(await isGroupMember(g, me.login))) return res.status(403).json({ error: "no access" }); }
    else return res.status(400).json({ error: "bad room" });
    res.json({ enabled: true, url: LK_URL, token: await lkToken(me.login, me.name, room) });
  } catch (e) { console.error("lk token", e.message); res.status(500).json({ error: "server error" }); }
});

// ---------- REST: Web Push ----------
// "Decline" pressed on a call notification (service worker → no socket): stop ringing everywhere
// and, in a 1-to-1 call, tell the caller.
// Latest published release, for the in-app "new version" prompt (Android app). Cached; the
// browser can't ask GitHub itself (CSP), so the server does.
let _relCache = { at: 0, data: null };
app.get("/api/app-version", async (_req, res) => {
  try {
    if (!_relCache.data || Date.now() - _relCache.at > 10 * 60000) {
      const r = await fetch("https://api.github.com/repos/VanylixCODER/Dialog/releases/latest", { headers: { "User-Agent": "dialog-server", Accept: "application/vnd.github+json" } });
      if (r.ok) {
        const j = await r.json(), apk = (j.assets || []).find((a) => /\.apk$/i.test(a.name));
        _relCache = { at: Date.now(), data: { version: String(j.tag_name || "").replace(/^v/, ""), apk: apk ? apk.browser_download_url : "", notes: String(j.body || "").slice(0, 4000) } };
      }
    }
    res.set("Cache-Control", "no-store").json(_relCache.data || { version: "", apk: "" });
  } catch { res.json({ version: "", apk: "" }); }
});
app.post("/api/call/decline", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const room = String(req.body && req.body.room || "");
    if (!(await canAccessRoom(me.login, room))) return res.status(403).json({ error: "forbidden" });
    cancelRing(me.login, room);
    const meta = callMeta.get(room), c = callRooms.get(room);
    if (meta && !meta.answered && c && room.startsWith("@dm:")) {
      clearTimeout(meta.ringTimer); meta.ringTimer = null; meta.declined = true;
      for (const [sid, info] of c) if (info.login !== me.login) io.to(sid).emit("call-declined", { room, login: me.login, name: me.name });
    }
    res.json({ ok: true });
  } catch (e) { console.error("call decline", e.message); res.status(500).json({ error: "server error" }); }
});
app.post("/api/push/prefs", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const b = req.body || {}, out = { muted: {}, quiet: null };
    for (const k of ["dm", "group", "mention", "call", "friend", "invite", "preview"]) if (typeof b[k] === "boolean") out[k] = b[k];
    if (b.muted && typeof b.muted === "object") for (const [r, u] of Object.entries(b.muted).slice(0, 500)) if (/^@(dm|grp):/.test(r)) out.muted[r] = Number(u) || 0;
    if (b.quiet && typeof b.quiet === "object") out.quiet = { on: !!b.quiet.on, from: String(b.quiet.from || "23:00").slice(0, 5), to: String(b.quiet.to || "08:00").slice(0, 5), tz: Number(b.quiet.tz) || 0 };
    const { alerts } = await prefsFor(me.login); if (typeof alerts === "boolean") out.alerts = alerts;   // set in the new client only
    await setPushPrefs(me.login, out); pushPrefs.set(me.login, out); res.json({ ok: true });
  } catch (e) { console.error("push prefs", e.message); res.status(500).json({ error: "server error" }); }
});
app.get("/api/push/key", (req, res) => res.json({ key: pushOn ? VAPID_PUBLIC : "" }));
app.post("/api/push/subscribe", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    // We POST to this address later, so it must be a real public push service, not our own network.
    if (!req.body || !/^https:\/\//i.test(String(req.body.endpoint || "")) || !(await assertPublicUrl(req.body.endpoint))) return res.status(400).json({ error: "bad sub" });
    await savePushSub(me.login, req.body); res.json({ ok: true });
  } catch (e) { console.error("push sub", e.message); res.status(500).json({ error: "server error" }); }
});
// FCM device token registration (native Android app). `enabled` tells the client
// whether the server can actually send (Firebase configured) so it can decide UX.
app.get("/api/push/fcm/status", (req, res) => res.json({ enabled: fcmOn }));
app.post("/api/push/fcm", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const token = String(req.body && req.body.token || "").trim();
    if (!token) return res.status(400).json({ error: "no token" });
    await saveFcmToken(me.login, token); res.json({ ok: true });
  } catch (e) { console.error("fcm reg", e.message); res.status(500).json({ error: "server error" }); }
});
app.post("/api/push/fcm/delete", async (req, res) => {
  try {
    const token = String(req.body && req.body.token || "").trim();
    if (token) await deleteFcmToken(token);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: "server error" }); }
});

// ---------- REST: Delete room messages (DM "delete for everyone") ----------
app.post("/api/room/:room/delete", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const room = req.params.room;
    if (!room.startsWith("@dm:")) return res.status(400).json({ error: "only DMs supported" });
    const parts = room.slice(4).split("~");
    if (!parts.includes(me.login)) return res.status(403).json({ error: "not a participant" });
    await deleteRoomMessages(room);
    const other = parts.find((l) => l !== me.login);
    if (other) notifyUser(other, "room-cleared", { room });
    res.json({ ok: true });
  } catch (e) { console.error("room delete", e.message); res.status(500).json({ error: "server error" }); }
});

// ================= Bots =================
const BOT_CAP = 3;
const botLoginOk = (l) => /^[a-z0-9_]{3,24}$/.test(l);
const newBotToken = () => "dlg_" + crypto.randomBytes(24).toString("base64url");
const botTokenHash = (tok) => crypto.createHash("sha256").update(String(tok)).digest("hex");
// When a bot's program last called us, so its owner sees whether it runs. Lost on a restart, back within seconds.
const botSeen = new Map();
const safeJson = (s) => { try { return JSON.parse(s) || []; } catch { return []; } };
const cleanCommands = (arr) => (Array.isArray(arr) ? arr : []).slice(0, 50)
  .map((c) => ({ command: String(c.command || "").replace(/[^a-z0-9_]/gi, "").slice(0, 32).toLowerCase(), description: String(c.description || "").slice(0, 120) }))
  .filter((c) => c.command);

// ---- Owner management (authenticated with the user's session, NOT a bot token) ----
app.get("/api/dev/bots", async (req, res) => {
  const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
  const bots = await listBotsByOwner(me.login);
  res.json({ ok: true, cap: BOT_CAP, bots: bots.map((b) => ({ login: b.login, name: b.name, description: b.description || "", webhook: b.bot_webhook || "", miniapp: b.bot_miniapp || "", privacy: !!b.bot_privacy, public: !!b.bot_public, secret: b.bot_webhook_secret || "", seen: botSeen.get(b.login) || 0, commands: safeJson(b.bot_commands), created_at: b.created_at })) });
});
app.post("/api/dev/bots", async (req, res) => {
  const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
  const login = String(req.body.login || "").trim().toLowerCase();
  const name = String(req.body.name || "").trim().slice(0, 64) || login;
  if (!botLoginOk(login)) return res.status(400).json({ error: "bad_login" });
  if ((await getUser(login)) || (await isGoneLogin(login))) return res.status(400).json({ error: "login_taken" });
  if (await countBotsByOwner(me.login) >= BOT_CAP) return res.status(400).json({ error: "bot_cap", cap: BOT_CAP });
  const token = newBotToken();
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.randomBytes(64).toString("hex"); // random → bots can't password-login
  try { await createBot(login, name, me.login, botTokenHash(token), salt, hash); }
  catch (e) { console.error("createBot", e.message); return res.status(500).json({ error: "server error" }); }
  res.json({ ok: true, login, name, token });
});
app.post("/api/dev/bots/:login", async (req, res) => {
  const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
  const bot = await getBot(String(req.params.login).toLowerCase());
  if (!bot || bot.bot_owner !== me.login) return res.status(404).json({ error: "not_found" });
  const patch = {};
  if (typeof req.body.name === "string" && req.body.name.trim()) patch.name = req.body.name.trim().slice(0, 64);
  if (typeof req.body.description === "string") patch.description = req.body.description.slice(0, 280);
  if (typeof req.body.privacy === "boolean") patch.privacy = req.body.privacy ? 1 : 0;
  if ("webhook" in req.body) {
    const url = String(req.body.webhook || "").trim();
    if (url && !safeHttpUrl(url)) return res.status(400).json({ error: "bad_webhook" });
    patch.webhook = url || null;
    if (url && !bot.bot_webhook_secret) patch.webhookSecret = crypto.randomBytes(16).toString("hex");
  }
  if (Array.isArray(req.body.commands)) patch.commands = JSON.stringify(cleanCommands(req.body.commands));
  if ("miniapp" in req.body) {
    const url = String(req.body.miniapp || "").trim();
    if (url && !/^https:\/\/.+/i.test(url)) return res.status(400).json({ error: "bad_miniapp" });
    patch.miniapp = url ? url.slice(0, 300) : null;
  }
  if ((req.body.avatar != null && !okImage(req.body.avatar)) || (req.body.banner != null && !okImage(req.body.banner))) return res.status(400).json({ error: "bad_image" });
  await updateBot(bot.login, patch);
  if (typeof req.body.avatar === "string") await updateProfile(bot.login, { avatar: req.body.avatar || null });
  // Bot banner lives on its users row, like any account's — shown on its profile and in Discover.
  if (typeof req.body.banner === "string") {
    await updateProfile(bot.login, { banner: req.body.banner || null });
  }
  if (patch.name) { try { notifyUser(me.login, "profile-updated", { login: bot.login, name: patch.name }); } catch {} }
  res.json({ ok: true, webhookSecret: patch.webhookSecret || bot.bot_webhook_secret || null });
});
app.post("/api/dev/bots/:login/token", async (req, res) => {
  const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
  const bot = await getBot(String(req.params.login).toLowerCase());
  if (!bot || bot.bot_owner !== me.login) return res.status(404).json({ error: "not_found" });
  const token = newBotToken();
  await setBotTokenHash(bot.login, botTokenHash(token)); botSeen.delete(bot.login);
  res.json({ ok: true, token });
});
app.delete("/api/dev/bots/:login", async (req, res) => {
  const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
  const bot = String(req.params.login).toLowerCase(), servers = await botServers(bot), ok = await deleteBot(bot, me.login);
  if (ok) await serversErased({ goneServers: [], servers }); res.json({ ok });
});

// ---- Telegram-style bot HTTP API (authenticated with the bot token) ----
async function botInRoom(botLogin, room) {
  if (!room || typeof room !== "string") return false;
  if (room.startsWith("@dm:")) return room.slice(4).split("~").includes(botLogin);
  if (room.startsWith("@grp:")) { const gid = room.slice(5); return /^\d+$/.test(gid) && await isGroupMember(gid, botLogin); }
  if (isChannel(room)) return await writesChannel(botLogin, room);
  return false;
}
async function botApi(req, res) {
  const method = req.botMethod || req.params.method;
  const token = req.botToken || bearer(req);
  const bot = token ? await getBotByTokenHash(botTokenHash(token)) : null;
  if (!bot) return res.status(401).json({ ok: false, error_code: 401, description: "Unauthorized" });
  botSeen.set(bot.login, Date.now());
  // Accept params from the JSON body OR the query string (Telegram allows both; the
  // JSON body wins on conflict). Without this, GET ...?offset=&timeout= is ignored.
  const body = { ...(req.query || {}), ...(req.body || {}) };
  const okr = (result) => res.json({ ok: true, result });
  const err = (code, desc) => res.status(code).json({ ok: false, error_code: code, description: desc });
  try {
    switch (method) {
      case "getMe": return okr({ id: bot.login, login: bot.login, name: bot.name, is_bot: true, description: bot.description || "", miniapp: bot.bot_miniapp || "" });
      case "setMiniApp": {
        const url = String(body.url || "").trim();
        if (url && !/^https:\/\/.+/i.test(url)) return err(400, "bad url (https required)");
        await updateBot(bot.login, { miniapp: url ? url.slice(0, 300) : null }); return okr(true);
      }
      case "getMyCommands": return okr(safeJson(bot.bot_commands));
      case "setMyCommands": await updateBot(bot.login, { commands: JSON.stringify(cleanCommands(body.commands)) }); return okr(true);
      case "setWebhook": {
        const url = String(body.url || "").trim();
        if (url && !safeHttpUrl(url)) return err(400, "bad url (https + public host required)");
        const patch = { webhook: url || null };
        if (url) patch.webhookSecret = String(body.secret || "").slice(0, 32) || crypto.randomBytes(16).toString("hex");
        await updateBot(bot.login, patch); return okr(true);
      }
      case "deleteWebhook": await updateBot(bot.login, { webhook: null }); return okr(true);
      case "getUpdates": return botGetUpdates(bot, body, res);
      case "sendMessage": case "sendPhoto": case "sendDocument": case "sendVideo": case "sendAudio":
        return botSend(bot, method, body, okr, err);
      case "editMessageText": {
        const id = Number(body.message_id) || 0, text = String(body.text || "").trim().slice(0, 4000);
        if (!id || !text) return err(400, "message_id and text required");
        const room = await editMessage(id, bot.login, text);
        if (!room) return err(400, "message not editable"); io.to(room).emit("msg-edited", { id, text });
        // editMessageText may also carry a new keyboard (Telegram allows reply_markup here).
        if ("reply_markup" in body || "buttons" in body) {
          const buttons = normalizeButtons(body.reply_markup || body.buttons);
          const r2 = await editMessageMarkup(id, bot.login, buttons);
          if (r2) io.to(r2).emit("msg-markup", { id, buttons: buttons || null });
        }
        return okr(true);
      }
      case "editMessageReplyMarkup": {
        const id = Number(body.message_id) || 0; if (!id) return err(400, "message_id required");
        const buttons = normalizeButtons(body.reply_markup || body.buttons);
        const room = await editMessageMarkup(id, bot.login, buttons);
        if (!room) return err(400, "message not found"); io.to(room).emit("msg-markup", { id, buttons: buttons || null }); return okr(true);
      }
      case "answerCallbackQuery": {
        const cbid = String(body.callback_query_id || "");
        const p = pendingCb.get(cbid);
        if (p) { notifyUser(p.login, "cb-answer", { cbid, text: String(body.text || "").slice(0, 200), alert: !!(body.show_alert || body.alert) }); pendingCb.delete(cbid); }
        return okr(true);
      }
      case "deleteMessage": {
        const id = Number(body.message_id) || 0; if (!id) return err(400, "message_id required");
        const room = await deleteMessage(id, bot.login);
        if (!room) return err(400, "message not found"); io.to(room).emit("msg-deleted", { id }); return okr(true);
      }
      case "sendChatAction": {
        const room = String(body.chat_id || "");
        if (await botInRoom(bot.login, room)) io.to(room).emit("typing", { id: "bot:" + bot.login, name: bot.name, isTyping: body.action !== "cancel" });
        return okr(true);
      }
      default: return err(404, "Unknown method: " + method);
    }
  } catch (e) { console.error("botApi " + method, e.message); return err(500, "server error"); }
}
async function botSend(bot, method, body, okr, err) {
  const room = String(body.chat_id || "");
  if (!(await botInRoom(bot.login, room))) return err(403, "bot is not a participant of this chat");
  let type = "text", media = null, mediaName = "", text = String(body.text || body.caption || "");
  if (method !== "sendMessage") {
    media = body.media || body.photo || body.document || body.video || body.audio || body.url;
    if (!media || typeof media !== "string") return err(400, "media required (data: URL or https URL)");
    if (media.startsWith("data:")) { const c = media.indexOf(","); const b64 = c >= 0 ? media.length - c - 1 : media.length; if (Math.floor(b64 * 3 / 4) > MAX_FILE_BYTES) return err(400, "file_too_big"); }
    type = method === "sendPhoto" ? "image" : method === "sendVideo" ? "video" : method === "sendAudio" ? "audio" : "file";
    mediaName = String(body.filename || body.media_name || "file").slice(0, 255); text = "";
  } else if (!text.trim()) return err(400, "text required");
  const buttons = normalizeButtons(body.reply_markup || body.buttons);
  const payload = await deliverMessage({ room, fromLogin: bot.login, name: bot.name, from: "bot:" + bot.login, type, text, media, mediaName, buttons });
  if (!payload) return err(500, "could not send");
  return okr({ message_id: payload.id, chat: { id: room }, date: Math.floor(payload.ts / 1000), text: payload.text, from: { login: bot.login, name: bot.name, is_bot: true } });
}
function botGetUpdates(bot, body, res) {
  const offset = Number(body.offset) || 0;
  if (offset > 0) deleteBotUpdatesBelow(bot.login, offset).catch(() => {});
  const timeout = Math.min(30, Math.max(0, Number(body.timeout) || 0));
  const deadline = Date.now() + timeout * 1000;
  const poll = async () => {
    let rows = [];
    try { rows = await getBotUpdates(bot.login, offset, Number(body.limit) || 100); } catch {}
    if (rows.length || Date.now() >= deadline) {
      return res.json({ ok: true, result: rows.map((r) => { let u = {}; try { u = JSON.parse(r.update_json); } catch {} u.update_id = r.id; return u; }) });
    }
    setTimeout(poll, 1000);
  };
  poll();
}
// /bot<token>/<method> (Telegram-compatible) + /api/bot/<method> (Bearer). Registered BEFORE
// the SPA fallback so they aren't swallowed by it.
app.all(/^\/bot([A-Za-z0-9_-]+)\/([A-Za-z]+)$/, (req, res) => { req.botToken = req.params[0]; req.botMethod = req.params[1]; botApi(req, res); });
app.all("/api/bot/:method", botApi);
// Housekeeping: drop stale queued updates hourly.
setInterval(() => { pruneBotUpdates().catch(() => {}); }, 3600 * 1000);

// ---------- GitHub webhook (auto-deploy) ----------
app.post("/webhook", (req, res) => {
  const event = req.headers["x-github-event"];
  const sig = req.headers["x-hub-signature-256"];
  if (event !== "push") return res.json({ ok: true });
  // FAIL CLOSED. The old code only checked the HMAC "if (secret && sig)", so an
  // attacker who simply omitted the X-Hub-Signature-256 header skipped
  // verification entirely and could trigger a production redeploy at will
  // (git reset --hard origin/main + docker rebuild) — remote DoS and a lever to
  // force whatever sits on origin/main onto the box. Now a valid signature is
  // mandatory: no configured secret, or a missing/mismatched signature, is a
  // hard 401.
  const secret = process.env.GITHUB_WEBHOOK_SECRET;
  if (!secret) { console.error("webhook: GITHUB_WEBHOOK_SECRET unset — refusing deploy"); return res.status(503).json({ error: "webhook not configured" }); }
  if (!sig) return res.status(401).json({ error: "signature required" });
  const payload = JSON.stringify(req.body);
  const hmac = "sha256=" + crypto.createHmac("sha256", secret).update(payload, "utf-8").digest("hex");
  const a = Buffer.from(sig), b = Buffer.from(hmac);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(401).json({ error: "invalid signature" });
  res.status(202).json({ ok: true, status: "deploying" });
  const repo = process.env.HOST_REPO_PATH || "/repo";
  const gitSSH = `ssh -i /root/.ssh/id_ed25519 -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile=/dev/null`;
  // Deterministic sync: fetch + hard-reset to origin/main. This avoids the
  // `git stash && git pull` failures (merge conflicts / leftover stashes) that
  // would skip the build step and leave the container stale. Untracked files
  // (certs/, .env) are preserved by reset --hard.
  // Pushes that come close together take turns (flock), here and in the rebuild below.
  exec(`git config --global --add safe.directory ${repo}; cd ${repo} && flock .git/deploy-sync.lock sh -c "git fetch origin main 2>&1 && git reset --hard origin/main 2>&1"`,
    { timeout: 60000, env: { ...process.env, HOME: "/root", GIT_SSH_COMMAND: gitSSH } },
    (err, stdout) => {
      if (err) { console.error("deploy sync:", stdout.slice(-400), err.message); return; }
      console.log("deploy sync ok");
      const hostRepoPath = "/home/ubuntu/dialog";
      // A second push must never stop a rebuild that is already running: cut off between "remove
      // the old container" and "start the new one", the site stays down, and this webhook with it.
      // So each push gets its own deployer, and they wait for each other on a lock in the repo.
      exec(`docker run -d --rm \
        -v /var/run/docker.sock:/var/run/docker.sock \
        -v ${hostRepoPath}:${hostRepoPath} \
        -w ${hostRepoPath} \
        node:22-alpine \
        flock .git/deploy-build.lock sh -c "apk add --no-cache docker-cli docker-cli-compose >/dev/null 2>&1 && timeout 900 docker compose -f docker-compose.prod.yml up -d --no-deps --build app && docker image prune -f"`,
        { timeout: 180000 },
        (err2, stdout2) => {
          if (err2) console.error("deploy build:", stdout2.slice(-400), err2.message);
          else console.log("deploy ok:", stdout2.slice(-300));
        }
      );
    }
  );
});

// ====================== Socket.IO ======================
const rooms = new Map();        // room -> Map(socketId -> {name, login})
const userSockets = new Map();  // login -> Set(socketId)
const socketRoom = new Map();   // socketId -> room
const userStatus = new Map();   // login -> 'online'|'dnd'|'invisible'
const callRooms = new Map();    // room -> Map(socketId -> {name, login}) — кто СЕЙЧАС в звонке
const callMeta = new Map();    // room -> { startTs, initiatorLogin, initiatorName, answered, ringTimer }
const getCall = (room) => { if (!callRooms.has(room)) callRooms.set(room, new Map()); return callRooms.get(room); };
const inVoice = (room) => { const st = callMeta.get(room)?.stage; return [...new Map([...(callRooms.get(room)?.values() || [])].map((v) => [v.login, { login: v.login, name: v.name, on: st?.speakers.has(v.login) || undefined }])).values()]; };
// An auditorium: who speaks, whose hand is up (oldest first), who was invited up, whom a moderator let speak (they keep that if their connection drops).
const newStage = (max) => ({ max, speakers: new Set(), hands: new Map(), invited: new Set(), granted: new Set() });
const stagePayload = (st) => (st ? { speakers: [...st.speakers], hands: [...st.hands.keys()], max: st.max } : undefined);
function callStatePayload(room) {
  const c = callRooms.get(room);
  const logins = c ? [...new Set([...c.values()].map((v) => v.login))] : [];
  const meta = callMeta.get(room);
  if (isChannel(room)) return { room, count: logins.length, logins, people: inVoice(room), stage: stagePayload(meta?.stage), locked: false, muteOnEntry: false };
  return { room, count: logins.length, logins, locked: !!(meta && meta.locked), muteOnEntry: !!(meta && meta.muteOnEntry) };
}
// To everyone viewing the chat AND every socket in the call: a participant who has wandered
// into another chat while the call runs isn't in the chat's socket.io room any more, and used
// to miss the "they left" update entirely.
const roomMembers = async (room) => (isChannel(room) ? await channelPeople(room) : room.startsWith("@dm:") ? room.slice(4).split("~") : room.startsWith("@grp:") ? await groupPeople(room.slice(5)) : []);
function broadcastCallState(room) {
  const c = callRooms.get(room);
  io.to([room, ...(c ? c.keys() : [])]).emit("call-state", callStatePayload(room));
  // Everyone else in the chat: just "a call is on here", for the chat list.
  if (isChannel(room)) return void channelPeople(room).then((ls) => { const people = inVoice(room); for (const l of ls) notifyUser(l, "voice-live", { room, people }); }).catch(() => {});
  roomMembers(room).then((ls) => { const n = callStatePayload(room).count; for (const l of ls) notifyUser(l, "call-live", { room, count: n }); }).catch(() => {});
}
// How long someone may sit alone in a call that WAS answered before it ends for them.
// 1-on-1: the other side hung up → at once; their connection dropped → a short grace, so a
// network blip (they rejoin on reconnect) doesn't end the call. Group: a while, people return.
// Owner's call: 3 minutes alone, however the others left (hung up or dropped, 1-to-1 or group) —
// long enough to come back, short enough that nobody sits in an empty call "for ages".
const ALONE_GRACE_MS = Number(process.env.CALL_ALONE_MS) || 3 * 60 * 1000;   // env override for tests
function scheduleAloneEnd(room, delay) {
  const meta = callMeta.get(room); if (!meta) return;
  clearTimeout(meta.aloneTimer);
  meta.aloneTimer = setTimeout(() => {
    const c = callRooms.get(room);
    if (!c || new Set([...c.values()].map((v) => v.login)).size >= 2) return;   // someone came back
    for (const sid of [...c.keys()]) { io.to(sid).emit("call-auto-end", { room, reason: "alone" }); removeFromCall(room, sid); }
  }, delay);
}
// Remove one socket from a call room, running the same end-of-call bookkeeping
// (system message + meta cleanup) as a normal leave when the room empties.
// `dropped` = the socket vanished (disconnect) rather than hanging up.
function removeFromCall(room, sid, dropped = false) {
  const c = callRooms.get(room);
  if (!c || !c.has(sid)) return;
  const left = c.get(sid).login; c.delete(sid);
  const meta0 = callMeta.get(room);
  if (meta0?.stage && ![...c.values()].some((v) => v.login === left)) for (const k of ["speakers", "hands", "invited"]) meta0.stage[k].delete(left);
  if (c.size && meta0 && meta0.answered && !meta0.voice && new Set([...c.values()].map((v) => v.login)).size < 2) {
    scheduleAloneEnd(room, ALONE_GRACE_MS);
  }
  if (!c.size) {
    callRooms.delete(room);
    const meta = callMeta.get(room);
    if (meta) {
      clearTimeout(meta.ringTimer); clearTimeout(meta.aloneTimer);
      const dur = Date.now() - meta.startTs;
      if (meta.voice) voiceEmpty(room, dropped ? 25e3 : 3e3);   // a place, not a call: nothing to write down, but somebody's own channel goes
      else if (meta.answered && dur > 2000) saveSystemMessage(room, meta.initiatorLogin, meta.initiatorName, "call_ended", fmtDuration(dur));
      else {
        saveSystemMessage(room, meta.initiatorLogin, meta.initiatorName, "call_missed", fmtDuration(dur));
        // Caller left before anyone answered → stop the callees' ringtone/popup.
        for (const login of (meta.recips || [])) cancelRing(login, room);
        missedCall(room, meta);
      }
      callMeta.delete(room);
    }
  }
  broadcastCallState(room);
}
function missedCall(room, meta) {
  if (meta.declined) return;   // they saw it
  for (const login of (meta.recips || [])) alertUser(login, { kind: "call", actor: meta.initiatorLogin, room, title: meta.initiatorName, body: "Missed call", link: linkTo(room, login) },
    { kind: "missed", title: meta.initiatorName, body: "Missed call", room, icon: `${APP_ORIGIN}/api/avatar/${meta.initiatorLogin}` });
}
function fmtDuration(ms) {
  const sec = Math.floor(ms / 1000);
  const min = Math.floor(sec / 60);
  return min > 0 ? `${min}m ${sec % 60}s` : `${sec}s`;
}
async function saveSystemMessage(room, fromLogin, name, type, text) {
  // Someone may have deleted their account while a call was winding down.
  for (const l of room.startsWith("@dm:") ? room.slice(4).split("~") : [fromLogin]) if (l && !(await getUser(l).catch(() => true))) return;
  const ts = Date.now();
  const payload = { room, fromLogin, name, ts, type, text: text || "", media: null, mediaName: null, localId: null };
  try {
    payload.id = await saveMessage({ ...payload });
  } catch (e) { console.error("saveSystemMessage", e.message); return; }
  if (!payload.id) return;
  io.to(room).emit("message", payload);
  // "Call started / ended / missed" should show up as the chat-list preview for participants who
  // aren't looking at this chat — silently (no unread, no sound).
  let recips = [];
  try {
    if (!isChannel(room)) recips = await roomMembers(room);
  } catch {}
  // A call can be the first thing in a chat: it has to be in both people's lists, like a message.
  if (room.startsWith("@dm:")) { try { const [a, b] = await Promise.all(recips.map(getUser)); if (a && b) await touchDm(room, a.login, a.name, b.login, b.name, ts); } catch (e) { console.error("touchDm", e.message); } }
  for (const login of recips) notifyUser(login, "chat-preview", { room, ts, last: { type, text: payload.text, name, from: fromLogin } });
}

// Save + broadcast + notify a message into a room, then fan out to any bot participants.
// Shared by the socket "message" handler and the bot HTTP API. Returns the saved payload
// (with .id) or null if the DB rejected it. Never throws.
// Which participants a message @-mentions. `@all` (word-boundary) → everyone but the sender;
// otherwise the @login tokens that match an actual participant. recips is already scoped to the
// room (DM = the partner, group = its members), so DM mentions can only ever hit the DM partner.
// Group mentions: @all plus state-based ones the server can actually answer, since only it
// knows who is online, playing something, or sitting in a call right now.
const GROUP_MENTIONS = {
  all: () => true,
  online: (l) => effectiveStatus(l) === "online" || effectiveStatus(l) === "dnd",
  offline: (l) => effectiveStatus(l) === "offline",
  ingame: (l) => !!richPresence.get(l)?.acts.some((a) => a.type === "playing"),
  incall: (l) => { for (const c of callRooms.values()) for (const v of c.values()) if (v.login === l) return true; return false; },
};
function resolveMentions(text, recips, fromLogin, room, mass = true) {
  const s = String(text || "");
  const out = new Set();
  if (mass) for (const [key, test] of Object.entries(GROUP_MENTIONS)) {
    if (!new RegExp("(^|\\s)@" + key + "(?![\\w-])", "i").test(s)) continue;
    for (const l of recips) if (l !== fromLogin && test(l, room)) out.add(l);
  }
  if (out.size) return out;
  const toks = new Set((s.match(/@([a-z0-9_.]+)/gi) || []).map((x) => x.slice(1).toLowerCase()));
  if (!toks.size) return out;
  for (const l of recips) if (l !== fromLogin && toks.has(String(l).toLowerCase())) out.add(l);
  return out;
}

// Normalize an inline keyboard from either the Telegram shape ({inline_keyboard:[[{text,url|
// callback_data}]]}) or a flat {buttons:[[{text,url|data}]]} into the compact internal shape
// [[{t, u?, d?}]]. URL buttons are http(s) only (opened in the user's browser, never fetched
// server-side); callback buttons carry ≤64-char data. Returns null when there's nothing valid.
function normalizeButtons(input) {
  if (typeof input === "string") { try { input = JSON.parse(input); } catch { return null; } }
  let rows = null;
  if (input && input.inline_keyboard) rows = input.inline_keyboard;
  else if (Array.isArray(input)) rows = Array.isArray(input[0]) ? input : [input];
  if (!Array.isArray(rows)) return null;
  const out = [];
  for (const row of rows.slice(0, 10)) {
    if (!Array.isArray(row)) continue;
    const r = [];
    for (const b of row.slice(0, 8)) {
      if (!b || typeof b !== "object") continue;
      const t = String(b.text ?? b.t ?? "").slice(0, 64).trim();
      if (!t) continue;
      const url = String(b.url ?? b.u ?? "").trim();
      const data = String(b.callback_data ?? b.data ?? b.d ?? "").slice(0, 64);
      if (url && /^https?:\/\//i.test(url)) r.push({ t, u: url.slice(0, 500) });
      else if (data) r.push({ t, d: data });
    }
    if (r.length) out.push(r);
  }
  return out.length ? out : null;
}
// Pending callback-button presses: cbid → { login, ts }. answerCallbackQuery routes the bot's
// reply back to the user who tapped. Entries self-expire so the map can't grow unbounded.
const pendingCb = new Map();
setInterval(() => { const now = Date.now(); for (const [k, v] of pendingCb) if (now - v.ts > 120000) pendingCb.delete(k); }, 60000);

// What may be attached: bytes sent with the message, a file already on this server, or a GIPHY gif
// (the only outside host the picker offers). Any other URL would make every reader's app call it.
const MEDIA_TYPES = new Set(["image", "gif", "video", "audio", "file", "sticker"]);
function safeMedia(m) {
  if (typeof m !== "string" || !m) return null;
  if (/^data:[^,]{0,200};base64,/i.test(m)) return m;
  if (/^\/uploads\/[a-f0-9]{64}\.[a-z0-9]{1,5}$/.test(m)) return m;
  if (/^https:\/\/([a-z0-9-]+\.)*giphy\.com\/[^\s"'<>]{1,500}$/i.test(m)) return m;
  return null;
}
// A message `login` may read → the fields a forwarded copy of it carries. Encrypted originals
// can't be copied by the server, so there only the attribution is taken.
async function forwardOf(login, id) {
  const m = await getMessage(id);
  if (!m || !(await canAccessRoom(login, m.room)) || (m.type !== "e2e" && m.type !== "text" && !MEDIA_TYPES.has(m.type))) return null;
  const who = m.fwdName ? { fwdFrom: m.fwdFrom, fwdName: m.fwdName } : { fwdFrom: m.fromLogin, fwdName: m.name };   // a webhook bot has no login
  return m.type === "e2e" ? who : { ...who, type: m.type, text: m.text || "", media: m.media || null, mediaName: m.mediaName || "", mediaSize: m.mediaSize || null };
}
// May `login` write in `room` right now? The one rulebook, for both clients. A first message to
// someone who only accepts friends turns into a friend request instead (as it always has).
async function postGate(login, room) {
  if (!(await canAccessRoom(login, room))) return { ok: false, error: "no_access", emit: ["auth-error", "No access"] };
  const dmTo = dmPartner(room, login);
  if (dmTo && !(await isBot(dmTo))) {
    const no = (error, extra) => ({ ok: false, error, emit: ["dm-blocked", { partner: dmTo, ...extra }] });
    if (await isBlockedBy(login, dmTo)) return no("blocked_by_recipient", { reason: "blocked_by_recipient" });
    if (await isBlockedBy(dmTo, login)) return no("blocked_sender", { reason: "blocked_sender" });
    if (!(await mayReach(login, dmTo))) {
      if (!(await getUser(dmTo)) || !(await canFriendRequest(login, dmTo))) return no("not_accepting", { status: "blocked" });
      const repeat = (await getRelationsFull(login)).sent.includes(dmTo);
      const status = await sendFriendRequest(login, dmTo);
      const me = await getUser(login);
      if (!repeat && me) friendAlert(dmTo, me, "wants to be your friend", "/go/people/requests");
      notifyUser(dmTo, "relations-changed", {}); notifyUser(login, "relations-changed", {});
      return no("request_sent", { status });
    }
  }
  if (isChannel(room) && !(await writesChannel(login, room))) return { ok: false, error: "role", emit: ["channel-readonly", { room }] };
  if (room.startsWith("@grp:")) {
    const g = await getGroup(room.slice(5));
    if (!g) return { ok: false, error: "no_access", emit: ["auth-error", "No access"] };
    if (g.channel && g.owner !== login && !(await isBot(login))) return { ok: false, error: "readonly", emit: ["channel-readonly", { room }] };
  }
  return { ok: true };
}
const mayReach = async (from, to) => (await areFriends(from, to)) || (await shareGroup(from, to)) || (await dmOpen(to));

// `hook`: written by a webhook bot (servers.js), `hookBy`: the admin who typed it. The first goes to everyone, the second to nobody.
async function deliverMessage({ room, fromLogin, name, from, type, text, media, mediaName, localId, buttons, replyTo, fwdFrom, fwdName, mediaSize, hook, hookBy, once }) {
  const off = media ? offloadResult(media) : { media: null, size: 0 };
  // Secret DMs: the body is an opaque encrypted envelope. Preserve the "e2e" type
  // (don't let the no-media branch rewrite it to "text") and allow the larger
  // size an envelope needs (ciphertext + a wrapped key per recipient device).
  const isE2E = type === "e2e";
  const payload = {
    from: from || fromLogin, fromLogin, name, ts: Date.now(),
    type: isE2E ? "e2e" : once ? "once" : (media ? (MEDIA_TYPES.has(type) ? type : "file") : "text"),
    // Keep the caption on media too (was previously dropped) — up to 1024 chars, Telegram-style.
    text: isE2E ? String(text || "").slice(0, 64000) : String(text || "").slice(0, media ? 1024 : 4000),
    media: off.media, mediaSize: off.size || Number(mediaSize) || null, mediaName: (mediaName || "").slice(0, 255),
    buttons: buttons || null,
    replyTo: Number(replyTo) > 0 ? Number(replyTo) : null,
    fwdFrom: fwdFrom ? String(fwdFrom).slice(0, 24) : null,
    fwdName: fwdName ? String(fwdName).slice(0, 64) : null,
    localId: localId || null, ...(hook && { hook }),
  };
  // Resolve the quote once, here, so every listener gets the snippet with the message and the
  // client never has to fetch a parent that's outside its loaded window. A parent in another
  // room (or gone) simply drops the reply link.
  if (payload.replyTo) {
    try {
      const rs = await replySnippet(payload.replyTo);
      if (rs && rs.room === room) { payload.replyName = rs.name; payload.replyLogin = rs.fromLogin; payload.replyType = rs.type; payload.replyText = rs.text; }
      else payload.replyTo = null;
    } catch { payload.replyTo = null; }
  }
  payload.room = room;
  try { payload.id = await saveMessage({ ...payload, hookBy }); } catch (e) { console.error("saveMessage", e.message); }
  if (once && payload.id) { try { await onceStore.add(payload.id, once); } catch (e) { console.error("once", e.message); await deleteMessage(payload.id, fromLogin); payload.id = 0; } }
  if (!payload.id) return null;
  io.to(room).emit("message", payload);
  const capPrev = payload.text ? " " + payload.text.slice(0, 110) : "";
  const preview = payload.type === "e2e" ? "🔒 Encrypted message"
    : payload.type === "text" ? payload.text.slice(0, 120)
    : payload.type === "sticker" ? "🩷 " + (payload.mediaName || "Sticker")
    : payload.type === "image" || payload.type === "gif" ? "🖼" + (capPrev || " Photo")
    : payload.type === "video" ? "🎬" + (capPrev || " Video")
    : payload.type === "once" ? "① " + ({ image: "Photo", video: "Video" }[payload.mediaName] || "Voice message") + " to see once"
    : payload.type === "audio" ? "🎤 Voice" : "📎 " + (payload.mediaName || "File");
  let recips = [];
  const dmTo = dmPartner(room, fromLogin), inServer = isChannel(room), author = fromLogin || hookBy;
  if (dmTo) recips = [dmTo];
  else if (inServer) recips = await channelPeople(room);
  else if (room.startsWith("@grp:")) { try { recips = await groupPeople(room.slice(5)); } catch {} }
  if (dmTo) { try { const u = await getUser(dmTo); await touchDm(room, fromLogin, name, dmTo, u ? u.name : dmTo, payload.ts); } catch (e) { console.error("touchDm", e.message); } }
  const last = { type: payload.type, text: payload.type === "e2e" ? "" : String(payload.text || "").slice(0, 120), mediaName: payload.mediaName || null };
  // The sender's own other devices: their chat list moves too.
  if (!inServer) notifyUser(fromLogin, "chat-preview", { room, ts: payload.ts, last, mine: true });
  // @all in a server takes a right of its own, and a program posting to a webhook never has it.
  const mass = !inServer || (!!author && (await mayInChannel(author, room, PERM.all)));
  const mentions = payload.type === "e2e" ? new Set() : resolveMentions(payload.text, recips, author, room, mass);
  // Groups: being replied to is worth an alert. In a DM every message already is one.
  const repliedTo = !dmTo && payload.replyTo ? payload.replyLogin : null;
  const group = dmTo ? "" : inServer ? await channelName(room) : ((await getGroup(room.slice(5)).catch(() => null)) || {}).name || "";
  for (const login of recips) {
    if (login === author) continue;
    const mentioned = mentions.has(login) || (inServer && login === repliedTo), level = inServer ? levelOf(await prefsFor(login), room) : "all";
    // `last` lets the chat list show the new preview without opening the chat (the full
    // "message" event only goes to people viewing the room). Never the ciphertext of an E2E msg.
    const link = linkTo(room, login, { msg: payload.id });
    // Its own event for servers: apps from before them would take the room for a new chat.
    notifyUser(login, inServer ? "channel-ping" : "dm-ping", { room, fromLogin, ...(hook && { hook }), fromName: name, mention: mentioned, ts: payload.ts, id: payload.id, link, last });
    if ((mentioned || login === repliedTo) && level !== "none" && !isUserInRoom(login, room)) {
      alertUser(login, { kind: mentions.has(login) ? "mention" : "reply", actor: fromLogin, room, messageId: payload.id, title: name, body: preview, link });
    }
    // A mention pushes even if the recipient is elsewhere; normal msgs push only when not in the room.
    if (mentioned || !isLooking(login, room)) sendPush(login, { kind: "msg", mention: mentioned, title: group ? `${name} · ${group}` : name, sender: name, group, body: (mentioned ? "@ " : "") + preview, room, link, icon: hook ? `${APP_ORIGIN}/api/hook-avatar/${hook}` : `${APP_ORIGIN}/api/avatar/${fromLogin}` });
  }
  maybeDeliverToBots(room, payload).catch((e) => console.error("bot fanout", e.message));
  return payload;
}

const onceStore = mountOnce(app, { UPLOAD_DIR, UPLOAD_TYPES, authUser, canAccessRoom, notifyUser, people: async (room) => { const l = []; for (const x of await roomMembers(room)) if (!(await isBot(x))) l.push(x); return l; } });

// ---------- Bot fan-out (deliver incoming messages to bot participants) ----------
async function maybeDeliverToBots(room, payload) {
  if (payload.type === "once" || payload.hook || (payload.fromLogin && await isBot(payload.fromLogin))) return; // don't echo a bot's own msg back
  // Which bots are in this chat?
  let botLogins = [];
  const dmTo = dmPartner(room, payload.fromLogin);
  if (dmTo) { if (await isBot(dmTo)) botLogins = [dmTo]; }
  else if (room.startsWith("@grp:")) {
    try { const members = await getGroupMembers(room.slice(5)); for (const m of members) if (m !== payload.fromLogin && await isBot(m)) botLogins.push(m); } catch {}
  } else if (isChannel(room)) botLogins = await channelBots(room);
  if (!botLogins.length) return;
  const isGroup = room.startsWith("@grp:") || isChannel(room), title = isChannel(room) ? await channelName(room) : undefined;
  const text = payload.type === "text" ? (payload.text || "") : "";
  for (const botLogin of botLogins) {
    const bot = await getBot(botLogin);
    if (!bot) continue;
    // Group privacy: unless privacy is off, only deliver commands (/…) or @mentions of the bot.
    if (isGroup && bot.bot_privacy) {
      const mentioned = new RegExp("(^|\\s)@" + botLogin.replace(/[^a-z0-9_]/gi, "") + "\\b", "i").test(text);
      if (!(text.trim().startsWith("/") || mentioned)) continue;
    }
    const update = {
      // update_id is assigned per transport: the DB row id for getUpdates, a timestamp for webhooks
      message: {
        message_id: payload.id,
        from: { login: payload.fromLogin, name: payload.name, is_bot: false },
        chat: { id: room, type: isGroup ? "group" : "private", title },
        date: Math.floor(payload.ts / 1000),
        text: payload.type === "text" ? payload.text : undefined,
        media_type: payload.type !== "text" ? payload.type : undefined,
        media: payload.media || undefined,
        media_name: payload.mediaName || undefined,
      },
    };
    if (bot.bot_webhook) {
      const body = JSON.stringify({ ...update, update_id: Date.now() });
      postBotWebhook(bot, body);
    } else {
      try { await queueBotUpdate(botLogin, JSON.stringify(update)); } catch (e) { console.error("queueBotUpdate", e.message); }
    }
  }
}
function postBotWebhook(bot, body) {
  const url = bot.bot_webhook;
  if (!safeHttpUrl(url)) return;
  const sig = crypto.createHmac("sha256", bot.bot_webhook_secret || "").update(body).digest("hex");
  const ctrl = new AbortController(); const tm = setTimeout(() => ctrl.abort(), 8000);
  // assertPublicUrl at call time closes the set-now / rebind-later gap: a webhook
  // saved as a public host that later resolves to an internal one is refused here.
  safeFetch(url, { method: "POST", signal: ctrl.signal, headers: { "Content-Type": "application/json", "X-Dialog-Signature": "sha256=" + sig, "User-Agent": "DialogBot/1.0" }, body })
    .catch(() => { /* webhook errors never affect human delivery */ })
    .finally(() => clearTimeout(tm));
}
// ── SSRF guard ───────────────────────────────────────────────────────────────
// The old check was a string regex on the URL. Three ways past it: a hostname
// that RESOLVES to a private IP (rebind), a public URL that 302-REDIRECTS to an
// internal one (link-preview followed redirects), and encodings the regex never
// matched (decimal/hex IPs, IPv6 ULA, ::ffff: mapped). We now resolve the host
// and check every returned address, and follow redirects manually re-checking
// each hop.
function ipIsPrivate(ip) {
  ip = String(ip || "");
  const m4 = ip.replace(/^::ffff:/i, "").match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (m4) {
    const [a, b] = [Number(m4[1]), Number(m4[2])];
    return a === 0 || a === 10 || a === 127 ||
           (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
           (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const l = ip.toLowerCase();
  if (l === "::1" || l === "::") return true;
  if (l.startsWith("fe80") || l.startsWith("fc") || l.startsWith("fd")) return true; // link-local + ULA
  return false;
}
async function hostResolvesPublic(hostname) {
  // A bare IP literal is checked directly; a name is resolved and every A/AAAA
  // record must be public.
  if (ipIsPrivate(hostname.replace(/^\[|\]$/g, ""))) return false;
  try {
    const addrs = await dnsLookupAll(hostname, { all: true });
    if (!addrs.length) return false;
    return addrs.every((a) => !ipIsPrivate(a.address));
  } catch { return false; }
}
async function assertPublicUrl(raw) {
  let u; try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (!(await hostResolvesPublic(u.hostname))) return null;
  return u;
}
// Fetch that re-validates the target on every redirect hop.
async function safeFetch(raw, opts = {}, maxHops = 4) {
  let url = raw;
  for (let i = 0; i < maxHops; i++) {
    if (!(await assertPublicUrl(url))) return null;
    const r = await fetch(url, { ...opts, redirect: "manual" });
    if (r.status >= 300 && r.status < 400 && r.headers.get("location")) {
      url = new URL(r.headers.get("location"), url).href;
      continue;
    }
    return r;
  }
  return null;
}
// Synchronous set-time gate for user-supplied webhook URLs (https + shape).
// The authoritative check is assertPublicUrl at fetch time, since DNS can change.
function safeHttpUrl(u) { return /^https:\/\//i.test(String(u || "")); }

const getPeers = (room) => { if (!rooms.has(room)) rooms.set(room, new Map()); return rooms.get(room); };
function addUserSocket(login, id) { if (!userSockets.has(login)) userSockets.set(login, new Set()); userSockets.get(login).add(id); }
function removeUserSocket(login, id) { const s = userSockets.get(login); if (s) { s.delete(id); if (!s.size) userSockets.delete(login); } }
function isUserInRoom(login, room) { const ids = userSockets.get(login); if (!ids) return false; for (const id of ids) if (socketRoom.get(id) === room) return true; return false; }
// Has the chat open AND in front of them. A chat left open on a PC nobody is at must not keep the
// phone quiet. Clients report it ("away"); one that never does counts as looking, as before.
function isLooking(login, room) { for (const id of userSockets.get(login) || []) if (socketRoom.get(id) === room && !(io.sockets.sockets.get(id) || {})._away) return true; return false; }
function notifyUser(login, event, data) { const ids = userSockets.get(login); if (ids) for (const id of ids) io.to(id).emit(event, data); }
function dmPartner(room, me) { if (!room.startsWith("@dm:")) return null; return room.slice(4).split("~").find((p) => p !== me) || null; }

function effectiveStatus(login) {
  if (!userSockets.has(login)) return "offline";
  const s = userStatus.get(login) || "online";
  return s === "invisible" ? "offline" : s;
}
// room -> { kind, host, hostName, state, ts }. In memory: an activity is a live session, not
// something worth surviving a restart.
const roomActivity = new Map();
const actPayload = (a) => (a ? { kind: a.kind, host: a.host, hostName: a.hostName, state: a.state } : null);
// The host leaving ends the session — everyone else is a viewer of their state.
function endActivityIfHost(room, login) {
  const cur = room && roomActivity.get(room);
  if (cur && cur.host === login) { roomActivity.delete(room); io.to(room).emit("activity", null); }
}

// login -> { sid, acts: [{ type, name, detail, since, … }] } — what someone is playing and listening
// to right now, a game first. `sid` is the connection that reports it: when that one goes, so does this.
// Deliberately in memory only: it's ephemeral by nature and worthless after a disconnect.
const richPresence = new Map();
// Who must not see it: the master switch plus the per-person list. Cached because presence is
// broadcast far more often than the settings change.
const rpPrefCache = new Map();   // login -> { on, hidden:Set, ts }
async function rpSettings(login) {
  const c = rpPrefCache.get(login);
  if (c && Date.now() - c.ts < 30000) return c;
  const [on, hidden] = await Promise.all([getRichPresencePref(login), listPresenceHidden(login)]);
  const v = { on, hidden: new Set(hidden), ts: Date.now() };
  rpPrefCache.set(login, v);
  return v;
}
function rpInvalidate(login) { rpPrefCache.delete(login); }
// login -> "mobile" | "desktop" | "web", from the UA of whatever socket connected. Used by
// the friend-list filters; harmless if we guess wrong.
const userDevice = new Map();
function deviceFromUa(ua) {
  const u = String(ua || "");
  if (/DialogApp|Android|iPhone|iPad|Mobile/i.test(u)) return "mobile";
  if (/Electron/i.test(u)) return "desktop";
  return "web";
}
// What `viewer` may see of it: nothing from someone who appears offline ("Invisible" included),
// nothing if they switched it off or left this person out. You always see your own.
async function activitiesFor(login, viewer) {
  const r = richPresence.get(login); if (!r) return [];
  if (viewer !== login && effectiveStatus(login) === "offline") return [];
  try { const p = await rpSettings(login); return p.on && !p.hidden.has(viewer) ? r.acts : []; } catch { return []; }
}
async function broadcastPresence(login) {
  const status = effectiveStatus(login), device = userDevice.get(login) || null;
  let friends = []; try { friends = await getFriendLogins(login); } catch {}
  for (const f of new Set([...friends, login])) {
    const activities = await activitiesFor(login, f);
    notifyUser(f, "presence", { login, status, activity: activities[0] || null, activities, device });
  }
}
// The client pushes what it's doing (a game, a track, watching together). Anything else is
// rejected: this is a presence line, not a free-form broadcast channel. Pictures are named by a
// Steam number or a Spotify cover id, never by an address of the sender's choice.
function normalizeActivity(a) {
  if (!a || typeof a !== "object") return null;
  const type = ["playing", "listening", "watching"].includes(a.type) ? a.type : null;
  const line = (v, n) => String(v || "").replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, "").slice(0, n).trim();
  const name = line(a.name, 64) || (type === "listening" ? "Music" : "");
  if (!type || !name) return null;
  const now = Date.now(), n = (v, max) => { v = Number(v); return Number.isFinite(v) && v > 0 && v <= max ? Math.round(v) : 0; };
  // `ago` counts from the sender's own clock, so a wrong clock there doesn't matter.
  const since = a.ago !== undefined ? now - n(a.ago, 7 * 864e5) : Math.min(now, n(a.since, now) || now);
  const o = { type, name, detail: line(a.detail, 96), since };
  if (n(a.len, 864e5)) o.len = n(a.len, 864e5);
  if (a.by) o.by = line(a.by, 96);
  if (n(a.steam, 4294967295)) o.steam = n(a.steam, 4294967295);
  if (/^[0-9a-f]{32,64}$/.test(a.cover || "")) o.cover = a.cover;
  if (type === "listening" && /^(?:s:[A-Za-z0-9]{22}|y:[\w-]{11})$/.test(a.track || "")) o.track = a.track;   // Spotify or YouTube Music, by number
  return o;
}

// ---------- Курсоры доставки/просмотра ----------
// В памяти держим свежий снимок по комнате — чтобы emit'ить дельту без запроса в БД.
const watermarks = new Map(); // room -> { login: {delivered, seen} }
async function getRoomWatermarkSnapshot(room) {
  let snap = watermarks.get(room);
  if (!snap) {
    try { snap = await getRoomWatermarks(room); } catch { snap = {}; }
    watermarks.set(room, snap);
  }
  return snap;
}
// Применить bump и emit'ить только тех, у кого курсор реально сдвинулся.
// Раньше каждый дубликат (напр. двойной «seen» с тем же maxId) рассылал watermark по всей комнате,
// хотя GREATEST ничего не менял — клиенты пересчитывали статусы впустую и дёргали DOM.
// snap[l] фиксируется только ПОСЛЕ успешной записи в БД: иначе при DB-сбое snap уже считал курсор
// продвинутым, и последующие идентичные бампы молча no-op'или — рассогласование с диском.
async function applyWatermarkBump(room, logins, { delivered, seen } = {}) {
  if (!logins || !logins.length || isChannel(room)) return;   // no "who has read it" in servers: too many people, and nobody's business
  const newest = Number(((await lastMessageIds([room]))[0] || {}).id) || 0;   // "seen" can't be ahead of the last message
  if (delivered != null) delivered = Math.min(Number(delivered), newest);
  if (seen != null) seen = Math.min(Number(seen), newest);
  const snap = await getRoomWatermarkSnapshot(room);
  const advanced = [];
  const planned = {};
  for (const l of logins) {
    const w = snap[l] || { delivered: 0, seen: 0 };
    const curD = Number(w.delivered) || 0, curS = Number(w.seen) || 0;
    const wantD = delivered != null ? Number(delivered) : curD;
    const wantS = seen != null ? Number(seen) : curS;
    const willD = Math.max(curD, wantD), willS = Math.max(curS, wantS);
    if (willD <= curD && willS <= curS) continue; // GREATEST ничего реально не улучшит — пропускаем
    advanced.push(l);
    planned[l] = { delivered: willD, seen: willS };
  }
  if (!advanced.length) return;
  try {
    await bumpWatermarks(room, advanced, { delivered, seen });
  } catch (e) {
    console.error("watermark bump", e.message);
    return; // без коммита в snap и без broadcast — следующий bump с тем же id сможет попробовать снова
  }
  for (const l of advanced) snap[l] = planned[l];
  io.to(room).emit("watermark", { room, updates: advanced.map((l) => {
    const w = snap[l]; return { login: l, delivered: Number(w.delivered) || 0, seen: Number(w.seen) || 0 };
  }) });
}

// "Delivered" is the server's call, not the recipient's open chat: the moment a message is
// stored, everyone in the room who is online on ANY device has it (their client gets the ping
// and the chat list update). Recipients that were offline catch up when they reconnect.
async function deliverToOnline(room, from, id) {
  try {
    const dm = dmPartner(room, from);
    const logins = dm ? [dm] : room.startsWith("@grp:") ? (await groupPeople(room.slice(5))).filter((l) => l !== from) : [];
    const online = logins.filter((l) => userSockets.has(l));
    if (online.length) await applyWatermarkBump(room, online, { delivered: id });
  } catch (e) { console.error("deliverToOnline", e.message); }
}
async function catchUpDelivered(login) {
  try {
    const [dms, groups] = await Promise.all([getUserDMs(login), getUserGroups(login)]);
    const rooms = [...dms.slice(0, 40).map((d) => d.key), ...groups.slice(0, 40).map((g) => "@grp:" + g.id)];
    for (const r of await lastMessageIds(rooms)) await applyWatermarkBump(r.room, [login], { delivered: Number(r.id) });
  } catch (e) { console.error("catchUpDelivered", e.message); }
}

const SERVER_REGION = process.env.SERVER_REGION || "local";

// Анти-спам (авторитетно на сервере; клиент дублирует для мгновенного UX).
// Флуд: не более SPAM_MAX сообщений за SPAM_WINDOW_MS. Дубли: одинаковый текст
// подряд более SPAM_DUP_MAX раз за SPAM_DUP_WINDOW_MS — блокируем. Состояние держим
// на самом сокете (чистится при дисконнекте автоматически).
const SPAM_WINDOW_MS = 5000, SPAM_MAX = 8;
const SPAM_DUP_WINDOW_MS = 12000, SPAM_DUP_MAX = 4;
// true → сообщение пропустить молча; иначе вернёт причину ("flood" | "duplicate").
function spamReason(socket, text, isMedia) {
  const now = Date.now();
  socket._spamTimes = (socket._spamTimes || []).filter((ts) => now - ts < SPAM_WINDOW_MS);
  if (socket._spamTimes.length >= SPAM_MAX) return "flood";
  const t = isMedia ? "" : (text || "").trim();
  if (t && t === socket._spamLast && now - (socket._spamLastTs || 0) < SPAM_DUP_WINDOW_MS && (socket._spamDup || 1) + 1 >= SPAM_DUP_MAX) return "duplicate";
  // пропускаем → фиксируем состояние
  socket._spamTimes.push(now);
  if (t) {
    socket._spamDup = (t === socket._spamLast && now - (socket._spamLastTs || 0) < SPAM_DUP_WINDOW_MS) ? (socket._spamDup || 1) + 1 : 1;
    socket._spamLast = t; socket._spamLastTs = now;
  }
  return null;
}

io.on("connection", (socket) => {
  let currentRoom = null, userLogin = null, userName = null;
  const sockIp = normIp((socket.handshake.headers["x-forwarded-for"] || "").split(",")[0] || socket.handshake.address);
  socket._ip = sockIp;
  if (ipIsBanned(sockIp)) { socket.emit("banned", { ip: true }); socket.disconnect(true); return; }
  socket.emit("server-info", { region: SERVER_REGION });
  watchSocket(socket);

  socket.on("away", (v) => { socket._away = v === true; });
  socket.on("latency", (cb) => { if (typeof cb === "function") cb(Date.now()); });

  socket.on("identify", async ({ token, login } = {}, ack) => {
    const who = await socketUser(socket, token, login), p = who?.p; if (!p) return;
    userLogin = p.login; userName = p.name;
    if (typeof ack === "function") ack(true, { login: p.login, token: !!token && (who.tok === token || (await auth.userByToken(token))?.login === p.login) });   // client waits for this before rejoining a call; `token`: the one it holds is this account's
    socket._token = who.tok === token ? token : undefined; socket._authLogin = userLogin; socket._sess = who.tok;
    setUserLastIp(userLogin, sockIp).catch(() => {});
    const cameOnline = !userSockets.has(userLogin);
    addUserSocket(userLogin, socket.id);
    if (cameOnline) catchUpDelivered(userLogin);
    userDevice.set(userLogin, deviceFromUa(socket.handshake.headers["user-agent"]));
    if (!userStatus.has(userLogin)) { try { userStatus.set(userLogin, await getStatus(userLogin)); } catch {} }
    broadcastPresence(userLogin);
  });

  function doLeave() {
    if (!currentRoom) return;
    endActivityIfHost(currentRoom, userLogin);   // host walked out → the session goes with them
    // NOT callLeave(): doLeave also runs when you simply open another chat, and a call must
    // outlive that — the client already supports a call running in a room you're not viewing.
    // Actually leaving a call is the explicit "call-leave" event, or a disconnect.
    const peers = rooms.get(currentRoom);
    if (peers) { peers.delete(socket.id); if (!peers.size) rooms.delete(currentRoom); }
    socket.leave(currentRoom);
    socket.to(currentRoom).emit("peer-left", { id: socket.id, name: userName });
    socketRoom.delete(socket.id);
    currentRoom = null;
  }

  socket._leaveRoom = doLeave;
  // The beta and v2.js share this connection: who it is and which chat it's looking at.
  socket._me = () => (userLogin ? { login: userLogin, name: userName, room: currentRoom } : null);

  // `light` = the beta: it loads history over REST and only wants the live events (+ an answer).
  socket.on("join", async ({ room, token, login, light } = {}, ack) => {
    const who = await socketUser(socket, token, login), p = who?.p;
    if (!p) { socket.emit("auth-error", "Session expired"); return; }
    // Only real rooms you belong to. Anything else used to be accepted as an open, unlisted room.
    const newRoom = typeof room === "string" ? room.trim() : "";
    if (!parseRoom(newRoom) || !(await canAccessRoom(p.login, newRoom))) {
      const age = await tooYoung(p.login, newRoom);
      if (typeof ack === "function") ack({ error: age ? "age" : "no_access" }); else if (age) socket.emit("age-needed", { room: newRoom, young: (await isAdult(p.login)) === false }); else socket.emit("auth-error", "No access");
      return;
    }
    if (currentRoom && currentRoom !== newRoom) doLeave();
    currentRoom = newRoom; socketRoom.set(socket.id, newRoom);
    userName = p.name; userLogin = p.login; socket._sess = who.tok;
    addUserSocket(userLogin, socket.id);
    if (!userStatus.has(userLogin)) { try { userStatus.set(userLogin, await getStatus(userLogin)); } catch {} }

    const peers = getPeers(currentRoom);
    socket.join(currentRoom);
    peers.set(socket.id, { name: userName, login: userLogin });
    // The page loaded the messages before it got here: it is told of one that came in between.
    if (light) { if (typeof ack === "function") { const m = (await recentMessages(newRoom, HISTORY_LIMIT).catch(() => [])).at(-1); ack({ ok: true, fresh: m && Date.now() - m.ts < 30e3 ? m.id : 0 }); } }
    else try {
      let hist = await recentMessages(currentRoom, HISTORY_LIMIT);
      if ((await hiddenIn(userLogin, hist.map((m) => m.id))).size) hist = await messagesBefore(currentRoom, Number.MAX_SAFE_INTEGER, HISTORY_LIMIT, userLogin);   // some are deleted for this person
      const ac = (await getDmSettings(userLogin, currentRoom)).autoClearMs;
      if (ac) hist = hist.filter((m) => m.ts >= Date.now() - ac);   // your window, your view
      socket.emit("history", hist);
    } catch (e) { console.error("history", e.message); socket.emit("history", []); }
    socket.emit("peers", [...peers.entries()].filter(([id]) => id !== socket.id).map(([id, v]) => ({ id, ...v })));
    socket.emit("call-state", callStatePayload(currentRoom)); // идёт ли тут звонок прямо сейчас
    try { socket.emit("pinned", { room: currentRoom, pinned: await getPinned(currentRoom, userLogin) }); } catch {}
    { const a = roomActivity.get(currentRoom); if (a) socket.emit("activity", actPayload(a)); }
    // Снимок курсоров доставки/просмотра комнаты — чтобы клиент сразу показал,
    // какие из его сообщений уже доставлены / прочитаны собеседниками.
    try {
      const snap = await getRoomWatermarkSnapshot(currentRoom);
      socket.emit("watermark", { room: currentRoom, updates: Object.entries(snap).map(([login, w]) => ({ login, delivered: Number(w.delivered) || 0, seen: Number(w.seen) || 0 })) });
    } catch {}
    socket.to(currentRoom).emit("peer-joined", { id: socket.id, name: userName, login: userLogin });
    broadcastPresence(userLogin);
  });

  socket.on("leave", () => doLeave());

  socket.on("load-more", async ({ before }) => {
    if (!currentRoom || !userLogin) return;
    try {
      let msgs = await messagesBefore(currentRoom, before, HISTORY_LIMIT, userLogin);
      const ac = (await getDmSettings(userLogin, currentRoom)).autoClearMs;
      if (ac) msgs = msgs.filter((m) => m.ts >= Date.now() - ac);
      socket.emit("more-messages", { msgs, before });
    } catch (e) { console.error("load-more", e.message); }
  });

  // Load a window of history starting at `id` (jump to date, or jumping to a quoted message
  // that scrolled out of the loaded window). The client replaces its list with this window.
  socket.on("jump-to", async ({ id } = {}) => {
    if (!currentRoom || !userLogin) return;
    const from = Number(id) || 0;
    if (from <= 0) return;
    try {
      // A little context above the anchor so it doesn't land glued to the top edge.
      const before = await messagesBefore(currentRoom, from, 8, userLogin);
      const after = await messagesFrom(currentRoom, from, HISTORY_LIMIT, userLogin);
      socket.emit("jump-result", { msgs: [...before, ...after], anchorId: from });
    } catch (e) { console.error("jump-to", e.message); }
  });

  socket.on("message", async (msg) => {
    if (!currentRoom || !userLogin) return;
    // Анти-спам: дёшево отсекаем флуд/дубли до любой работы с БД и рассылки.
    const spam = spamReason(socket, msg.text, !!msg.media);
    if (spam) { socket.emit("rate-limited", { reason: spam, localId: msg.localId || null }); return; }
    const room = currentRoom;   // awaits below: the person may open another chat meanwhile
    const gate = await postGate(userLogin, room);
    if (!gate.ok) { socket.emit(...gate.emit); return; }
    // Defense-in-depth: если клиент всё-таки послал media > 75 MB (по base64-строке; raw bytes ≈
    // ¾ от длины), аккуратно отказываем: текст сохраняем, файл просто не сохраняем, и кинем
    // отправителю локализованный toast через emit. Остальные участники ничего не увидят — без
    // шума в ленте "что это было". Заодно это страхует от случайного бампa `maxHttpBufferSize`
    // в одной из сред.
    let media = safeMedia(msg.media);
    let mediaName = String(msg.mediaName || "").slice(0, 255);
    if (msg.media && !media) { socket.emit("file-rejected", { reason: "save_failed" }); return; }
    if (media) {
      // base64 упаковывает 3 байта → 4 символа. Точный raw ≈ length * 3 / 4. Используем тот же
      // лимит что и у клиента (75 MB), чтобы отправитель не получил false negative из-за недос-
      // татка в формуле.
      // Важно: data:…;base64, префикс не считается — его длина вычитается из media.length.
      const comma = media.indexOf(",");
      const b64len = comma >= 0 ? media.length - comma - 1 : media.length;
      const approxRawBytes = Math.floor(b64len * 3 / 4);
      if (approxRawBytes > MAX_FILE_BYTES) {
        socket.emit("file-rejected", { reason: "file_too_big", maxMb: MAX_FILE_SIZE_MB });
        media = null; mediaName = "";
      }
    }
    // A forward names the original by id; who wrote it and what it said come from the database.
    const fwd = msg.fwdId ? await forwardOf(userLogin, msg.fwdId) : null;
    const payload = await deliverMessage({
      room, fromLogin: userLogin, name: userName, from: socket.id,
      type: MEDIA_TYPES.has(msg.type) || msg.type === "e2e" ? msg.type : null, text: msg.text, media, mediaName, localId: msg.localId,
      replyTo: msg.replyTo, ...(fwd || {}),
    });
    // Сообщаем только после успешного сохранения: если БД не приняла медиа (max_allowed_packet),
    // не шлём ни broadcast, ни ACK, и отправляем отправителю ошибку.
    if (!payload) { socket.emit("file-rejected", { reason: "save_failed" }); return; }
    // Возвращаем автору ACK с id, чтобы клиент снял статус «отправляется».
    socket.emit("msg-ack", { localId: payload.localId, id: payload.id, room, ts: payload.ts });
    deliverToOnline(room, userLogin, payload.id);
  });

  // ---------- Activities (watch together / games) ----------
  // The server is a dumb, authenticated relay: it remembers WHICH activity a room is running
  // and who hosts it, and stamps every message with the sender's real login + display name so
  // a client can't put words in someone else's mouth. All game rules live in the host's client.
  socket.on("activity-start", ({ kind } = {}) => {
    if (!currentRoom || !userLogin) return;
    if (!["watch", "gartic", "golf", "uno", "poker", "race"].includes(kind)) return;
    const cur = roomActivity.get(currentRoom);
    if (cur && cur.host !== userLogin) { socket.emit("activity-busy", { kind: cur.kind, hostName: cur.hostName }); return; }
    const act = { kind, host: userLogin, hostName: userName, state: null, ts: Date.now() };
    roomActivity.set(currentRoom, act);
    io.to(currentRoom).emit("activity", actPayload(act));
  });
  socket.on("activity-stop", () => {
    if (!currentRoom) return;
    const cur = roomActivity.get(currentRoom);
    if (!cur || cur.host !== userLogin) return;
    roomActivity.delete(currentRoom);
    io.to(currentRoom).emit("activity", null);
  });
  // Only the host publishes state — that's what makes the host authoritative for playback
  // position, round numbers and whose turn it is.
  socket.on("activity-state", (state) => {
    if (!currentRoom) return;
    const cur = roomActivity.get(currentRoom);
    if (!cur || cur.host !== userLogin) return;
    cur.state = state && typeof state === "object" ? state : null;
    cur.ts = Date.now();
    socket.to(currentRoom).emit("activity-state", cur.state);
  });
  // Everyone may send input (a guess, a drawing, a putt). Relayed to the room as-is, unless
  // `to` names one player — card games need to deal a hand that only its owner can see, and a
  // room-wide broadcast would put everyone's cards in everyone's client.
  socket.on("activity-msg", (msg) => {
    if (!currentRoom || !userLogin) return;
    const cur = roomActivity.get(currentRoom); if (!cur) return;
    if (!msg || typeof msg !== "object") return;
    const stamped = { ...msg, from: userLogin, fromName: userName };
    if (msg.to) {
      // Only the host may whisper, and only to someone actually in this room.
      if (cur.host !== userLogin) return;
      const target = String(msg.to);
      for (const sid of userSockets.get(target) || []) {
        if (socketRoom.get(sid) === currentRoom) io.to(sid).emit("activity-msg", stamped);
      }
      return;
    }
    io.to(currentRoom).emit("activity-msg", stamped);
  });

  // Rich presence in/out: one activity or a list. null or [] clears it.
  let rpFrom = 0, rpCount = 0;
  socket.on("presence-activity", async (a) => {
    if (!userLogin) return;
    const now = Date.now(); if (now - rpFrom > 60000) { rpFrom = now; rpCount = 0; } if (++rpCount > 40) return;
    const acts = (Array.isArray(a) ? a.slice(0, 3) : [a]).map(normalizeActivity).filter(Boolean);
    // An empty report only clears what this same connection reported: a second computer has nothing to say about the first.
    if (acts.length) richPresence.set(userLogin, { sid: socket.id, acts }); else if (richPresence.get(userLogin)?.sid === socket.id) richPresence.delete(userLogin); else return;
    broadcastPresence(userLogin).catch(() => {});
  });

  // Activity: false (stopped) or a kind — "text" (typing), "voice" (recording), "file" (sending a
  // file). Old clients send true, which means "text".
  socket.on("typing", (st) => {
    if (!currentRoom) return;
    const kind = st === true ? "text" : ["text", "voice", "file"].includes(st) ? st : "";
    socket.to(currentRoom).emit("typing", { id: socket.id, room: currentRoom, login: userLogin, name: userName, isTyping: !!kind, kind: kind || undefined });
  });
  // Курсоры доставки / просмотра
  // — delivery: получатель подтверждает, что сообщения долетели до его устройства.
  // — seen:     получатель подтверждает, что реально просмотрел переписку (чат открыт/сфокусирован).
  // Оба идёмпотентны (GREATEST) и обновляют «водяной знак» в БД, рассылая дельту в комнату.
  socket.on("delivery", ({ maxId } = {}) => {
    if (!currentRoom || !userLogin) return;
    const id = Number(maxId) | 0;
    if (id <= 0) return;
    applyWatermarkBump(currentRoom, [userLogin], { delivered: id }).catch((e) => console.error("delivery bump", e.message));
  });
  socket.on("seen", ({ maxId } = {}) => {
    if (!currentRoom || !userLogin) return;
    const id = Number(maxId) | 0;
    if (id <= 0) return;
    // «Просмотр» подразумевает доставку: доставка не может быть меньше просмотра.
    applyWatermarkBump(currentRoom, [userLogin], { seen: id, delivered: id }).catch((e) => console.error("seen bump", e.message));
    // Read here = read everywhere: alerts about this chat are done, other devices drop the badge.
    const room = currentRoom, me = userLogin;
    readNotifications(me, { room, upTo: id }).then((n) => { clearPushed(me, room); notifyUser(me, "read", { room, id }); if (n) notifyUser(me, "notif-read", { room }); }).catch(() => {});
  });

  // What a webhook bot said belongs to those who may write as it.
  const keepsSaid = async (me, room, id) => { const m = await messageHook(id); return !!m?.hook && m.room === room && (await keepsHook(me, room, m.hook)); };
  socket.on("msg-delete", async ({ id }) => {
    if (!currentRoom || !userLogin) return;
    const room = currentRoom, me = userLogin;
    try {
      let r = await deleteMessage(id, me);
      if (!r && isChannel(room) && ((await mayInChannel(me, room, PERM.messages)) || (await keepsSaid(me, room, id))) && (await removeMessage(Number(id) || 0, room))) r = room;
      if (r) io.to(r).emit("msg-deleted", { id, room: r });
    } catch (e) { console.error("del", e.message); }
  });
  // A user tapped an inline callback button — hand it to the bot(s) in this chat as a
  // callback_query (webhook or getUpdates). The bot answers via answerCallbackQuery, which
  // routes a toast back to this user. `cb-answer` with no bot present just stops the spinner.
  socket.on("callback-query", async ({ id, data }) => {
    if (!currentRoom || !userLogin) return;
    const mid = Number(id) || 0; if (!mid) return;
    const cbData = String(data || "").slice(0, 64);
    let meta; try { meta = await getMessageMeta(mid); } catch { return; }
    if (!meta || meta.room !== currentRoom || !Array.isArray(meta.buttons)) return;
    // Anti-spoof: the pressed data must actually be a callback button on this message.
    if (!meta.buttons.some((row) => Array.isArray(row) && row.some((b) => b && b.d === cbData))) return;
    let botLogins = [];
    const dmTo = dmPartner(currentRoom, userLogin);
    if (dmTo) { if (await isBot(dmTo)) botLogins.push(dmTo); }
    else if (currentRoom.startsWith("@grp:")) {
      try { const members = await getGroupMembers(currentRoom.slice(5)); for (const m of members) if (await isBot(m)) botLogins.push(m); } catch {}
    } else if (isChannel(currentRoom)) botLogins = await channelBots(currentRoom);
    if (meta.fromLogin && !botLogins.includes(meta.fromLogin) && await isBot(meta.fromLogin)) botLogins.push(meta.fromLogin);
    if (!botLogins.length) { socket.emit("cb-answer", { cbid: null }); return; }
    const cbid = crypto.randomBytes(9).toString("hex");
    pendingCb.set(cbid, { login: userLogin, ts: Date.now() });
    const cbq = { callback_query: { id: cbid, from: { login: userLogin, name: userName, is_bot: false },
      message: { message_id: mid, chat: { id: currentRoom, type: currentRoom.startsWith("@grp:") || isChannel(currentRoom) ? "group" : "private" } }, data: cbData } };
    for (const botLogin of botLogins) {
      const bot = await getBot(botLogin); if (!bot) continue;
      if (bot.bot_webhook) postBotWebhook(bot, JSON.stringify({ ...cbq, update_id: Date.now() }));
      else queueBotUpdate(botLogin, JSON.stringify(cbq)).catch(() => {});
    }
  });
  socket.on("msg-edit", async ({ id, text }) => {
    if (!currentRoom || !userLogin) return;
    const t = String(text || "").trim().slice(0, 4000); if (!t) return;
    const room = currentRoom, me = userLogin;
    try { let r = await editMessage(id, me, t); if (!r && isChannel(room) && (await keepsSaid(me, room, id)) && (await editHookMessage(Number(id) || 0, room, t))) r = room; if (r) io.to(r).emit("msg-edited", { id, text: t, room: r }); } catch (e) { console.error("edit", e.message); }
  });
  socket.on("msg-react", async ({ id, emoji }) => {
    if (!currentRoom || !userLogin) return;
    const e = String(emoji || "").slice(0, 32); if (!e) return;
    try { const r = await toggleReaction(id, userLogin, e, currentRoom); if (r) io.to(currentRoom).emit("msg-reaction", { id, reactions: r.reactions }); } catch (err) { console.error("react", err.message); }
  });

  // ----- Звонок: только ringing (медиа — через LiveKit SFU) -----
  // Which room this socket's call is in. Tracked separately from currentRoom now that you can
  // walk into another chat while the call keeps running.
  let callRoom = null;
  function callLeave(dropped = false) {
    const room = callRoom;
    if (!room) return;
    callRoom = null;
    removeFromCall(room, socket.id, dropped);
  }
  const mayUseRoom = (room) => canAccessRoom(userLogin, room);
  // One call per person: their other devices and rooms let go when this one joins.
  function takeOver(room) {
    for (const [other, members] of [...callRooms]) for (const [sid, info] of [...members]) {
      if (info.login !== userLogin || sid === socket.id) continue;
      io.to(sid).emit("call-replaced", { reason: "other_device" });
      if (other === room) members.delete(sid); else removeFromCall(other, sid);
    }
  }
  // A voice channel is a place you walk into: nobody is rung, nothing is written in a chat, and you may sit there alone.
  let voiceAsk = 0;
  async function joinVoice(room) {
    const ask = ++voiceAsk, seat = await voiceSeat(userLogin, room); if (ask !== voiceAsk || !socket.connected) return;   // left again meanwhile
    const inside = inVoice(room), no = !seat ? "no_access" : !seat.stage && seat.seats && !seat.mod && inside.length >= seat.seats && !inside.some((p) => p.login === userLogin) ? "full" : "";
    if (no) { socket.emit("call-refused", { room, reason: no }); return; }
    if (callRoom && callRoom !== room) callLeave();
    callRoom = room; takeOver(room); getCall(room).set(socket.id, { name: userName, login: userLogin });
    if (!callMeta.has(room)) callMeta.set(room, { startTs: Date.now(), initiatorLogin: userLogin, initiatorName: userName, answered: true, voice: true });
    if (seat.stage) { const st = (callMeta.get(room).stage ||= newStage(seat.seats)); st.max = seat.seats; if ((seat.speaks || st.granted.has(userLogin)) && hasRoom(st, seat)) { st.speakers.add(userLogin); st.hands.delete(userLogin); } else st.speakers.delete(userLogin); }
    broadcastCallState(room);
  }
  const hasRoom = (st, seat) => !st.max || seat.mod || st.speakers.has(userLogin) || st.speakers.size < st.max;
  // In an auditorium. hand: up or down (or a moderator puts somebody's down) · speak: start speaking, for those who may · audience: back to listening ·
  // invite: a moderator asks somebody up (a raised hand means yes) · decline: no thanks. Answers { ok } or { error }.
  socket.on("stage", async ({ action, target, on } = {}, ack) => {
    const say = (r) => { if (typeof ack === "function") ack(r); }, room = callRoom, seat = room && userLogin && isChannel(room) ? await voiceSeat(userLogin, room) : null, st = seat?.stage && callRoom === room ? callMeta.get(room)?.stage : null;
    if (!st) return say({ error: "no_access" }); st.max = seat.seats; const me = userLogin, to = target ? String(target) : me, other = to !== me, inside = [...(callRooms.get(room) || [])].filter(([, i]) => i.login === to).map(([sid]) => sid);
    if (!inside.length || (other && (!seat.mod || !["hand", "audience", "invite"].includes(action) || (action === "audience" && !(await outranks(me, to, room)))))) return say({ error: "no_access" });
    if (action === "hand") { if (on && !other && !st.speakers.has(me)) { if (!st.hands.has(me)) st.hands.set(me, Date.now()); } else if (!on) st.hands.delete(to); }
    else if (action === "speak") { if (!seat.speaks && !st.granted.has(me) && !st.invited.has(me)) return say({ error: "no_access" }); if (!hasRoom(st, seat)) return say({ error: "stage_full" }); if (!seat.speaks) st.granted.add(me); st.speakers.add(me); st.hands.delete(me); st.invited.delete(me); }
    else if (action === "audience") for (const k of ["speakers", "granted", "invited"]) st[k].delete(to);
    else if (action === "invite" && other) { if (st.speakers.has(to)) return say({ ok: true }); if (st.max && st.speakers.size >= st.max) return say({ error: "stage_full" }); const asked = st.hands.delete(to); st.invited.add(to); for (const sid of inside) io.to(sid).emit("stage-invite", { room, asked, name: userName }); }
    else if (action === "decline") st.invited.delete(me); else return say({ error: "bad_input" });
    broadcastCallState(room); say({ ok: true });
  });
  // `room` + `rejoin`: the client's socket reconnected mid-call (the disconnect took it out of
  // the call) and it's coming back in — possibly while viewing a different chat. A rejoin never
  // starts or rings a call: if the call ended meanwhile, the client is told so instead.
  socket.on("call-join", async ({ title, room: wanted, rejoin } = {}) => {
    if (!userLogin) return;
    const target = typeof wanted === "string" && wanted ? wanted : currentRoom;
    if (isChannel(target)) return joinVoice(target); voiceAsk++;
    if (!target || (target !== currentRoom && !(await mayUseRoom(target)))) return;
    if (rejoin && !callMeta.has(target)) { socket.emit("call-auto-end", { room: target, reason: "ended" }); return; }
    // Ringing someone needs the same permission as writing to them. Joining a call that is
    // already running in your DM is fine (they called you).
    const callee = dmPartner(target, userLogin);
    if (callee && !callMeta.has(target)) {
      const barred = (await isBlockedBy(userLogin, callee)) || (await isBlockedBy(callee, userLogin)) || (await isBot(callee)) || !(await mayReach(userLogin, callee));
      if (barred) { socket.emit("call-refused", { room: target, reason: "blocked" }); socket.emit("call-auto-end", { room: target, reason: "ended" }); return; }
    }
    if (callRoom && callRoom !== target) callLeave();   // one call per connection: no ghost left behind
    { const currentRoom = target; // the call's room from here on (shadows the viewed chat)
    callRoom = currentRoom;
    // Channels are broadcast rooms — no calls in them. The UI hides the button; this is the
    // rule a hand-rolled client can't skip.
    if (currentRoom.startsWith("@grp:")) {
      try { const g = await getGroup(currentRoom.slice(5)); if (g && g.channel) { socket.emit("call-refused", { reason: "channel" }); return; } } catch {}
    }
    const c = getCall(currentRoom);
    // Locked group call: only the owner or someone already in it may join (checked before
    // the device-swap so a legitimate reconnect from another device isn't turned away).
    if (currentRoom.startsWith("@grp:")) {
      const mLock = callMeta.get(currentRoom);
      if (mLock && mLock.locked && ![...c.values()].some((v) => v.login === userLogin) && !(await isGroupOwner(currentRoom.slice(5), userLogin))) {
        socket.emit("call-locked"); return;
      }
    }
    takeOver(currentRoom);   // the call here keeps running, the old device gets a notice
    const wasEmpty = c.size === 0;
    c.set(socket.id, { name: userName, login: userLogin });
    { const mA = callMeta.get(currentRoom); if (mA && new Set([...c.values()].map((v) => v.login)).size >= 2) { clearTimeout(mA.aloneTimer); mA.aloneTimer = null; } }
    broadcastCallState(currentRoom);
    // Answered from this device → every OTHER device of this person stops ringing (phone, other tab).
    cancelRing(userLogin, currentRoom);
    // Mute-on-entry: a non-owner joining an ongoing group call starts muted if the owner set it.
    if (!wasEmpty && currentRoom.startsWith("@grp:")) {
      const mMoe = callMeta.get(currentRoom);
      if (mMoe && mMoe.muteOnEntry && !(await isGroupOwner(currentRoom.slice(5), userLogin))) socket.emit("call-forced", { action: "mute", by: "host" });
    }
    if (!wasEmpty) {
      // Другой участник присоединился — звонок отвечен
      const meta = callMeta.get(currentRoom);
      if (meta && !meta.answered) {
        const others = new Set([...c.values()].map((v) => v.login));
        others.delete(userLogin);
        if (others.size > 0) {
          meta.answered = true;
          clearTimeout(meta.ringTimer);
          meta.ringTimer = null;
        }
      }
      return;
    }
    // Если выкинули свой же старый сокет — не пересоздаём meta (таймер звонка уже идёт)
    if (callMeta.has(currentRoom)) return;
    // Первый участник — начинаем звонок и звоним остальным
    const room = currentRoom;
    callMeta.set(room, {
      startTs: Date.now(),
      initiatorLogin: userLogin,
      initiatorName: userName,
      answered: false,
      ringTimer: setTimeout(() => {
        const c2 = callRooms.get(room);
        const meta2 = callMeta.get(room);
        if (c2 && c2.size < 2 && meta2 && !meta2.answered) {
          io.to([room, ...c2.keys()]).emit("call-auto-end", { room, reason: "no_answer" });
          for (const login of (meta2.recips || [])) cancelRing(login, room);
          missedCall(room, meta2);
          saveSystemMessage(room, meta2.initiatorLogin, meta2.initiatorName, "call_missed", fmtDuration(60000));
          c2.clear();
          callRooms.delete(room);
          callMeta.delete(room);
          broadcastCallState(room);
        }
      }, 60000)
    });
    saveSystemMessage(room, userLogin, userName, "call_started", "");
    // For a 1-to-1 call the title is the CALLER's name: the client-sent title is the caller's
    // own header — the callee's name — which then showed up (and renamed the chat) on the callee.
    const payload = { from: socket.id, name: userName, room, title: room.startsWith("@dm:") ? userName : (title || room) };
    let recips = [];
    try {
      if (room.startsWith("@grp:")) recips = await groupPeople(room.slice(5));
      else if (room.startsWith("@dm:")) recips = room.slice(4).split("~");
    } catch {}
    const ringed = recips.filter((l) => l !== userLogin);
    const meta = callMeta.get(room); if (meta) meta.recips = ringed; // to dismiss on cancel
    for (const login of ringed) {
      const link = linkTo(room, login, { call: true });
      notifyUser(login, "call-ring", { ...payload, fromLogin: userLogin, link });
      sendPush(login, { kind: "call", title: "📞 " + userName, body: payload.title, room, link, icon: `${APP_ORIGIN}/api/avatar/${userLogin}` });
    }
    }
  });
  socket.on("call-leave", () => { voiceAsk++; callLeave(); });
  // The callee pressed Decline. Their other devices stop ringing; in a 1-to-1 call the caller is
  // told (they stay in the call and can keep waiting — so the no-answer auto-end is called off).
  // In a group, one person declining is nobody else's business.
  socket.on("call-decline", async ({ room } = {}) => {
    if (!userLogin || typeof room !== "string" || !(await mayUseRoom(room))) return;
    cancelRing(userLogin, room);
    const meta = callMeta.get(room), c = callRooms.get(room);
    if (!meta || meta.answered || !c || !room.startsWith("@dm:")) return;
    clearTimeout(meta.ringTimer); meta.ringTimer = null; meta.declined = true;
    for (const [sid, info] of c) if (info.login !== userLogin) io.to(sid).emit("call-declined", { room, login: userLogin, name: userName });
  });

  // ---- Custom P2P WebRTC signalling relay (SDP offer/answer + ICE) ----
  // Relays a payload to a specific peer *login* that is in the same call room. No media ever
  // touches the server — it only forwards the tiny signalling messages between the two browsers.
  socket.on("rtc-signal", ({ to, data } = {}) => {
    if (!callRoom || !userLogin || !to || !data) return;   // the CALL's room, not the chat on screen
    const members = callRooms.get(callRoom); if (!members) return;
    // Sender must actually be in this call room (prevents relaying from outside a call).
    if (![...members.values()].some((v) => v.login === userLogin)) return;
    const st = callMeta.get(callRoom)?.stage; if (st && !st.speakers.has(userLogin) && !st.speakers.has(to)) return;   // two listeners have nothing to send each other
    for (const [sid, info] of members) if (info.login === to && sid !== socket.id) io.to(sid).emit("rtc-signal", { from: userLogin, fromName: userName, data });
  });

  // Owner-only call moderation (group calls). Cooperative: the target's client obeys the signal.
  socket.on("call-mod", async ({ action, target } = {}) => {
    const currentRoom = callRoom;   // moderation applies to the call you're in
    if (!currentRoom || !userLogin) return;
    // Groups: only the owner. Voice channels: whoever has the right, and never against somebody as high as they are.
    if (isChannel(currentRoom)) { if (!["mute", "kick"].includes(action) || !target || !(await mayInChannel(userLogin, currentRoom, PERM.voice)) || !(await outranks(userLogin, String(target), currentRoom))) return; }
    else if (!currentRoom.startsWith("@grp:") || !(await isGroupOwner(currentRoom.slice(5), userLogin))) return;
    const members = callRooms.get(currentRoom); if (!members) return;
    const emitTo = (login, ev, data) => { for (const [sid, info] of members) if (info.login === login) io.to(sid).emit(ev, data); };
    if (action === "mute" && target) emitTo(target, "call-forced", { action: "mute", by: userName });
    else if (action === "mute-all") { for (const info of members.values()) if (info.login !== userLogin) emitTo(info.login, "call-forced", { action: "mute", by: userName }); }
    else if (action === "kick" && target) { callMeta.get(currentRoom)?.stage?.granted.delete(target); emitTo(target, "call-kicked", { by: userName }); for (const [sid, info] of [...members]) if (info.login === target) removeFromCall(currentRoom, sid); broadcastCallState(currentRoom); }
    else if (action === "lock" || action === "unlock") { const m = callMeta.get(currentRoom); if (m) { m.locked = action === "lock"; broadcastCallState(currentRoom); } }
    else if (action === "moe-on" || action === "moe-off") { const m = callMeta.get(currentRoom); if (m) { m.muteOnEntry = action === "moe-on"; broadcastCallState(currentRoom); } }
  });

  socket.on("set-status", async (status) => {
    if (!userLogin || !["online", "dnd", "invisible"].includes(status)) return;
    userStatus.set(userLogin, status);
    try { await updateProfile(userLogin, { status }); } catch {}
    broadcastPresence(userLogin);
  });

  socket.on("disconnect", () => {
    voiceAsk++; callLeave(true); // the socket is gone — a call exit, but maybe just a network blip (grace)
    doLeave();
    if (userLogin) {
      removeUserSocket(userLogin, socket.id);
      const mine = richPresence.get(userLogin)?.sid === socket.id; if (mine) richPresence.delete(userLogin);
      if (mine || !userSockets.has(userLogin)) broadcastPresence(userLogin);
    }
  });
});

// ============================ Awards ============================
// Automatic awards are rules, evaluated cheaply and only when someone's profile is looked at
// (or on sign-in) — not on every request. Manual ones are handed out by an admin.
const AUTO_AWARDS = [
  { code: "founder",    name: "Founder",      icon: "🌱", color: "#00ff5a", description: "Here in the first month",       tier: 4, test: (st) => st.createdAt < FOUNDER_CUTOFF },
  { code: "verified",   name: "Verified",     icon: "✅", color: "#4ade80", description: "Email verified",                tier: 1, test: (st) => st.emailVerified },
  { code: "chatty",     name: "Chatty",       icon: "💬", color: "#38bdf8", description: "1000 messages sent",            tier: 2, goal: ["messages", 1000], test: (st) => st.messages >= 1000 },
  { code: "sociable",   name: "Sociable",     icon: "🤝", color: "#f59e0b", description: "10 friends",                    tier: 2, goal: ["friends", 10], test: (st) => st.friends >= 10 },
  { code: "organiser",  name: "Organiser",    icon: "🗂", color: "#a78bfa", description: "In 5 groups",                   tier: 2, goal: ["groups", 5], test: (st) => st.groups >= 5 },
  { code: "artist",     name: "Theme artist", icon: "🎨", color: "#ec4899", description: "Published a theme",             tier: 3, goal: ["themesPublished", 1], test: (st) => st.themesPublished >= 1 },
  { code: "botwright",  name: "Botwright",    icon: "🤖", color: "#22d3ee", description: "Built a bot",                   tier: 3, goal: ["bots", 1], test: (st) => st.bots >= 1 },
];
// Anyone who signed up in Dialog's first month.
const FOUNDER_CUTOFF = Date.parse("2026-09-01T00:00:00Z");
let autoAwardsReady = null;
async function ensureAutoAwards() {
  if (autoAwardsReady) return autoAwardsReady;
  autoAwardsReady = (async () => {
    const map = new Map();
    for (const a of AUTO_AWARDS) {
      let row = await getAwardByCode(a.code);
      if (!row) { await createAward({ ...a, auto: 1 }); row = await getAwardByCode(a.code); }
      if (row && !row.tier) await updateAward(row.id, { ...row, tier: a.tier });
      if (row) map.set(a.code, row.id);
    }
    return map;
  })();
  return autoAwardsReady;
}
// Grant whatever this account has newly earned. Safe to call often; it only writes on a change.
async function evaluateAwards(login) {
  try {
    const ids = await ensureAutoAwards();
    const st = await awardStats(login);
    const granted = [];
    for (const a of AUTO_AWARDS) {
      const id = ids.get(a.code); if (!id) continue;
      if (!a.test(st)) continue;
      if (await hasAward(login, id)) continue;
      await grantAward(login, id, null);
      granted.push(a);
    }
    // Tell them, once, when something new lands.
    for (const a of granted) notifyUser(login, "award", { code: a.code, auto: 1, icon: a.icon, name: a.name, description: a.description });
    return granted.length;
  } catch (e) { console.error("awards", e.message); return 0; }
}
// What's still ahead for someone: { code, have, need } for every medal that can still be earned.
async function awardProgress(login) {
  const st = await awardStats(login);
  return AUTO_AWARDS.filter((a) => a.code !== "founder" && !a.test(st)).map((a) => ({ code: a.code, have: a.goal ? st[a.goal[0]] : 0, need: a.goal ? a.goal[1] : 1 }));
}
app.get("/api/awards", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    await ensureAutoAwards();
    res.json({ awards: await listAwards() });
  } catch (e) { console.error("awards list", e.message); res.status(500).json({ error: "server error" }); }
});
app.get("/api/awards/:login", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const login = String(req.params.login || "").toLowerCase();
    if (login === me.login) await evaluateAwards(login);   // refresh your own on the way past
    res.json({ awards: await userAwards(login) });
  } catch (e) { console.error("user awards", e.message); res.status(500).json({ error: "server error" }); }
});
// Admin: mint an award, or hand one to a person / a whole batch of people at once.
app.post("/api/admin/awards", async (req, res) => {
  const me = await requireAdmin(req, res); if (!me) return;
  try {
    const code = String(req.body.code || "").toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 32);
    if (!code || !String(req.body.name || "").trim()) return res.status(400).json({ error: "bad_input" });
    if (await getAwardByCode(code)) return res.status(400).json({ error: "code_taken" });
    const id = await createAward({ code, name: req.body.name, icon: req.body.icon, color: req.body.color, description: req.body.description, auto: 0 });
    res.json({ ok: true, id });
  } catch (e) { console.error("award create", e.message); res.status(500).json({ error: "server error" }); }
});
app.delete("/api/admin/awards/:id", async (req, res) => {
  const me = await requireAdmin(req, res); if (!me) return;
  try { await deleteAward(Number(req.params.id) || 0); res.json({ ok: true }); }
  catch (e) { console.error("award delete", e.message); res.status(500).json({ error: "server error" }); }
});
app.post("/api/admin/awards/:id/grant", async (req, res) => {
  const me = await requireAdmin(req, res); if (!me) return;
  try {
    const id = Number(req.params.id) || 0;
    // A comma/space separated list — handing one badge to a whole group is the common case.
    const logins = String(req.body.logins || "").toLowerCase().split(/[\s,]+/).filter(Boolean).slice(0, 200);
    const revoke = !!req.body.revoke;
    let n = 0;
    for (const l of logins) {
      if (!(await getUser(l))) continue;
      if (revoke) await revokeAward(l, id); else { await grantAward(l, id, me.login); notifyUser(l, "award-granted", {}); }
      n++;
    }
    res.json({ ok: true, n });
  } catch (e) { console.error("award grant", e.message); res.status(500).json({ error: "server error" }); }
});

// ============================ DM settings ============================
// Auto-clear HIDES messages older than the window for the person who set it. It is
// deliberately per-user: one side of a conversation must not be able to wipe the other's copy.
app.get("/api/dm-settings", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    if (req.query.room) return res.json(await getDmSettings(me.login, String(req.query.room)));
    res.json({ autoClear: await allDmAutoClear(me.login) });
  } catch (e) { console.error("dm settings", e.message); res.status(500).json({ error: "server error" }); }
});
app.post("/api/dm-settings", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const room = String(req.body.room || "");
    if (!(await canAccessRoom(me.login, room))) return res.status(403).json({ error: "forbidden" });
    await setDmAutoClear(me.login, room, req.body.autoClearMs);
    res.json({ ok: true });
  } catch (e) { console.error("dm settings set", e.message); res.status(500).json({ error: "server error" }); }
});

// ---------- REST: favourite (starred) messages ----------
// Private to the caller — starring someone's message never notifies them.
app.post("/api/fav-message", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const id = Number(req.body.id) || 0;
    const room = String(req.body.room || "");
    if (!id || !room) return res.status(400).json({ error: "bad_args" });
    if (!(await canAccessRoom(me.login, room))) return res.status(403).json({ error: "forbidden" });
    if (req.body.on === false) await unfavMessage(me.login, id);
    else {
      // The message must really be in that chat: the favourites list shows its text, so taking the
      // client's word for the room let anyone read any message by id.
      const m = await getMessageMeta(id);
      if (!m || m.room !== room) return res.status(404).json({ error: "not_found" });
      await favMessage(me.login, id, room);
    }
    res.json({ ok: true });
  } catch (e) { console.error("fav msg", e.message); res.status(500).json({ error: "server error" }); }
});
// room= scopes to one chat (the panel behind the chat menu); omit it for everything.
app.get("/api/fav-messages", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const room = String(req.query.room || "");
    if (room && !(await canAccessRoom(me.login, room))) return res.status(403).json({ error: "forbidden" });
    res.json(await listFavMessages(me.login, room || null));
  } catch (e) { console.error("fav list", e.message); res.status(500).json({ error: "server error" }); }
});
// Just the ids for the open room, so the context menu knows which verb to show.
app.get("/api/fav-message-ids", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const room = String(req.query.room || "");
    if (!room || !(await canAccessRoom(me.login, room))) return res.status(403).json({ error: "forbidden" });
    res.json(await favMessageIds(me.login, room));
  } catch (e) { console.error("fav ids", e.message); res.status(500).json({ error: "server error" }); }
});

// ---------- REST: E2E device key directory (Secret DMs) ----------
// Publish THIS device's public key, and look up a peer's device keys. Public
// keys only — the server is a directory, not a key escrow. Restricted to human,
// non-bot accounts (Secret DMs are 1-to-1 between people).
app.post("/api/e2e/keys", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const deviceId = String(req.body.deviceId || "");
    const pubkey = String(req.body.pubkey || "");
    if (!/^[A-Za-z0-9]{8,40}$/.test(deviceId)) return res.status(400).json({ error: "bad_device" });
    if (!/^[A-Za-z0-9+/=]{80,400}$/.test(pubkey)) return res.status(400).json({ error: "bad_key" });
    await registerE2eDevice(me.login, deviceId, pubkey);
    res.json({ ok: true });
  } catch (e) { console.error("e2e reg", e.message); res.status(500).json({ error: "server error" }); }
});
app.get("/api/e2e/keys/:login", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const login = String(req.params.login || "").toLowerCase();
    if (!/^[a-z0-9_]{3,24}$/.test(login)) return res.status(400).json({ error: "bad_login" });
    if (await isBot(login)) return res.json({ devices: [] });  // bots have no E2E identity
    res.json({ devices: await e2eDevices(login) });
  } catch (e) { console.error("e2e keys", e.message); res.status(500).json({ error: "server error" }); }
});

// ---------- REST: admin warnings (user side) ----------
// Polled on load so a warning issued while the user was offline still lands.
app.get("/api/warnings", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    res.json(await pendingWarnings(me.login));
  } catch (e) { console.error("warnings get", e.message); res.status(500).json({ error: "server error" }); }
});
app.post("/api/warnings/:id/ack", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    res.json({ ok: await ackWarning(me.login, req.params.id) });
  } catch (e) { console.error("warnings ack", e.message); res.status(500).json({ error: "server error" }); }
});
// A user's warning history, for the admin reviewing whether this is a repeat.
app.get("/api/admin/warnings/:login", async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  res.json(await warningsFor(String(req.params.login || "").toLowerCase()));
});

// ---------- REST: stickers ----------
// Creating a sticker is an upload: the client sends a data: URL, offloadMedia writes it
// to disk under its content hash, and the row keeps the /uploads/ URL. Sending one is a
// normal message (type "sticker") — these routes only feed the picker.
const STICKER_MIME = /^data:image\/(png|webp|gif|jpeg);base64,/i;

app.get("/api/stickers", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const [mine, favs] = await Promise.all([listStickers(me.login), listFavStickers(me.login)]);
    res.json({ mine, favs });
  } catch (e) { console.error("stickers list", e.message); res.status(500).json({ error: "server error" }); }
});

app.post("/api/stickers", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const raw = String(req.body.media || "");
    if (!STICKER_MIME.test(raw)) return res.status(400).json({ error: "bad_image" });
    // A sticker is a small square; anything past 2 MB is a photo the client failed to resize.
    if (Math.floor((raw.length - raw.indexOf(",") - 1) * 3 / 4) > 2 * 1024 * 1024)
      return res.status(413).json({ error: "too_big" });

    const off = offloadResult(raw, 0);   // 0 → always write the file, however small
    if (!off.media || off.media.startsWith("data:"))
      return res.status(500).json({ error: "store_failed" });

    const out = await createSticker(me.login, req.body.name, off.media, req.body.pack);
    if (out.error) return res.status(409).json(out);
    res.json({ ok: true, sticker: out });
  } catch (e) { console.error("sticker create", e.message); res.status(500).json({ error: "server error" }); }
});

// Another name, or another set ("" = none).
app.post("/api/stickers/edit", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const { id, name, pack } = req.body || {};
    res.json({ ok: await editSticker(me.login, id, { name, pack }) });
  } catch (e) { console.error("sticker edit", e.message); res.status(500).json({ error: "server error" }); }
});
// The whole set behind a sticker in a chat I can read. The way in is the message, so nobody can go through other people's sets.
async function setOf(req, me) {
  const m = await getMessage(req.params.msg);
  return m && m.type === "sticker" && m.fromLogin && (await canAccessRoom(me.login, m.room)) ? stickerSet(m.fromLogin, m.media) : null;
}
app.get("/api/stickers/set/:msg", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    res.json({ set: await setOf(req, me) });
  } catch (e) { console.error("sticker set", e.message); res.status(500).json({ error: "server error" }); }
});
app.post("/api/stickers/set/:msg", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const set = await setOf(req, me); if (!set) return res.status(404).json({ error: "not_found" });
    const r = await addStickerSet(me.login, set); res.status(r.error ? 409 : 200).json(r);
  } catch (e) { console.error("sticker set add", e.message); res.status(500).json({ error: "server error" }); }
});

app.delete("/api/stickers/:id", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    // The file itself stays: it is content-addressed and other messages may reference it.
    res.json({ ok: await deleteSticker(me.login, req.params.id) });
  } catch (e) { console.error("sticker delete", e.message); res.status(500).json({ error: "server error" }); }
});

// Favourites are keyed by media URL so you can star a sticker someone else sent you.
app.post("/api/stickers/fav", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const media = String(req.body.media || "");
    if (!/^\/uploads\/[A-Za-z0-9._-]+$/.test(media)) return res.status(400).json({ error: "bad_media" });
    if (req.body.on === false) await unfavSticker(me.login, media);
    else await favSticker(me.login, media, req.body.name);
    res.json({ ok: true });
  } catch (e) { console.error("sticker fav", e.message); res.status(500).json({ error: "server error" }); }
});

// ---------- REST: rich presence privacy ----------
app.get("/api/presence-privacy", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const [on, hidden] = await Promise.all([getRichPresencePref(me.login), listPresenceHidden(me.login)]);
    res.json({ on, hidden });
  } catch (e) { console.error("rp get", e.message); res.status(500).json({ error: "server error" }); }
});
app.post("/api/presence-privacy", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    if (req.body.on !== undefined) await setRichPresencePref(me.login, !!req.body.on);
    if (req.body.target) await setPresenceHidden(me.login, String(req.body.target).toLowerCase(), !!req.body.hidden);
    rpInvalidate(me.login);
    broadcastPresence(me.login).catch(() => {});   // apply immediately, don't wait for the cache
    res.json({ ok: true });
  } catch (e) { console.error("rp set", e.message); res.status(500).json({ error: "server error" }); }
});

// ---------- REST: group add requests (invitations) ----------
app.get("/api/group-invites", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    res.json({ invites: await listGroupAddRequests(me.login) });
  } catch (e) { console.error("group invites", e.message); res.status(500).json({ error: "server error" }); }
});
app.post("/api/group-invites/:id/:action", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const r = await getGroupAddRequest(Number(req.params.id) || 0, me.login);
    if (!r) return res.status(404).json({ error: "not_found" });
    const action = req.params.action;
    // Answered → its alert is done, on every device.
    if (["accept", "decline"].includes(action)) readNotifications(me.login, { kind: "invite", room: "@grp:" + r.groupId }).then(() => notifyUser(me.login, "notif-read", { room: "@grp:" + r.groupId })).catch(() => {});
    if (action === "accept") {
      await addGroupMembers(r.groupId, [me.login]);
      await deleteGroupAddRequest(r.id);
      const room = "@grp:" + r.groupId;
      saveSystemMessage(room, me.login, me.name, "join", "");
      notifyUser(me.login, "groups-changed", {});
      notifyUser(r.fromLogin, "group-updated", { id: r.groupId });
      io.to(room).emit("group-updated", { id: r.groupId });
      return res.json({ ok: true, groupId: r.groupId });
    }
    if (action === "decline") { await deleteGroupAddRequest(r.id); return res.json({ ok: true }); }
    res.status(400).json({ error: "bad_action" });
  } catch (e) { console.error("group invite action", e.message); res.status(500).json({ error: "server error" }); }
});

// ---------- Room access (shared by search / jump / pin / schedule) ----------
// An 18+ group, and this person is younger or never said how old they are.
const tooYoung = async (login, room) => room.startsWith("@grp:") && !!(await getGroup(room.slice(5)))?.nsfw && (await isAdult(login)) !== true;
// A DM room encodes both participants; a group room has to be checked against membership.
async function canAccessRoom(login, room) {
  if (!login || !parseRoom(room)) return false;
  if (room.startsWith("@dm:")) return room.slice(4).split("~").includes(login);
  if (room.startsWith("@grp:")) { try { return (await isGroupMember(room.slice(5), login)) && !(await tooYoung(login, room)); } catch { return false; } }
  if (isChannel(room)) { try { return await seesChannel(login, room); } catch { return false; } }
  return false;
}

// ---------- REST: in-chat search + jump to date ----------
app.get("/api/search", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const room = String(req.query.room || ""), q = String(req.query.q || "").trim();
    if (!q || q.length < 2) return res.json({ results: [] });
    if (!(await canAccessRoom(me.login, room))) return res.status(403).json({ error: "forbidden" });
    res.json({ results: await searchMessages(room, q, 40, me.login) });
  } catch (e) { console.error("search", e.message); res.status(500).json({ error: "server error" }); }
});
// Resolve a picked day (local midnight, sent as epoch ms) to the first message id on/after it.
app.get("/api/jump", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const room = String(req.query.room || ""), ts = Number(req.query.ts) || 0;
    if (!(await canAccessRoom(me.login, room))) return res.status(403).json({ error: "forbidden" });
    res.json({ id: await firstMessageIdAtOrAfter(room, ts) });
  } catch (e) { console.error("jump", e.message); res.status(500).json({ error: "server error" }); }
});

// ---------- REST: pinned message ----------
// Groups/channels: owner only. DMs: either participant. Passing id=null unpins.
app.post("/api/pin", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const room = String(req.body.room || ""); const id = req.body.id ? Number(req.body.id) : null;
    if (!(await canAccessRoom(me.login, room))) return res.status(403).json({ error: "forbidden" });
    if (room.startsWith("@grp:") && !(await isGroupOwner(room.slice(5), me.login))) return res.status(403).json({ error: "owner_only" });
    if (isChannel(room) && !(await mayInChannel(me.login, room, PERM.messages))) return res.status(403).json({ error: "forbidden" });
    await pinMessage(room, id);
    const pinned = await getPinned(room);
    io.to(room).emit("pinned", { room, pinned });
    res.json({ ok: true, pinned });
  } catch (e) { console.error("pin", e.message); res.status(500).json({ error: "server error" }); }
});

// ---------- REST: signed-in devices ----------
app.get("/api/sessions", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const cur = sessionToken(req);
    const rows = await listSessions(me.login);
    res.json({ sessions: rows.map((s) => ({
      id: s.token.slice(0, 12),          // never hand the full token back to the page
      current: s.token === cur,
      ua: s.ua || "", ip: s.ip || "", lastSeen: Number(s.lastSeen) || 0, createdAt: Number(s.createdAt) || 0,
    })) });
  } catch (e) { console.error("sessions", e.message); res.status(500).json({ error: "server error" }); }
});
app.post("/api/sessions/revoke", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const cur = sessionToken(req);
    if (req.body.others) {
      const rows = await listSessions(me.login);
      for (const s of rows) if (s.token !== cur) { await auth.logout(s.token); dropSockets(s.token); } // clears the Redis copy too
      return res.json({ ok: true, revoked: await deleteOtherSessions(me.login, cur) });
    }
    const id = String(req.body.id || "");
    const rows = await listSessions(me.login);
    const target = rows.find((s) => s.token.slice(0, 12) === id);
    if (!target) return res.status(404).json({ error: "not_found" });
    if (target.token === cur) return res.status(400).json({ error: "current_session" });
    await auth.logout(target.token); dropSockets(target.token);
    await deleteSessionOf(me.login, target.token);
    res.json({ ok: true });
  } catch (e) { console.error("revoke", e.message); res.status(500).json({ error: "server error" }); }
});

// ---------- REST: session self-destruct ----------
// "This device signs itself out at X." Enforced server-side (the token stops resolving and the
// row is deleted), with the client wiping its local state at the same moment.
app.get("/api/session/expiry", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    res.json({ at: await getSessionExpiry(sessionToken(req)) });
  } catch { res.status(500).json({ error: "server error" }); }
});
app.post("/api/session/expiry", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const at = Number(req.body.at) || 0;
    if (at && at < Date.now()) return res.status(400).json({ error: "past" });
    await setSessionExpiry(sessionToken(req), at || null);
    await cacheDel("sess:" + sessionToken(req));   // the cached copy didn't know about the deadline
    res.json({ ok: true, at });
  } catch { res.status(500).json({ error: "server error" }); }
});
setInterval(() => { sweepExpiredSessions().catch(() => {}); }, 300000);

// ---------- REST: two-factor (TOTP) ----------
app.get("/api/2fa", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const t = await getTotp(me.login);
    res.json({ enabled: !!(t && t.enabled) });
  } catch { res.status(500).json({ error: "server error" }); }
});
// Hands back a fresh secret + otpauth URI. Nothing is enforced until /enable verifies a code,
// so abandoning setup here can never lock the account.
app.post("/api/2fa/setup", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    // Setup writes a new secret and clears totp_enabled — on an account that already has 2FA
    // that was a password-free way to switch it off. Disabling (which asks for the password)
    // has to come first.
    const cur = await getTotp(me.login);
    if (cur && cur.enabled) return res.status(409).json({ error: "already_enabled" });
    const secret = auth.newTotpSecret();
    await setTotpSecret(me.login, secret);
    res.json({ secret, uri: auth.totpUri(me.login, secret) });
  } catch (e) { console.error("2fa setup", e.message); res.status(500).json({ error: "server error" }); }
});
app.post("/api/2fa/enable", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const t = await getTotp(me.login);
    if (!t || !t.secret) return res.status(400).json({ error: "no_setup" });
    if (!auth.totpVerify(t.secret, req.body.code)) return res.status(400).json({ error: "bad_code" });
    await enableTotp(me.login);
    res.json({ ok: true });
  } catch (e) { console.error("2fa enable", e.message); res.status(500).json({ error: "server error" }); }
});
// Turning 2FA off re-checks the password: a borrowed unlocked session shouldn't be able to
// quietly strip the second factor.
app.post("/api/2fa/disable", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const u = await getUser(me.login);
    if (!u || !(await auth.verifyPassword(u, String(req.body.password || "")))) return res.status(400).json({ error: "bad_password" });
    await disableTotp(me.login);
    res.json({ ok: true });
  } catch (e) { console.error("2fa disable", e.message); res.status(500).json({ error: "server error" }); }
});

// ---------- REST: data export ----------
app.get("/api/export", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const data = await exportAccount(me.login);
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="dialog-${me.login}-export.json"`);
    res.end(JSON.stringify(data, null, 2));
  } catch (e) { console.error("export", e.message); res.status(500).json({ error: "server error" }); }
});

// ---------- REST: public directory (opt-in channels + bots) ----------
app.get("/api/directory", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const [groups, bots, adult] = await Promise.all([listPublicGroups(60), listPublicBots(60), isAdult(me.login)]);
    res.json({ groups: groups.filter((g) => !(g.nsfw && adult === false)), bots });
  } catch (e) { console.error("directory", e.message); res.status(500).json({ error: "server error" }); }
});
app.post("/api/groups/:id/public", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const id = req.params.id;
    if (!/^\d+$/.test(id)) return res.status(400).json({ error: "bad id" });
    if (!(await isGroupOwner(id, me.login))) return res.status(403).json({ error: "owner_only" });
    await setGroupPublic(id, !!req.body.on, req.body.about);
    res.json({ ok: true });
  } catch (e) { console.error("group public", e.message); res.status(500).json({ error: "server error" }); }
});
// Join a group/channel its owner listed in Discover — the listing is the invitation.
app.post("/api/groups/:id/join", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const id = req.params.id;
    if (!/^\d+$/.test(id)) return res.status(400).json({ error: "bad id" });
    if (!(await isGroupPublic(id))) return res.status(403).json({ error: "not_public" });
    const room = "@grp:" + id; if (await tooYoung(me.login, room)) return res.status(403).json({ error: "age" });
    if ((await getGroupMembers(id)).includes(me.login)) return res.json({ ok: true, status: "already", room });
    await addGroupMembers(id, [me.login]);
    saveSystemMessage(room, me.login, me.name, "join", "");
    await notifyGroup(id, "group-updated", { id });
    res.json({ ok: true, status: "joined", room });
  } catch (e) { console.error("public join", e.message); res.status(500).json({ error: "server error" }); }
});
app.post("/api/bots/:login/public", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const ok = await setBotPublic(String(req.params.login || "").toLowerCase(), me.login, !!req.body.on);
    if (!ok) return res.status(403).json({ error: "not_your_bot" });
    res.json({ ok: true });
  } catch (e) { console.error("bot public", e.message); res.status(500).json({ error: "server error" }); }
});

// ---------- REST: scheduled channel posts ----------
app.get("/api/schedule", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const room = String(req.query.room || "");
    if (!(await canAccessRoom(me.login, room))) return res.status(403).json({ error: "forbidden" });
    res.json({ posts: await listScheduled(room) });
  } catch (e) { console.error("schedule list", e.message); res.status(500).json({ error: "server error" }); }
});
app.post("/api/schedule", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const room = String(req.body.room || ""), text = String(req.body.text || "").trim();
    const due = Number(req.body.due) || 0;
    if (!text) return res.status(400).json({ error: "empty" });
    if (due < Date.now() - 60000) return res.status(400).json({ error: "past" });
    if (!(await canAccessRoom(me.login, room))) return res.status(403).json({ error: "forbidden" });
    // Same posting rule as live messages: in a channel only the owner may publish.
    if (room.startsWith("@grp:")) {
      const g = await getGroup(room.slice(5));
      if (g && g.channel && g.owner !== me.login) return res.status(403).json({ error: "channel_readonly" });
    }
    if (isChannel(room) && !(await writesChannel(me.login, room))) return res.status(403).json({ error: "channel_readonly" });
    const id = await createScheduled(room, me.login, me.name, text, due);
    res.json({ ok: true, id });
  } catch (e) { console.error("schedule add", e.message); res.status(500).json({ error: "server error" }); }
});
app.delete("/api/schedule/:id", async (req, res) => {
  try {
    const me = await authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
    const ok = await deleteScheduled(Number(req.params.id) || 0, me.login);
    res.json({ ok });
  } catch (e) { console.error("schedule del", e.message); res.status(500).json({ error: "server error" }); }
});
// Sweeper: publishes anything whose time has come. 30s granularity is plenty for "post later"
// and costs one indexed query per tick.
setInterval(async () => {
  try {
    const due = await dueScheduled(Date.now(), 20);
    for (const p of due) {
      await markScheduledSent(p.id);   // mark first: a delivery failure must not loop forever
      if (isChannel(p.room) && !(await writesChannel(p.fromLogin, p.room))) continue;   // lost the right to since
      await deliverMessage({ room: p.room, fromLogin: p.fromLogin, name: p.name, type: "text", text: p.text });
    }
  } catch (e) { console.error("schedule sweep", e.message); }
}, 30000);

const v2 = mountV2(app, io, {
  evict, inVoice, okImage, genInviteCode, hashInviteCode, normalizeButtons, origin: APP_ORIGIN, limited: (k, max, ms) => authLimited(k, max, ms),
  // A stored picture (data URL), or: nothing (?own=1, the app draws initials), or the grey default.
  sendPic: async (req, res, load) => {
    try {
      const url = /^\d{1,15}$/.test(req.params.id) ? await load(req.params.id) : null, m = url && SAFE_IMAGE.exec(url);
      if (!m) return req.query.own ? res.status(204).end() : sendPfpDefault(res);
      res.set("Content-Type", m[1]); res.set("Cache-Control", "public, max-age=60"); res.send(Buffer.from(m[2], "base64"));
    } catch { sendPfpDefault(res); }
  },
  onceStore, sweepFiles, authUser, sessionToken, notifyUser, isUserInRoom, effectiveStatus, activitiesFor, canAccessRoom, postGate, mayReach, forwardOf, deliverMessage, deliverToOnline,
  applyWatermarkBump, getRoomWatermarkSnapshot, callStatePayload, prefsFor, spamReason, canFriendRequest, safeMedia, saveSystemMessage,
  savePushPrefs: async (login, p) => { await setPushPrefs(login, p); pushPrefs.set(login, p); }, parseCookies, appendCookie, isAdmin: auth.isAdmin,
  adminLogins: auth.ADMIN_LOGINS, onlineLogins: () => userSockets, clearPushed, alertUser, evaluateAwards, awardProgress,
  sysInfo: async () => {
    let disk = null; try { const s = await statfs("/"); disk = { total: s.blocks * s.bsize, free: s.bavail * s.bsize }; } catch {}
    return { mem: { total: totalmem(), free: freemem(), rss: process.memoryUsage().rss }, disk, load: loadavg(), cores: availableParallelism(), uptime: osUptime(), procUptime: process.uptime(), push: pushOn, fcm: fcmOn, mail: mailEnabled() };
  },
  safeFetch, groupChanged: (id) => notifyGroup(id, "group-updated", { id }), waitingUploads, UPLOAD_DIR, UPLOAD_TYPES, MIME_EXT, MAX_FILE_BYTES, vapidPublic: pushOn ? VAPID_PUBLIC : "",
});

// Content-Security-Policy for the messenger SPA. The whole point is script-src
// without 'unsafe-inline': if any XSS ever slips past formatMessage(), it still
// can't run injected inline script or an on*= handler, and connect-src 'self'
// stops it shipping the session token anywhere. That is the real mitigation for
// a chat app whose token lives in localStorage.
//   • 'wasm-unsafe-eval' + esm.sh — the optional in-call noise-suppression and
//     background-blur modules are wasm loaded from esm.sh. Narrowly scoped: it
//     permits wasm compilation, not arbitrary eval. (Self-hosting these later
//     would let esm.sh drop out entirely — the one third-party in script-src.)
//   • style-src 'unsafe-inline' — the UI uses inline style= throughout; styles
//     cannot exfiltrate a token, so this is the standard, safe concession.
//   • img/media https: — avatars, GIFs and link-preview thumbnails are remote.
// Marketing pages (their own inline scripts) keep the looser global header.
const APP_CSP = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  // youtube + ytimg: the "Watch Together" activity boots the YT IFrame API,
  // which injects its widget script from s.ytimg.com. Google-owned origins.
  "script-src 'self' 'wasm-unsafe-eval' https://esm.sh https://www.youtube.com https://s.ytimg.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob: https:",
  "media-src 'self' data: blob: https:",
  "connect-src 'self' https://esm.sh",
  "frame-src https:",   // bots' mini apps can be on any site; the frame is sandboxed
  "worker-src 'self' blob:",
  "manifest-src 'self'",
].join("; ");

// The new client needs less: no third-party scripts at all.
const NEW_CSP = APP_CSP.replace(/script-src [^;]+/, "script-src 'self' 'wasm-unsafe-eval'").replace(/connect-src [^;]+/, "connect-src 'self' blob: data:");
const NEW_PAGE = join(__dirname, "public", "beta", "index.html");

// The messenger owns exactly these paths. Everything else that isn't a page or a file above is a
// real 404. /app/… is the app; /login, /signup, /register and /en/…, /ru/… (/en/@login,
// /ru/group/12) are the old design's addresses, and still what older apps and links open.
// Which design: the new one, unless the person chose the old one (cookie dlg_ui=classic, v2.js).
const SPA_PATH = /^\/(?:(?:login|app|signup|register)(?:\/.*)?|(?:en|ru)(?:\/.*)?)$/;
// Something shared into the installed web app. The service worker takes it (public/sw.js); without one there is nobody to keep it.
app.post("/app/share", (_req, res) => res.redirect(303, "/app"));
// With ?share only the new app can show what came in.
app.get(SPA_PATH, async (req, res) => {
  const [, first, second = "", third = ""] = req.path.split("/"), query = req.originalUrl.replace(/^[^?]*/, "");
  if ((parseCookies(req).dlg_ui === "classic" && !req.query.share) || !existsSync(NEW_PAGE)) {
    if (first === "app" && second) return res.redirect(302, /^(login|signup|forgot)$/.test(second) ? "/login" + query : "/go/" + req.originalUrl.slice(5));
    res.setHeader("Content-Security-Policy", APP_CSP);
    return res.sendFile(join(__dirname, "public", "index.html"));
  }
  if (first === "signup" || first === "register") return res.redirect(302, "/app/signup" + query);
  if (first === "login") return res.redirect(302, "/app/login" + query);
  if (first !== "app") return res.redirect(302, second[0] === "@" ? "/app/dm/" + encodeURIComponent(second.slice(1).toLowerCase()) : second === "group" && /^\d+$/.test(third) ? "/app/g/" + third : "/app");
  if (!second && parseRoom(String(req.query.room || ""))) {   // the old design's way to name a chat
    const me = await authUser(req).catch(() => null);
    return res.redirect(302, me ? linkTo(String(req.query.room), me.login, { call: !!req.query.autojoin }) : "/app/login");
  }
  res.set({ "Content-Security-Policy": NEW_CSP, "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY", "Strict-Transport-Security": "max-age=31536000; includeSubDomains" });
  res.sendFile(NEW_PAGE);
});

// ---------- Errors ----------
// Browsers get a proper page; API callers and assets get JSON / an empty body.
function sendError(req, res, code, opts = {}) {
  if (res.headersSent) return;
  const wantsHtml = !req.path.startsWith("/api/") && !req.path.startsWith("/socket.io/") && req.accepts(["html", "json"]) === "html";
  res.status(code);
  if (!wantsHtml) return req.path.startsWith("/api/") ? res.json({ error: opts.error || (code === 404 ? "not_found" : "error") }) : res.end();
  res.set("Cache-Control", "no-store");
  res.type("html").send(renderErrorPage(code, { lang: pickLang(req.headers["accept-language"]), ...opts }));
}
// Unknown address (any method) → 404; a known path with the wrong method → 405.
app.use((req, res) => {
  if (req.method !== "GET" && req.method !== "HEAD" && !req.path.startsWith("/api/") && (req.path === "/" || SPA_PATH.test(req.path))) return sendError(req, res, 405);
  sendError(req, res, 404);
});
// Anything thrown inside a route, or a body-parser failure (bad JSON → 400, too large → 413).
app.use((err, req, res, _next) => {
  const code = err && (err.status || err.statusCode);
  if (code && code >= 400 && code < 500) return sendError(req, res, code, { error: err.type || "bad_request" });
  console.error("unhandled", req.method, req.path, err && err.message);
  sendError(req, res, 500);
});

// ---------- Старт ----------
async function start() {
  await waitForDb(); await initSchema(); console.log("MySQL подключён, схема готова");
  try { for (const r of await listBannedIps()) bannedIps.set(normIp(r.ip), r.expires == null ? null : Number(r.expires)); } catch {}
  const PORT = Number(process.env.PORT || 3000);
  httpServer.listen(PORT, () => {
    console.log(`Dialog запущен (${useHttps ? "HTTPS" : "HTTP"})  порт ${PORT}`);
    const proto = useHttps ? "https" : "http";
    console.log(`  Локально: ${proto}://localhost:${PORT}`);
    for (const ifaces of Object.values(networkInterfaces()))
      for (const i of ifaces) if (i.family === "IPv4" && !i.internal) console.log(`  По сети:  ${proto}://${i.address}:${PORT}`);
  });
}
start().catch((e) => { console.error("Старт не удался:", e.message); process.exit(1); });
