// A sign-in belongs to one browser. The page (public/js/device-key.js) makes a key that the browser never hands out, and the
// first page that uses a session ties the session to it. From then on the session's cookie or token alone is worth nothing:
// every five minutes, and on every live connection, the server wants something signed with that key. A cookie copied into
// another browser is refused, and its owner is told.
//   The proof is a second cookie, dlg_proof = <until>.<hmac of until and key>, good for TTL. The secret behind it lives in
//   memory: after a restart everybody simply signs once more.
//   A session nobody has tied yet works as before (programs, browsers that can't make such a key).
import crypto from "crypto";
import { deviceKey, setDeviceKey } from "./db.js";

const TTL = 5 * 60e3, SKEW = 60e3, SECRET = crypto.randomBytes(32), RE = /^[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$/;
const NATIVE_POSTS = new Set(["/api/call/decline", "/api/friend", "/api/v2/quick/read", "/api/v2/quick/reply", "/api/v2/chat"]);   // buttons on Android's notifications: sent by the app itself, no page is there to sign
const known = new Map();   // token → its key ("" = none yet); "a:" in front: the Android app
export async function keyOf(token) {
  if (!token || typeof token !== "string") return ""; if (known.has(token)) return known.get(token);
  const k = await deviceKey(token); if (k === null) return ""; if (known.size > 20000) known.clear(); known.set(token, k); return k;
}
const bare = (k) => k.replace(/^a:/, ""), mac = (until, k) => crypto.createHmac("sha256", SECRET).update(until + "|" + k).digest("base64url");
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const proven = (proof, k, at = Date.now()) => { const [until, m] = String(proof || "").split("."); return Number(until) > at && !!m && same(m, mac(until, bare(k))); };
// May this token be used by whoever sent these cookies?
export async function allowed(token, cookies) { const k = await keyOf(token); return !k || proven(cookies.dlg_proof, k); }

function signed(k, text, sig) {
  try { const [x, y] = k.split("."); return crypto.verify("sha256", Buffer.from(text), { key: crypto.createPublicKey({ key: { kty: "EC", crv: "P-256", x, y }, format: "jwk" }), dsaEncoding: "ieee-p1363" }, Buffer.from(String(sig), "base64url")); } catch { return false; }
}
const sessions = (c) => Object.keys(c).filter((n) => /^dlg_sess(_[a-z0-9_]{3,24})?$/.test(n));

export function mountDeviceKeys(app, d) {
  // Before every route: a session without its proof isn't there. The page then signs and asks again.
  app.use(async (req, res, next) => {
    if (!req.path.startsWith("/api/") || /^\/api\/(session\/(prove|signout)|logout|login|register|reset|forgot)$/.test(req.path)) return next();
    try {
      const c = d.cookies(req), names = sessions(c), auth = String(req.headers.authorization || ""), b = /^Bearer ([a-f0-9]{64})$/.exec(auth)?.[1]; if (!names.length && !b) return next();
      const gone = new Set(); let loose = false;
      for (const n of names) { const k = await keyOf(c[n]); if (!k) loose = true; else if (!proven(c.dlg_proof, k) && !(k.startsWith("a:") && req.method === "POST" && NATIVE_POSTS.has(req.path))) gone.add(n); }
      if (b) { const k = await keyOf(b); if (!k) loose = true; else if (!proven(c.dlg_proof, k)) { delete req.headers.authorization; gone.add("bearer"); } }
      if (gone.size) { req.headers.cookie = String(req.headers.cookie || "").split(";").filter((p) => !gone.has(p.split("=")[0].trim())).join(";"); res.set("X-Dialog-Prove", "1"); res.set("Cache-Control", "no-store"); }
      else if (loose) res.set("X-Dialog-Prove", "new");
      next();
    } catch (e) { console.error("device key", e.message); res.status(503).json({ error: "server_error" }); }
  });

  app.post("/api/session/prove", async (req, res) => {
    try {
      const { k, t, s, a } = req.body || {}, key = String(k || ""), c = d.cookies(req); if (!RE.test(key)) return res.status(400).json({ error: "bad_key" });
      if (!(Math.abs(Date.now() - Number(t)) < SKEW)) return res.json({ ok: false, clock: Date.now() });
      if (!signed(key, `dialog-prove\n${req.headers.host}\n${t}`, s)) return res.status(400).json({ error: "bad_key" });
      const b = /^Bearer ([a-f0-9]{64})$/.exec(String(req.headers.authorization || ""))?.[1], lost = []; let ok = false;
      for (const [n, token] of [...sessions(c).map((n) => [n, c[n]]), ...(b ? [["", b]] : [])]) {
        let has = await keyOf(token); if (!has) { if (await setDeviceKey(token, (a === true ? "a:" : "") + key)) known.delete(token); has = await keyOf(token); if (!has) continue; }   // no such session: left to the routes
        if (bare(has) === key) { ok = true; d.used(token); } else { lost.push(n); d.stolen(token, req); }
      }
      // Of no use in this browser, so it doesn't stay here.
      for (const n of lost) if (n) d.drop(res, n);
      if (ok) { const until = Date.now() + TTL; d.setCookie(res, `dlg_proof=${until}.${mac(until, key)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${TTL / 1000}`); }
      res.set("Cache-Control", "no-store").json({ ok, ttl: ok ? TTL : 0, lost: lost.length });
    } catch (e) { console.error("prove", e.message); res.status(503).json({ error: "server_error" }); }
  });
}

// A live connection keeps the cookies it began with, so it is asked itself: once if it came without a proof (or the session was
// tied after it began), and then again and again while it lasts. Wrong or no answer: the connection ends. A page connects
// again by itself; a stranger is stopped at the door.
async function ask(socket, k, ms) {
  const n = crypto.randomBytes(18).toString("base64url"), s = await socket.timeout(ms).emitWithAck("prove", n).catch(() => "");
  if (signed(k, `dialog-socket\n${n}`, s)) { socket._dkey = k; return true; }
  if (socket.connected) socket.conn.close(); return false;
}
export async function proveSocket(socket, token, cookies) {
  const k = await keyOf(token); if (!k || socket._dkey === bare(k)) return true;
  if (proven(cookies.dlg_proof, k, socket.handshake.issued)) { socket._dkey = bare(k); return true; }
  return ask(socket, bare(k), 15e3);
}
export function watchSocket(socket) {
  const timer = setInterval(async () => { const k = await keyOf(socket._sess).catch(() => ""); if (k && socket.connected) void ask(socket, bare(k), 45e3); }, TTL);
  socket.on("disconnect", () => clearInterval(timer));
}
