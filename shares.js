// Files over the upload limit never touch this server: they go from one person's device to another's
// (beta/src/files/). What is here: a file's name, size and fingerprints (one SHA-256 per piece), who may have
// it (whoever can read a message it was sent in), which connected devices hold it right now, and the way for two
// of those devices to find each other. If their networks allow no direct connection the pieces pass through
// here, a few hundred kilobytes in memory at a time; nothing is ever written down.
import crypto from "crypto";
import { addShare, getShare, getShareHashes, linkShare, shareRooms, sharesSince } from "./db.js";

const MB = 1048576, PIECES = [MB, 4 * MB, 16 * MB], MAX_PIECES = 65536;
const ID = /^[\w-]{22}$/, idOf = (media) => (typeof media === "string" && media.startsWith("share:") && ID.test(media.slice(6)) ? media.slice(6) : "");
const RELAY_CHUNK = 300 * 1024, RELAY_FLYING = 160, RELAY_DAY = 250 * 1024 * MB;   // the host allows 10 TB a month

export function mountShares(route, io, { canAccessRoom }) {
  // ---------- who may have a file ----------
  const known = new Map(), fresh = new Map();   // "login|id" → { ok, exp };  id → room: sent a moment ago, not linked yet
  setInterval(() => { const now = Date.now(); for (const [k, v] of known) if (v.exp < now) known.delete(k); }, 60e3).unref();
  async function may(login, id) {
    const key = login + "|" + id, had = known.get(key); if (had && had.exp > Date.now()) return had.ok;
    const s = ID.test(id) && (await getShare(id)); let ok = !!s && s.owner === login;
    if (s && !ok) for (const room of new Set([...(fresh.get(id) || []), ...(await shareRooms(id))])) if (await canAccessRoom(login, room)) { ok = true; break; }
    known.set(key, { ok, exp: Date.now() + (ok ? 15e3 : 1500) }); return ok;
  }

  const forget = (id) => { for (const k of known.keys()) if (k.endsWith("|" + id)) known.delete(k); };

  route("post", "/api/v2/share", async (req, res, me) => {
    const no = (code, error) => { req.resume(); res.status(code).json({ error }); };
    const size = Number(req.query.size), piece = Number(req.query.piece), n = Math.ceil(size / piece);
    if (!Number.isSafeInteger(size) || size < 1 || !PIECES.includes(piece) || n > MAX_PIECES) return no(400, "bad_args");
    if ((await sharesSince(me.login, Date.now() - 86400e3)) >= 300) return no(429, "upload_limit");
    const parts = []; let got = 0;
    for await (const b of req) { got += b.length; if (got > n * 32) return no(400, "bad_args"); parts.push(b); }
    if (got !== n * 32) return no(400, "bad_args");
    // eslint-disable-next-line no-control-regex
    const name = String(req.query.name || "file").replace(/[\u0000-\u001f\\/]/g, "_").slice(0, 255), mime = String(req.query.type || "").toLowerCase().replace(/[^\w.+/-]/g, "").slice(0, 100);
    const id = crypto.randomBytes(16).toString("base64url"); await addShare({ id, owner: me.login, name, size, mime, piece, hashes: Buffer.concat(parts) });
    res.json({ id });
  });
  route("get", "/api/v2/share/:id", async (req, res, me) => (await may(me.login, req.params.id)) ? res.json(await getShare(req.params.id)) : res.status(404).json({ error: "not_found" }));
  route("get", "/api/v2/share/:id/hashes", async (req, res, me) => (await may(me.login, req.params.id)) ? res.type("application/octet-stream").send(await getShareHashes(req.params.id)) : res.status(404).json({ error: "not_found" }));

  // ---------- who has it right now ----------
  const have = new Map();   // id → Map(socket.id → { login, all })
  const count = (id) => { let all = 0, some = 0; for (const x of (have.get(id) || new Map()).values()) x.all ? all++ : some++; return { id, all, some }; };
  const soon = new Map(), tell = (id) => { if (!soon.has(id)) soon.set(id, setTimeout(() => { soon.delete(id); io.to("share:" + id).emit("share-state", count(id)); }, 250)); };
  let flying = 0, day = 0, dayBytes = 0;

  io.on("connection", (socket) => {
    const me = () => (socket._me ? socket._me() : null), mine = new Set(), asked = { at: 0, n: 0 };
    const busy = (cost) => { const now = Date.now(); if (now - asked.at > 10e3) { asked.at = now; asked.n = 0; } return (asked.n += cost) > 4000; };
    const ids = (l) => (Array.isArray(l) ? [...new Set(l.map(String))].filter((x) => ID.test(x)).slice(0, 500) : []);
    const on = (ev, f) => socket.on(ev, async (a, b, c) => { const ack = [a, b, c].find((x) => typeof x === "function") || (() => {}); try { const m = me(); if (!m) return ack({ error: "not_ready" }); ack(await f(m, a && typeof a === "object" ? a : {}, b)); } catch (e) { console.error(ev, e.message); ack({ error: "server_error" }); } });
    on("share-have", async (m, { ids: l, all }) => {
      if (busy(ids(l).length)) return { error: "slow_down" }; const no = [];
      for (const id of ids(l)) { if (!(await may(m.login, id))) { no.push(id); continue; } if (!socket.connected) return {}; if (!have.has(id)) have.set(id, new Map()); have.get(id).set(socket.id, { login: m.login, all: !!all }); mine.add(id); tell(id); }
      return { no };
    });
    const drop = (id) => { const h = have.get(id); if (h?.delete(socket.id)) { if (!h.size) have.delete(id); tell(id); } mine.delete(id); };
    on("share-drop", (m, { ids: l }) => { ids(l).forEach(drop); return {}; });
    on("share-watch", async (m, { ids: l }) => { if (busy(ids(l).length)) return { error: "slow_down" }; const out = []; for (const id of ids(l)) if (await may(m.login, id)) { socket.join("share:" + id); out.push(count(id)); } return { state: out }; });
    on("share-unwatch", (m, { ids: l }) => { for (const id of ids(l)) socket.leave("share:" + id); return {}; });
    on("share-peers", async (m, { id }) => { if (busy(5) || !(await may(m.login, String(id)))) return { peers: [] }; return { peers: [...(have.get(id) || new Map())].filter(([s]) => s !== socket.id).slice(0, 60).map(([sid, x]) => ({ sid, all: x.all })) }; });
    // Both ends must have announced this very file, which takes the right to it.
    const other = (id, to) => { const h = have.get(id); return h && h.has(socket.id) && h.has(to) ? io.sockets.sockets.get(to) : null; };
    on("share-signal", (m, { id, to, data }) => { const o = other(id, to); if (!o || busy(2)) return { gone: true }; o.emit("share-signal", { id, from: socket.id, data }); return {}; });
    // Answers once the other side has taken it, so the sender can never run ahead and fill our memory.
    on("share-relay", (m, { id, to }, data) => {
      const o = other(id, to), size = typeof data === "string" ? data.length : data?.length || 0, today = Math.floor(Date.now() / 86400e3); if (!o) return { gone: true };
      if (size > RELAY_CHUNK) return { error: "too_long" }; if (day !== today) { day = today; dayBytes = 0; } if (flying >= RELAY_FLYING || dayBytes > RELAY_DAY) return { wait: true };
      flying++; dayBytes += size;
      return new Promise((ok) => o.timeout(20000).emit("share-relay", { id, from: socket.id }, data, (err) => { flying--; ok(err ? { gone: true } : {}); }));
    });
    socket.on("disconnect", () => { for (const id of [...mine]) drop(id); });
  });

  return {
    idOf,
    // A message is about to carry this file: its fields, or null if the sender has no right to it.
    async attach(login, id) { return (await may(login, id)) ? getShare(id).then((s) => ({ type: "file", media: "share:" + id, mediaName: s.name, mediaSize: s.size })) : null; },
    before(id, room) { forget(id); const s = fresh.get(id) || new Set(); s.add(room); fresh.set(id, s); setTimeout(() => fresh.delete(id), 60e3).unref(); },
    async after(id, msg) { await linkShare(id, msg); fresh.delete(id); forget(id); },
  };
}
