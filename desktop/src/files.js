"use strict";
// Real files for the page: what it downloads from other people's devices goes straight into a folder, and what it
// gives to others is read from where it lies. The page never sees or names a path, it holds a random token for one
// file; the path behind it stays here (files.json).
const { app, dialog, ipcMain, protocol, shell } = require("electron");
const crypto = require("crypto");
const fs = require("fs");
const fsp = fs.promises;
const path = require("path");
const { Readable } = require("stream");
const store = require("./store");

const SCHEME = "dialog-file", PART = ".part";
// Before the app is ready: lets the page's <video> stream from here.
protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: true } }]);

// token → { path, size, own: it was the person's file already, mtime, done }
const listFile = () => path.join(app.getPath("userData"), "files.json");
let list = null, timer = null;
const all = () => { if (!list) { try { list = new Map(Object.entries(JSON.parse(fs.readFileSync(listFile(), "utf8")))); } catch { list = new Map(); } } return list; };
function flush() { clearTimeout(timer); timer = null; if (!list) return; try { fs.writeFileSync(listFile() + "~", JSON.stringify(Object.fromEntries(list))); fs.renameSync(listFile() + "~", listFile()); } catch (e) { console.error("files", e.message); } }
const save = () => { if (!timer) timer = setTimeout(flush, 500); };
const get = (t) => { const x = all().get(String(t)); if (!x) throw new Error("no such file"); return x; };
const add = (x) => { const t = crypto.randomBytes(16).toString("hex"); all().set(t, x); save(); return t; };

// A name from somebody else, made safe for every system.
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;
function safeName(n) {
  // eslint-disable-next-line no-control-regex
  let s = String(n || "").replace(/[\u0000-\u001f\u007f<>:"/\\|?*\u202a-\u202e\u2066-\u2069]/g, "_").replace(/^\.+/, "_").replace(/[. ]+$/, "").trim() || "file"; if (RESERVED.test(s)) s = "_" + s;
  const e = path.extname(s).slice(0, 20); return s.length > 150 ? s.slice(0, 150 - e.length) + e : s;
}
const folder = () => store.all().folder || path.join(app.getPath("downloads"), "Dialog");
const here = (p) => fsp.access(p).then(() => true, () => false);
async function freeName(dir, name) { const e = path.extname(name), b = name.slice(0, name.length - e.length); for (let i = 0; ; i++) { const p = path.join(dir, i ? `${b} (${i})${e}` : name); if (!(await here(p)) && !(await here(p + PART)) && ![...all().values()].some((x) => x.path === p)) return p; } }

const open = new Map();   // token → FileHandle being written
const readers = new Map();
const onDisk = (x) => (x.done || x.own ? x.path : x.path + PART);
async function same(x) { try { const s = await fsp.stat(onDisk(x)); return s.isFile() && s.size === x.size && (!x.own || Math.abs(s.mtimeMs - x.mtime) < 2); } catch { return false; } }
async function reader(t) {
  const x = get(t); if (open.has(t)) return open.get(t); let r = readers.get(t);
  if (!r) { if (!(await same(x))) throw new Error("changed"); r = { h: await fsp.open(onDisk(x), "r"), t: 0 }; readers.set(t, r); }
  clearTimeout(r.t); r.t = setTimeout(() => { readers.delete(t); void r.h.close().catch(() => {}); }, 30000); return r.h;
}
async function letGo(t) { const r = readers.get(t); if (r) { clearTimeout(r.t); readers.delete(t); await r.h.close().catch(() => {}); } const h = open.get(t); if (h) { open.delete(t); await h.close().catch(() => {}); } }

// Programs and scripts are never started from a chat, their folder opens instead.
const RUNS = /\.(exe|msi|msix|appx|bat|cmd|com|scr|pif|ps1|psm1|vbs|vbe|js|jse|mjs|wsf|wsh|hta|reg|lnk|url|cpl|inf|jar|sh|bash|zsh|run|bin|out|py|pl|rb|appimage|desktop|deb|rpm|pkg|app|dmg|command|action|workflow|scpt|terminal|html?|xht(ml)?|svg|mht(ml)?|iso|img|vhdx?|application|gadget|msc|settingcontent-ms|docm|xlsm|pptm)$/i;
const canOpen = (p) => { if (RUNS.test(p)) return false; try { return process.platform === "win32" || !(fs.statSync(p).mode & 0o111) || process.platform === "linux"; } catch { return false; } };
async function openPath(p) { if (!(await here(p))) return false; if (!canOpen(p)) { shell.showItemInFolder(p); return true; } return !(await shell.openPath(p)); }

const MIME = { mp4: "video/mp4", m4v: "video/mp4", mov: "video/mp4", webm: "video/webm", mkv: "video/x-matroska", ogv: "video/ogg", mp3: "audio/mpeg", ogg: "audio/ogg", oga: "audio/ogg", opus: "audio/ogg", wav: "audio/wav", m4a: "audio/mp4", aac: "audio/aac", flac: "audio/flac", weba: "audio/webm", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", bmp: "image/bmp" };
const typeOf = (name) => MIME[path.extname(String(name || "")).slice(1).toLowerCase()];
// The stretch a player asks for ("Range"), and the head of the answer; null if there is no such place in the file.
function range(req, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("range") || ""), part = !!m && !!(m[1] || m[2]); let a = 0, b = size - 1;
  if (part) { if (m[1]) { a = Number(m[1]); if (m[2]) b = Math.min(b, Number(m[2])); } else a = Math.max(0, size - Number(m[2])); if (a > b) return null; }
  return { a, b, answer: (type) => ({ status: part ? 206 : 200, headers: { "Content-Type": type, "Content-Length": String(b - a + 1), "Accept-Ranges": "bytes", "X-Content-Type-Options": "nosniff", ...(part ? { "Content-Range": `bytes ${a}-${b}/${size}` } : {}) } }) };
}
const streams = {};   // other sources by host name: src/torrents.js
async function serve(req) {
  const host = new URL(req.url).hostname; if (Object.hasOwn(streams, host)) return streams[host](req).catch(() => new Response("", { status: 500 }));
  const none = () => new Response("", { status: 404 }); let x; try { x = get(new URL(req.url).pathname.slice(1)); } catch { return none(); }
  const type = typeOf(x.path); if (!type || !(x.done || x.own) || !(await here(x.path))) return none();
  const { size } = await fsp.stat(x.path), r = range(req, size); if (!r) return new Response("", { status: 416, headers: { "Content-Range": `bytes */${size}` } });
  return new Response(size ? Readable.toWeb(fs.createReadStream(x.path, { start: r.a, end: r.b })) : "", r.answer(type));
}

const MAX_READ = 32 * 1048576;
const calls = {
  async create({ name, size } = {}) { if (!Number.isSafeInteger(size) || size < 1) throw new Error("size"); await fsp.mkdir(folder(), { recursive: true }); return add({ path: await freeName(folder(), safeName(name)), size, done: false }); },
  exists: async (t) => all().has(String(t)) && same(get(t)),
  async open(t) { const x = get(t); if (x.own || x.done) throw new Error("finished"); await letGo(t); const had = await same(x); await fsp.mkdir(path.dirname(x.path), { recursive: true }); const h = await fsp.open(x.path + PART, had ? "r+" : "w+"); if (!had) await h.truncate(x.size); open.set(t, h); return had; },
  async write(t, at, buf) { const x = get(t), h = open.get(t), b = Buffer.from(buf); if (!h || !Number.isSafeInteger(at) || at < 0 || at + b.length > x.size) throw new Error("range"); let o = 0; while (o < b.length) o += (await h.write(b, o, b.length - o, at + o)).bytesWritten; },
  async read(t, at, len) { const x = get(t); if (!Number.isSafeInteger(at) || at < 0 || !(len > 0) || len > MAX_READ || at + len > x.size) throw new Error("range"); const b = Buffer.alloc(len), h = await reader(t); let o = 0; while (o < len) { const { bytesRead } = await h.read(b, o, len - o, at + o); if (!bytesRead) throw new Error("short"); o += bytesRead; } return b.buffer.slice(b.byteOffset, b.byteOffset + len); },
  close: (t) => letGo(t),
  async done(t) { const x = get(t); if (x.own || x.done) return; const h = open.get(t); if (h) await h.sync().catch(() => {}); await letGo(t); if (await here(x.path)) x.path = await freeName(path.dirname(x.path), path.basename(x.path)); await fsp.rename(x.path + PART, x.path); x.done = true; flush(); },
  // Only what we wrote ourselves is ever deleted.
  async remove(t) { const x = all().get(String(t)); if (!x) return; await letGo(t); all().delete(String(t)); save(); if (!x.own) await fsp.rm(onDisk(x), { force: true }); },
  async free() { let p = folder(); while (!(await here(p)) && path.dirname(p) !== p) p = path.dirname(p); const s = await fsp.statfs(p); return s.bavail * s.bsize; },
  url: (t) => { get(t); return `${SCHEME}://file/${t}`; },
  openFile: (t) => openPath(get(t).path),
  async show(t) { const x = get(t); shell.showItemInFolder(onDisk(x)); },
};
async function chooseFolder(win, from) { const r = await dialog.showOpenDialog(win, { defaultPath: (from && (await here(from))) ? from : app.getPath("downloads"), properties: ["openDirectory", "createDirectory"] }); return r.canceled ? "" : r.filePaths[0] || ""; }

// mine(e): the message is from the page itself.
function setup({ mine, win }) {
  protocol.handle(SCHEME, serve);
  ipcMain.handle("file", async (e, what, ...a) => { if (!mine(e) || !Object.hasOwn(calls, what)) throw new Error("no"); return calls[what](...a); });
  // From the preload only, which gets the path from a File the person picked or dropped.
  ipcMain.handle("file-adopt", async (e, p) => { if (!mine(e) || !p || !path.isAbsolute(p)) return ""; const s = await fsp.stat(p).catch(() => null); return s?.isFile() ? add({ path: p, size: s.size, own: true, mtime: s.mtimeMs, done: true }) : ""; });
  ipcMain.handle("file-folder", async (e, choose) => { if (!mine(e)) return ""; if (choose) { const p = await chooseFolder(win(), folder()); if (p) store.set({ folder: p }); } return folder(); });
}
// A file that is already here (from a torrent), handed to the page as a token.
async function adopt(p) { const s = await fsp.stat(p), had = [...all()].find(([, x]) => x.own && x.path === p && x.size === s.size && x.mtime === s.mtimeMs); return had ? had[0] : add({ path: p, size: s.size, own: true, mtime: s.mtimeMs, done: true }); }
module.exports = { setup, flush, adopt, folder, chooseFolder, safeName, openPath, typeOf, range, streams, SCHEME, url: calls.url };
