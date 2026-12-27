"use strict";
// Torrents: what the page may ask for, and what is remembered between starts (userData/torrents). The work is done
// by src/torrent-worker.mjs, started with the first torrent.
const { app, ipcMain, shell, utilityProcess } = require("electron");
const fs = require("fs");
const fsp = fs.promises;
const path = require("path");
const files = require("./files");

const HASH = /^[0-9a-f]{40}$/;
const root = () => path.join(app.getPath("userData"), "torrents"), listFile = () => path.join(root(), "list.json"), fileOf = (key) => path.join(root(), key + ".torrent");
let list = null, proc = null, seq = 0, send = () => {}, timer = null; const waiting = new Map(), peeked = new Map();
const all = () => { if (!list) { try { list = new Map(JSON.parse(fs.readFileSync(listFile(), "utf8")).map((x) => [x.key, x])); } catch { list = new Map(); } } return list; };
const LIVE = ["speed", "up", "peers", "checking"];
function flush() { clearTimeout(timer); timer = null; if (!list || (!list.size && !fs.existsSync(root()))) return; try { fs.mkdirSync(root(), { recursive: true }); const plain = [...list.values()].map((x) => { const y = { ...x }; for (const k of LIVE) delete y[k]; return y; }); fs.writeFileSync(listFile() + "~", JSON.stringify(plain)); fs.renameSync(listFile() + "~", listFile()); } catch (e) { console.error("torrents", e.message); } }
const save = () => { if (!timer) timer = setTimeout(flush, 3000); };
const tell = (x) => send({ ...x, dir: undefined, folder: x.dir });

function worker() {
  if (proc) return proc; const p = (proc = utilityProcess.fork(path.join(__dirname, "torrent-worker.mjs"), [], { serviceName: "Dialog torrents", stdio: "ignore" }));
  p.on("message", (m) => {
    if (m.n) { const w = waiting.get(m.n); waiting.delete(m.n); return m.error ? w?.no(new Error(m.error)) : w?.ok(m.r); }
    const x = m.ev === "state" && all().get(m.key); if (!x || x.paused) return; const { ev, key, ...s } = m, was = x.done; if (s.checking && x.got) delete s.got; Object.assign(x, s); if (s.done && !was) { x.doneAt = Date.now(); x.error = undefined; } save(); tell(x); void ev; void key;
  });
  p.on("exit", () => { if (proc !== p) return; proc = null; for (const w of waiting.values()) w.no(new Error("stopped")); waiting.clear(); if (!app.isQuitting) setTimeout(resumeAll, 5000); });
  return p;
}
const ask = (op, a) => new Promise((ok, no) => { const n = ++seq; waiting.set(n, { ok, no }); worker().postMessage({ n, op, a }); });
async function start(x) { try { const file = (await fsp.readFile(fileOf(x.key))).toString("base64"); await fsp.mkdir(x.dir, { recursive: true }); await ask("start", { key: x.key, file, dir: x.dir }); } catch (e) { x.error = e.message; x.paused = true; save(); tell(x); } }
const resumeAll = () => { for (const x of all().values()) if (!x.paused) void start(x); };
const get = (key) => { const x = all().get(String(key)); if (!x) throw new Error("no such torrent"); return x; };
// What the torrent put in its folder: the one file, or the directory with its name.
const top = (x) => path.join(x.dir, x.files.length === 1 ? x.files[0].path : x.files[0].path.split(/[\\/]/)[0]);

const calls = {
  async peek(src) {
    const r = await ask("peek", typeof src === "string" ? { magnet: src.slice(0, 20000) } : { file: Buffer.from(src).toString("base64") }); if (!HASH.test(r.key)) throw new Error("bad torrent");
    peeked.set(r.key, r.file); return { key: r.key, name: r.name, size: r.size, files: r.files, have: all().has(r.key), folder: files.folder() };
  },
  async add(key, folder) {
    const file = peeked.get(key); if (!file) throw new Error("peek first"); await calls.unwatch(key); const had = all().get(key); if (had) { if (had.paused) await calls.resume(key); return; } const { name, size, files: l } = await ask("peek", { file });
    const dir = folder === undefined ? files.folder() : chosen.get(folder); if (!dir) throw new Error("folder"); await fsp.mkdir(root(), { recursive: true }); await fsp.writeFile(fileOf(key), Buffer.from(file, "base64")); peeked.delete(key);
    const x = { key, name, size, files: l, dir, at: Date.now(), got: 0, done: false, paused: false, sent: 0 }; all().set(key, x); flush(); tell(x); void start(x);
  },
  list: () => [...all().values()].map((x) => ({ ...x, dir: undefined, folder: x.dir })),
  async pause(key) { const x = get(key); x.paused = true; Object.assign(x, { speed: 0, up: 0, peers: 0 }); save(); tell(x); if (proc) await ask("stop", { key }); },
  async resume(key) { const x = get(key); x.paused = false; x.error = undefined; save(); tell(x); void start(x); },
  // With `disk` its own files go too, and folders left empty by that; nothing else in the folder is touched.
  async remove(key, disk) {
    const x = get(key); all().delete(key); flush(); if (proc) await ask("stop", { key }).catch(() => {}); await fsp.rm(fileOf(key), { force: true }); send({ key, gone: true }); if (!disk) return;
    const base = path.resolve(x.dir), dirs = new Set();
    for (const f of x.files) { const p = path.resolve(base, f.path); if (!p.startsWith(base + path.sep)) continue; await fsp.rm(p, { force: true }).catch(() => {}); for (let d = path.dirname(p); d !== base && d.startsWith(base + path.sep); d = path.dirname(d)) dirs.add(d); }
    for (const d of [...dirs].sort((a, b) => b.length - a.length)) await fsp.rmdir(d).catch(() => {});
  },
  // Playing one file while it arrives. A torrent from the list goes on as it is; any other is only watched: its
  // pieces lie in a folder of their own until the player closes.
  async watch(key, i) {
    const x = all().get(String(key)); i = Number(i);
    if (x) { const f = x.files[i]; if (!f) throw new Error("no such file"); if (x.done) return { url: files.url(await files.adopt(path.resolve(x.dir, f.path))), name: f.name, size: f.size }; if (x.paused) await calls.resume(key); for (let n = 0; n < 60 && !(await ask("stat", { key, i })); n++) { if (x.error) throw new Error(x.error); await new Promise((r) => setTimeout(r, 500)); } return { url: `${files.SCHEME}://torrent/${key}/${i}`, name: f.name, size: f.size }; }
    const file = peeked.get(key); if (!file) throw new Error("peek first"); const f = (await ask("peek", { file })).files[i]; if (!f) throw new Error("no such file");
    for (const k of [...watched]) if (k !== key) await calls.unwatch(k); watched.add(key); await fsp.mkdir(path.join(watchDir(), key), { recursive: true }); await ask("watch", { key, file, dir: path.join(watchDir(), key) });
    return { url: `${files.SCHEME}://torrent/${key}/${i}`, name: f.name, size: f.size };
  },
  stat: (key, i) => (proc && HASH.test(String(key)) ? ask("stat", { key, i: Number(i) }) : null),
  async unwatch(key) { if (!watched.delete(key)) return; if (proc) await ask("unwatch", { key }).catch(() => {}); await fsp.rm(path.join(watchDir(), key), { recursive: true, force: true, maxRetries: 3 }).catch(() => {}); },
  async open(key) { const x = get(key); if (x.files.length > 1) return !(await shell.openPath(top(x))); return files.openPath(top(x)); },
  async show(key) { shell.showItemInFolder(top(get(key))); },
  // One of its finished files as a token for the page, or the .torrent itself.
  async file(key, i) { const x = get(key), f = x.files[i]; if (!x.done || !f) throw new Error("not ready"); const p = path.resolve(x.dir, f.path); return { token: await files.adopt(p), name: path.basename(p), size: f.size }; },
  async torrent(key) { get(key); const b = await fsp.readFile(fileOf(key)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); },
};
const watched = new Set(), watchDir = () => path.join(root(), "watching");
// What the page's player reads from: any stretch of a file, sent on as the pieces come in.
async function stream(req) {
  const [, key, n] = new URL(req.url).pathname.split("/"), i = Number(n), st = HASH.test(key) && (await calls.stat(key, i).catch(() => null)), x = all().get(key), type = st && files.typeOf(x ? x.files[i]?.name : (await ask("name", { key, i }))); if (!type) return new Response("", { status: 404 });
  const r = files.range(req, st.size); if (!r) return new Response("", { status: 416, headers: { "Content-Range": `bytes */${st.size}` } });
  const id = await ask("open", { key, i, start: r.a, end: r.b });
  const body = new ReadableStream({ async pull(c) { try { const b = await ask("next", { id }); b ? c.enqueue(new Uint8Array(b)) : c.close(); } catch (e) { c.error(e); } }, cancel() { void ask("shut", { id }).catch(() => {}); } }, { highWaterMark: 1 });
  return new Response(body, r.answer(type));
}
const chosen = new Map();   // id → folder picked for one torrent
function setup({ mine, win, toPage }) {
  send = (x) => toPage("torrent", x); files.streams.torrent = stream; void fsp.rm(watchDir(), { recursive: true, force: true }).catch(() => {});   // left over from a crash
  ipcMain.handle("torrent", async (e, what, ...a) => { if (!mine(e) || !Object.hasOwn(calls, what)) throw new Error("no"); return calls[what](...a); });
  ipcMain.handle("torrent-folder", async (e) => { if (!mine(e)) return null; const p = await files.chooseFolder(win(), files.folder()); if (!p) return null; const id = String(++seq); chosen.set(id, p); return { id, path: p }; });
  setTimeout(resumeAll, 4000);
}
// The app is closing: what was only watched is not kept.
function clean() { if (watched.size) try { proc?.kill(); fs.rmSync(watchDir(), { recursive: true, force: true }); } catch { /* next start */ } }
module.exports = { setup, flush, clean };
