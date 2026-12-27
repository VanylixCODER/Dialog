// The torrent client itself (webtorrent), in a process of its own: checking gigabytes of hashes must not make the
// window stutter. src/torrents.js talks to it.
import path from "node:path";
import os from "node:os";
import WebTorrent from "webtorrent";
import parseTorrent from "parse-torrent";

const client = new WebTorrent({ utp: false, maxConns: 60 }), live = new Map();   // infoHash → torrent
const port = process.parentPort, say = (m) => port.postMessage(m);
client.on("error", (e) => say({ ev: "client-error", error: e.message }));   // also reported by the torrent it belongs to

const facts = (t) => ({ key: t.infoHash, name: t.name || t.infoHash, size: t.length || 0, files: (t.files || []).map((f) => ({ name: f.name, path: f.path, size: f.length })) });
// Every file must stay inside the chosen folder, whatever the torrent says.
function inside(base, t) { const b = path.resolve(base) + path.sep; for (const f of t.files) if (!(path.resolve(base, f.path) + path.sep).startsWith(b) || path.isAbsolute(f.path)) throw new Error("bad paths"); }
const bytes = (t) => Buffer.from(t.torrentFile).toString("base64");

const calls = {
  // What's inside: a .torrent (base64), or a magnet link, whose list of files comes from other people.
  async peek({ file, magnet }) {
    if (file) { const t = await parseTorrent(Buffer.from(file, "base64")); if (!t.files?.length) throw new Error("bad torrent"); return { ...facts(t), file }; }
    const p = await parseTorrent(magnet); if (!p?.infoHash) throw new Error("bad magnet"); const had = live.get(p.infoHash); if (had?.torrentFile) return { ...facts(had), file: bytes(had) };
    return new Promise((ok, no) => {
      const t = client.add(magnet, { path: path.join(os.tmpdir(), "dialog-peek"), deselect: true, destroyStoreOnDestroy: true }), end = (f) => { clearTimeout(late); client.remove(t, { destroyStore: true }, f); }, late = setTimeout(() => end(() => no(new Error("timeout"))), 90000);
      t.on("metadata", () => { const r = { ...facts(t), file: bytes(t) }; end(() => ok(r)); }); t.on("error", (e) => { clearTimeout(late); no(e); });
    });
  },
  async start({ key, file, dir }) {
    if (live.has(key)) return; const buf = Buffer.from(file, "base64"); inside(dir, await parseTorrent(buf));
    await new Promise((ok, no) => {
      const t = client.add(buf, { path: dir }); live.set(key, t);
      t.on("error", (e) => { live.delete(key); say({ ev: "state", key, error: e.message }); no(e); }); t.on("ready", () => ok()); t.on("done", () => { state(key, t); });
    });
  },
  async stop({ key }) { const t = live.get(key); if (!t) return; live.delete(key); await new Promise((ok) => client.remove(t, { destroyStore: false }, ok)); },
};
const state = (key, t) => say({ ev: "state", key, got: t.downloaded && t.done ? t.length : Math.round((t.progress || 0) * (t.length || 0)), done: !!t.done, speed: t.done ? 0 : t.downloadSpeed, up: t.uploadSpeed, peers: t.numPeers, sent: t.uploaded, checking: !t.ready });
setInterval(() => { for (const [k, t] of live) state(k, t); }, 1000);
port.on("message", async ({ data: { n, op, a } }) => { try { say({ n, r: await calls[op](a) }); } catch (e) { say({ n, error: String(e?.message || e) }); } });
