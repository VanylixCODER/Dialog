// Pictures, films and voice messages that can be looked at once. The message itself (type "once") says only what kind it is; the
// file leaves /uploads, where a link would open it, for a folder nothing serves, and is deleted when everybody has seen it.
//   open  → one key per person, tied to the window that asked, good for a few minutes (a phone that loses its connection)
//   file  → the bytes, only with that key
//   done  → the key is over; the last one deletes the file
import crypto from "crypto";
import { mkdirSync } from "fs";
import { copyFile, readdir, rm, stat } from "fs/promises";
import { join } from "path";
import { addOnce, dropOnce, endOnce, getMessage, getOnce, lostOnce, onceSeen, openOnce, runOutOnce } from "./db.js";

const KEEP = 14 * 864e5, OPEN = 10 * 60e3, KINDS = new Set(["image", "video", "audio"]);
export const isOnceKind = (k) => KINDS.has(k);
export function mountOnce(app, d) {
  const dir = join(d.UPLOAD_DIR, "once"); mkdirSync(dir, { recursive: true });
  const erase = async (id, file) => { await rm(join(dir, file), { force: true }); await dropOnce(id); };
  // Everybody who can see it has. In a group that is whoever is in it now.
  async function finish(m) {
    const o = await getOnce(m.id); if (!o) return true;
    const over = new Set((await onceSeen([m.id])).filter((s) => s.done).map((s) => s.login)), left = (await d.people(m.room)).filter((l) => l !== m.fromLogin && !over.has(l));
    if (left.length) return false; await erase(m.id, o.file); return true;
  }
  const route = (method, path, fn) => app[method](path, async (req, res) => {
    try {
      const me = await d.authUser(req); if (!me) return res.status(401).json({ error: "unauth" });
      const m = await getMessage(Number(req.params.id) || 0); if (!m || m.type !== "once" || !(await d.canAccessRoom(me.login, m.room))) return res.status(404).json({ error: "once_gone" });
      res.set("Cache-Control", "no-store"); await fn(req, res, me, m);
    } catch (e) { console.error("once", e.message); if (!res.headersSent) res.status(500).json({ error: "server_error" }); }
  });
  route("post", "/api/v2/once/:id/open", async (req, res, me, m) => {
    const key = String(req.body?.key || ""); if (!/^[\w-]{16,64}$/.test(key)) return res.status(400).json({ error: "bad_args" });
    if (m.fromLogin === me.login) return res.status(403).json({ error: "once_own" });
    const o = await getOnce(m.id); if (!o) return res.status(410).json({ error: "once_gone" });
    const s = await openOnce(m.id, me.login, key); if (s.done || s.k !== key || Date.now() - s.at > OPEN) return res.status(410).json({ error: "once_seen" });
    res.json({ kind: o.kind, text: o.text || "" });
    if (s.fresh) { d.notifyUser(m.fromLogin, "once", { id: m.id, room: m.room, by: { login: me.login, name: me.name } }); d.notifyUser(me.login, "once", { id: m.id, room: m.room, seen: true }); }
  });
  route("get", "/api/v2/once/:id/file", async (req, res, me, m) => {
    const o = await getOnce(m.id), s = (await onceSeen([m.id])).find((x) => x.login === me.login);
    if (!o || !s || s.done || s.k !== req.query.key || Date.now() - s.at > OPEN) return res.status(410).json({ error: "once_seen" });
    res.set({ "Content-Type": o.mime, "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox" });
    res.sendFile(join(dir, o.file), { cacheControl: false, etag: false, lastModified: false });
  });
  route("post", "/api/v2/once/:id/done", async (req, res, me, m) => { await endOnce(m.id, me.login, String(req.body?.key || "")); await finish(m); res.json({ ok: true }); });

  // Left over: opened but never finished, not looked at for two weeks, or its message is gone.
  async function sweep() {
    try {
      for (const id of await runOutOnce(Date.now() - OPEN)) { const m = await getMessage(id); if (m) await finish(m); }
      for (const o of await lostOnce(Date.now() - KEEP)) await erase(o.id, o.file);
      const have = new Set((await lostOnce(Infinity)).map((o) => o.file));
      for (const f of await readdir(dir)) if (!have.has(f)) { const s = await stat(join(dir, f)).catch(() => null); if (s && Date.now() - s.ctimeMs > 3600e3) await rm(join(dir, f), { force: true }); }
    } catch (e) { console.error("once sweep", e.message); }
  }
  setInterval(sweep, 5 * 60e3).unref(); setTimeout(sweep, 20e3).unref();
  return {
    // An upload becomes one: its bytes move here. The copy in /uploads goes with the next sweep, unless something else uses it.
    async take(media, kind, text) { const file = crypto.randomBytes(24).toString("hex"); await copyFile(join(d.UPLOAD_DIR, media.slice(9)), join(dir, file)); return { file, kind, text, mime: d.UPLOAD_TYPES[media.split(".").pop()] || "application/octet-stream" }; },
    add: (id, o) => addOnce(id, o),
    drop: (o) => rm(join(dir, o.file), { force: true }).catch(() => {}),
    // What this person may know: whether they have seen it; the sender, who has.
    async forMe(login, msgs) {
      const ids = msgs.filter((m) => m.type === "once").map((m) => m.id); if (!ids.length) return msgs;
      const seen = await onceSeen(ids), left = new Set((await getOnce(ids)).map((o) => o.id));
      return msgs.map((m) => { if (m.type !== "once") return m; const l = seen.filter((s) => s.id === m.id); return { ...m, once: m.fromLogin === login ? { by: l.map((s) => ({ login: s.login, name: s.name || s.login })), gone: !left.has(m.id) } : { seen: l.some((s) => s.login === login), gone: !left.has(m.id) } }; });
    },
  };
}
