"use strict";
// Which Roblox experience is open. Roblox writes it into its own log while it runs: joining says the number
// of the experience, leaving says so too. The name for the number comes from Roblox's public list of games
// (no account, no cookies). Nothing is asked while Roblox isn't running or games aren't shared.
const fs = require("fs");
const os = require("os");
const path = require("path");

const dirs = (home = os.homedir()) => (process.platform === "win32" ? [path.join(process.env.LOCALAPPDATA || home + "\\AppData\\Local", "Roblox", "logs")]
  : process.platform === "darwin" ? [home + "/Library/Logs/Roblox"] : [home + "/.var/app/org.vinegarhq.Sober/data/sober/sober_logs"]);
const LINE = /! Joining game '[^']*' place (\d+)|[Uu]niverse[Ii]d:\s*(\d+)|(Time to disconnect replication data|leaveUGCGameInternal|Client:Disconnect)/g;
// Goes on from `at` ({ place, universe } or null) through the next piece of the log.
function follow(at, text) {
  for (const m of text.matchAll(LINE)) if (m[1]) at = { place: m[1], universe: "" }; else if (m[2]) at = { place: at?.place || "", universe: m[2] }; else at = null;
  return at;
}
let file = "", pos = 0, at = null, rest = "";
function read(where = dirs()) {
  let best = "", t = 0;
  for (const d of where) { let l = []; try { l = fs.readdirSync(d); } catch { continue; } for (const n of l) if (/_Player_.*\.log$/i.test(n) || n === "latest.log" || /RobloxPlayer.*\.log$/i.test(n)) try { const s = fs.statSync(path.join(d, n)); if (s.mtimeMs > t) { t = s.mtimeMs; best = path.join(d, n); } } catch { /* gone */ } }
  if (!best) return null;
  let fd; try {
    fd = fs.openSync(best, "r"); const size = fs.fstatSync(fd).size;
    if (best !== file || size < pos) { file = best; pos = 0; at = null; rest = ""; }
    // A long evening writes many megabytes: only what is new is read, and at most the last 16 MB of it.
    if (size - pos > 16e6) pos = size - 16e6;
    const buf = Buffer.alloc(1 << 20); while (pos < size) { const n = fs.readSync(fd, buf, 0, buf.length, pos); if (!n) break; pos += n; const s = rest + buf.toString("latin1", 0, n), cut = s.lastIndexOf("\n") + 1; at = follow(at, s.slice(0, cut)); rest = s.slice(cut).slice(-4000); }
  } catch { return null; } finally { if (fd !== undefined) fs.closeSync(fd); }
  return at;
}
const names = new Map(), json = async (url) => { const r = await fetch(url, { signal: AbortSignal.timeout(6000), credentials: "omit" }); if (!r.ok) throw new Error(String(r.status)); return r.json(); };
// → the experience's name, or "" (in the menu, or the name can't be found out right now)
async function playing(where) {
  const g = read(where); if (!g) return ""; const key = g.universe || "p" + g.place, had = names.get(key);
  if (had && (had.name || Date.now() - had.t < 60000)) return had.name;
  let name = ""; try {
    const u = g.universe || String((await json(`https://apis.roblox.com/universes/v1/places/${g.place}/universe`)).universeId || "");
    if (/^\d+$/.test(u)) name = String((await json("https://games.roblox.com/v1/games?universeIds=" + u)).data?.[0]?.name || "").replace(/\s+/g, " ").trim().slice(0, 96);
  } catch { /* tried again in a minute */ }
  names.set(key, { name, t: Date.now() }); if (names.size > 100) names.delete(names.keys().next().value); return name;
}
module.exports = { playing, follow, read };
