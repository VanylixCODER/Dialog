"use strict";
// What this person is playing or listening to, for "Rich presence". The rules are in games.js; here is
// how each system is asked. Off until the page says it's wanted (Settings → Privacy), and nothing but
// the finished line ("Portal 2, since …") ever leaves this file.
//   Linux    /proc, and MPRIS on the session bus through busctl
//   Windows  activity-win.ps1, one PowerShell that stays (process list, the system's media controls)
//   macOS    ps, and AppleScript to Spotify and Music while they run
const { execFile, spawn } = require("child_process");
const { dialog } = require("electron");
const fs = require("fs");
const path = require("path");
const store = require("./store");
const G = require("./games");
const roblox = require("./roblox");

const EVERY = 5000, run = (cmd, args, o = {}) => new Promise((r) => execFile(cmd, args, { timeout: 4000, maxBuffer: 8e6, windowsHide: true, ...o }, (e, out) => r(e ? "" : String(out))));
let ctx = null, timer = null, ps = null, db = null, dbAt = 0, steamPath = "", told = "", now = [], track = null, busy = false, round = 0;
const prefs = () => ({ games: false, music: false, asked: false, mine: [], ...(store.all().activity || {}) });

function games() {
  if (!db || Date.now() - dbAt > 120000) { dbAt = Date.now(); db = { steam: G.steamGames(G.steamRoots(steamPath ? [steamPath.replace(/\//g, "\\")] : [])), epic: process.platform === "win32" ? G.epicGames() : [] }; }
  return { ...db, mine: prefs().mine };
}

// ---------- Linux ----------
let boot = 0;
function linuxProcs() {
  if (!boot) boot = Number((fs.readFileSync("/proc/stat", "utf8").match(/^btime (\d+)/m) || [])[1]) * 1000;
  const out = [], uid = process.getuid();
  for (const pid of fs.readdirSync("/proc")) {
    if (!/^\d+$/.test(pid)) continue;
    try {
      if (fs.statSync("/proc/" + pid).uid !== uid) continue;
      const cmd = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8"); if (!cmd) continue;
      const st = fs.readFileSync(`/proc/${pid}/stat`, "utf8"), start = boot + Number(st.slice(st.lastIndexOf(")") + 2).split(" ")[19]) * 10;
      out.push({ pid: Number(pid), exe: cmd.split("\0")[0], cmd: cmd.slice(0, 20000) + "\0", start });
    } catch { /* it just ended */ }
  }
  return out;
}
const bus = async (...a) => { try { return JSON.parse(await run("busctl", ["--user", "--json=short", "call", ...a])).data[0]; } catch { return null; } };
async function linuxTrack() {
  const names = (await bus("org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus", "ListNames")) || [], l = [];
  for (const n of names.filter((x) => x.startsWith("org.mpris.MediaPlayer2.") && !x.endsWith(".playerctld") && !new RegExp(`\\D${process.pid}$`).test(x))) {
    const p = await bus(n, "/org/mpris/MediaPlayer2", "org.freedesktop.DBus.Properties", "GetAll", "s", "org.mpris.MediaPlayer2.Player"); if (p?.PlaybackStatus?.data !== "Playing") continue;
    const m = p.Metadata?.data || {}, v = (k) => { const x = m[k]?.data; return Array.isArray(x) ? x.join(", ") : x; };
    l.push(G.readTrack({ app: n.slice(23), title: v("xesam:title"), artist: v("xesam:artist"), album: v("xesam:album"), url: v("xesam:url"), id: v("mpris:trackid"), art: v("mpris:artUrl"), len: Number(v("mpris:length") || 0) / 1000, pos: p.Position ? Number(p.Position.data) / 1000 : -1 }));
  }
  return best(l);
}
const best = (l) => l.filter(Boolean).sort((a, b) => !!b.name - !!a.name)[0] || null;

// ---------- macOS ----------
async function macProcs() {
  return (await run("ps", ["-xo", "pid=,lstart=,comm="], { env: { ...process.env, LC_ALL: "C" } })).split("\n").map((l) => l.match(/^\s*(\d+)\s+(\w{3} \w{3}\s+\d+ [\d:]{8} \d{4})\s+(.+)$/)).filter(Boolean).map((m) => ({ pid: Number(m[1]), start: Date.parse(m[2]), exe: m[3], cmd: "" }));
}
async function macTrack(procs) {
  const l = [];
  for (const [app, exe] of [["Spotify", "/Spotify.app/"], ["Music", "/Music.app/"]]) if (procs.some((p) => p.exe.includes(exe))) {
    const s = (await run("osascript", ["-e", `tell application "${app}"\nif player state is playing then return name of current track & linefeed & artist of current track & linefeed & album of current track & linefeed & (duration of current track as text) & linefeed & (player position as text)${app === "Spotify" ? " & linefeed & (id of current track)" : ""}\nend tell`])).split("\n"), n = (x) => Number(String(x || "").replace(",", "."));
    if (s[0]) l.push(G.readTrack({ app, title: s[0], artist: s[1], album: s[2], len: app === "Spotify" ? n(s[3]) : n(s[3]) * 1000, pos: n(s[4]) * 1000, id: s[5] || "" }));
  }
  return best(l);
}

// ---------- Windows ----------
function startWin() {
  const file = path.join(__dirname, "activity-win.ps1").replace("app.asar" + path.sep, "app.asar.unpacked" + path.sep);
  const p = (ps = spawn("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", file, "-Parent", String(process.pid)], { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }));
  let rest = ""; p.stdout.setEncoding("utf8");
  p.stdout.on("data", (d) => { const l = (rest + d).split("\n"); rest = l.pop(); for (const s of l) try { fromWin(JSON.parse(s)).catch((e) => console.error("activity:", e.message)); } catch (e) { console.error("activity:", e.message); } });
  p.on("error", (e) => console.error("activity:", e.message)); p.on("close", () => { if (ps === p) ps = null; });
}
// Protected games (Roblox, anything with a kernel anti-cheat) don't say when they started: then it is when we first saw them.
let game = null, seen = new Map();
const started = (l) => { const old = seen; seen = new Map(); return l.map((q) => { const start = q.start || old.get(q.pid) || Date.now(); seen.set(q.pid, start); return { ...q, start }; }); };
const withPlace = async (g) => { if (g?.name === "Roblox") { const d = await roblox.playing().catch(() => ""); if (d) return { ...g, detail: d }; } return g; };
async function fromWin(x) {
  if (!timer) return; const p = prefs();
  if (x.steam && x.steam !== steamPath) { steamPath = x.steam; db = null; }
  if (x.procs) { const g = p.games ? await withPlace(G.findGame(started([].concat(x.procs)), games(), Number(x.front) || 0)) : null; if (!timer) return; game = prefs().games ? g : null; }
  report(game, p.music ? best([].concat(x.media || []).map(G.readTrack)) : null);
}

// ---------- the answer ----------
// A track without a position (some browsers) counts from when we first saw it.
function report(g, t) {
  const at = Date.now(), key = t && [t.name, t.detail, t.by].join("\n");
  if (!t) track = null; else { const start = t.pos >= 0 ? at - t.pos : track && track.key === key ? track.start : at; if (!track || track.key !== key || Math.abs(track.start - start) > 4000) track = { key, start, t }; }
  now = [...(g ? [{ type: "playing", name: g.name, ...(g.detail && { detail: g.detail }), since: g.since, ...(g.steam && { steam: g.steam }) }] : []), ...(track ? [{ type: "listening", name: track.t.name, detail: track.t.detail, by: track.t.by, since: track.start, ...(track.t.len && track.t.pos >= 0 && { len: track.t.len }), ...(track.t.cover && { cover: track.t.cover }), ...(track.t.track && { track: track.t.track }) }] : [])];
  const s = JSON.stringify(now); if (s !== told) { told = s; ctx.tell(list()); }
}
const list = () => now.map(({ since, ...a }) => ({ ...a, ago: Math.max(0, Date.now() - since) }));
async function tick() {
  if (busy) return; busy = true;
  try {
    const p = prefs();
    if (process.platform === "win32") { if (!ps) startWin(); return; }
    const mac = process.platform === "darwin", procs = (p.games && round++ % 2 === 0) || mac ? (mac ? await macProcs() : linuxProcs()) : null;
    if (!p.games) game = null; else if (procs) game = await withPlace(G.findGame(procs, games()));
    const t = p.music ? (mac ? await macTrack(procs) : await linuxTrack()) : null;
    if (timer) report(game, t);
  } catch (e) { console.error("activity:", e.message); } finally { busy = false; }
}
let wanted = false;
function apply() {
  const p = prefs(), on = wanted && (p.games || p.music);
  if (on && !timer) { timer = setInterval(tick, EVERY); round = 0; void tick(); }
  else if (!on && timer) stop();
  else if (on) { round = 0; void tick(); }
}
function stop() { clearInterval(timer); timer = null; game = null; track = null; now = []; told = ""; if (ps) { const p = ps; ps = null; p.kill(); } ctx?.tell([]); }

// ctx: mine(event) is it our page, win() the window, tell(list) send the page the news.
function setup(c, ipcMain) {
  ctx = c;
  ipcMain.handle("activity", async (e, what, x) => {
    if (!c.mine(e)) return null;
    if (what === "watch") { wanted = x === true; apply(); return wanted ? list() : []; }
    const p = prefs();
    if (what === "set" && x) { for (const k of ["games", "music", "asked"]) if (typeof x[k] === "boolean") p[k] = x[k]; }
    else if (what === "add") {
      const r = await dialog.showOpenDialog(c.win(), { properties: ["openFile"], ...(process.platform === "win32" ? { filters: [{ name: "Program", extensions: ["exe"] }] } : {}) });
      const f = !r.canceled && r.filePaths[0]; if (!f) return p; const exe = G.base(f);
      p.mine = [...p.mine.filter((g) => g.exe !== exe), { exe, name: G.clean(path.basename(f).replace(/\.(exe|app|sh|x86_64|AppImage)$/i, "").replace(/[_-]+/g, " ")).slice(0, 64) || exe }].slice(-50);
    } else if (what === "rename" && x) p.mine = p.mine.map((g) => (g.exe === x.exe ? { ...g, name: G.clean(x.name).slice(0, 64) || g.name } : g));
    else if (what === "drop") p.mine = p.mine.filter((g) => g.exe !== x);
    if (what !== "get") { store.set({ activity: p }); apply(); }
    return p;
  });
}
module.exports = { setup, stop, unwatch: () => { wanted = false; apply(); } };
