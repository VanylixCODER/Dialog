"use strict";
// Which running program is a game, and what the game is called. No Electron in here: the rules are
// tested with made-up lists for all three systems (beta/test/activity.mjs).
//
// Known games come from the shops' own files (Steam, Epic, GOG), a short list of games that have no
// shop file, and whatever the person added by hand. Everything else is nobody's business.
const fs = require("fs");
const os = require("os");
const path = require("path");

// Program → name, for games with a launcher of their own.
const KNOWN = {
  "valorant-win64-shipping.exe": "VALORANT", "league of legends.exe": "League of Legends", "leagueoflegends": "League of Legends", "robloxplayerbeta.exe": "Roblox", "robloxplayer": "Roblox", "sober": "Roblox",
  "minecraft.windows.exe": "Minecraft", "minecraftlauncher.exe": "", "fortniteclient-win64-shipping.exe": "Fortnite", "genshinimpact.exe": "Genshin Impact", "yuanshen.exe": "Genshin Impact", "starrail.exe": "Honkai: Star Rail", "zenlesszonezero.exe": "Zenless Zone Zero", "client-win64-shipping.exe": "Wuthering Waves",
  "overwatch.exe": "Overwatch 2", "wow.exe": "World of Warcraft", "wowclassic.exe": "World of Warcraft Classic", "diablo iv.exe": "Diablo IV", "hearthstone.exe": "Hearthstone", "sc2_x64.exe": "StarCraft II", "heroesofthestorm_x64.exe": "Heroes of the Storm",
  "escapefromtarkov.exe": "Escape from Tarkov", "osu!.exe": "osu!", "osu!": "osu!", "gta5.exe": "Grand Theft Auto V", "gta5_enhanced.exe": "Grand Theft Auto V", "rdr2.exe": "Red Dead Redemption 2", "fivem.exe": "FiveM", "cod.exe": "Call of Duty", "r5apex.exe": "Apex Legends", "r5apex_dx12.exe": "Apex Legends",
  "cs2.exe": "Counter-Strike 2", "cs2": "Counter-Strike 2", "dota2.exe": "Dota 2", "dota2": "Dota 2", "rocketleague.exe": "Rocket League", "worldoftanks.exe": "World of Tanks", "worldofwarships64.exe": "World of Warships", "aces.exe": "War Thunder", "aces": "War Thunder", "tslgame.exe": "PUBG: BATTLEGROUNDS",
  "gta_sa.exe": "Grand Theft Auto: San Andreas", "samp.exe": "San Andreas Multiplayer", "hl2.exe": "", "javaw.exe": "", "geometrydash.exe": "Geometry Dash", "among us.exe": "Among Us", "terraria.exe": "Terraria", "stardew valley.exe": "Stardew Valley", "stardewvalley": "Stardew Valley", "factorio": "Factorio", "factorio.exe": "Factorio", "supertuxkart": "SuperTuxKart", "0ad": "0 A.D.", "xonotic-glx": "Xonotic", "xonotic-sdl": "Xonotic", "luanti": "Luanti", "minetest": "Luanti"
};
const MINECRAFT = /net\.minecraft|net\.fabricmc|cpw\.mods|org\.prismlauncher\.EntryPoint|org\.multimc\.EntryPoint|--gameDir/;
// Programs that start another one: only for these does the rest of the command line count.
const RUNNER = /^(wine(64)?(-preloader|-staging)?|gamescope|gamemoderun|mangohud|umu-run)$/;
// Things Steam installs next to games.
const TOOL = /^(proton\b|steam linux runtime|steamworks common|steamvr|steam controller|wallpaper engine|soundpad|lossless scaling|openvr|spacewar)/i, TOOL_IDS = new Set([228980, 431960, 250820, 993090, 480, 1070560, 1391110, 1628350]);
const read = (f) => { try { return fs.readFileSync(f, "utf8"); } catch { return ""; } }, ls = (d) => { try { return fs.readdirSync(d); } catch { return []; } };
const base = (p) => String(p || "").split(/[\\/]/).pop().toLowerCase(), norm = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+/g, "/").toLowerCase();
const clean = (n) => String(n || "").replace(/[™®©]/g, "").replace(/\s+/g, " ").trim();

function steamRoots(extra = [], home = os.homedir()) {
  if (process.platform === "win32") return [...extra, "C:\\Program Files (x86)\\Steam"];
  if (process.platform === "darwin") return [home + "/Library/Application Support/Steam"];
  return [home + "/.local/share/Steam", home + "/.steam/steam", home + "/.var/app/com.valvesoftware.Steam/.local/share/Steam", home + "/snap/steam/common/.local/share/Steam"];
}
// → { byId: Map(id → name), dirs: [{ dir, id, name }] }
function steamGames(roots) {
  const libs = new Set(), byId = new Map(), dirs = [];
  for (const r of roots) { if (fs.existsSync(path.join(r, "steamapps"))) libs.add(r); for (const m of read(path.join(r, "steamapps", "libraryfolders.vdf")).matchAll(/"path"\s+"([^"]+)"/g)) libs.add(m[1].replace(/\\\\/g, "\\")); }
  for (const l of libs) for (const f of ls(path.join(l, "steamapps"))) {
    if (!/^appmanifest_\d+\.acf$/.test(f)) continue;
    const s = read(path.join(l, "steamapps", f)), get = (k) => (s.match(new RegExp(`"${k}"\\s+"([^"]*)"`, "i")) || [])[1] || "", id = Number(get("appid")), name = clean(get("name"));
    if (!id || !name || TOOL.test(name) || TOOL_IDS.has(id)) continue;
    byId.set(id, name); if (get("installdir")) dirs.push({ dir: norm(path.join(l, "steamapps", "common", get("installdir"))) + "/", id, name });
  }
  return { byId, dirs };
}
function epicGames(dir = path.join(process.env.ProgramData || "C:\\ProgramData", "Epic", "EpicGamesLauncher", "Data", "Manifests")) {
  const out = [];
  for (const f of ls(dir)) if (f.endsWith(".item")) try { const x = JSON.parse(read(path.join(dir, f))); if (x.InstallLocation && x.DisplayName && (x.AppCategories || ["games"]).includes("games")) out.push({ dir: norm(x.InstallLocation) + "/", name: clean(x.DisplayName) }); } catch { /* half written */ }
  return out;
}
// GOG leaves goggame-<id>.info beside the game.
const gog = new Map();
function gogName(exe) {
  const d = path.dirname(exe); if (!gog.has(d)) { let n = ""; for (const f of ls(d)) if (/^goggame-\d+\.info$/.test(f)) try { const x = JSON.parse(read(path.join(d, f))); if (!n || x.gameId === x.rootGameId) n = clean(x.name); } catch { /* not ours */ } gog.set(d, n); }
  return gog.get(d);
}

// procs: [{ pid, exe, cmd, start }] (start in ms), db: { steam, epic, mine: [{ exe, name }] }.
// Windows also tells p.win (has a window) and which program is in front. The game in front wins, then the one that was in
// front last, then one with a window, then the one started last. → { name, steam?, since } or null
// Some games stay as a hidden program after they are closed (Roblox does): without a window they don't count.
const LINGERS = new Set(["Roblox"]);
let last = "";
function findGame(procs, db, front = 0) {
  const hits = new Map(); const mine = new Map((db.mine || []).map((g) => [base(g.exe), g.name]));
  const take = (p, name, steam) => { if (!name) return; const h = hits.get(name) || { name, since: p.start }; h.since = Math.min(h.since, p.start); if (steam) h.steam ||= steam; h.win ||= p.win !== false; h.front ||= !!front && p.pid === front; hits.set(name, h); };
  for (const p of procs) {
    const cmd = p.cmd || "", args = cmd.split("\0"), files = [p.exe, ...(RUNNER.test(base(p.exe)) ? args.slice(1, 6) : [])].filter(Boolean);
    const launch = cmd.match(/SteamLaunch\0AppId=(\d+)\0/); if (launch) { const id = Number(launch[1]); if (db.steam.byId.has(id)) take(p, db.steam.byId.get(id), id); continue; }
    const wrap = cmd.match(/^lutris-wrapper: ([^\0]+)/); if (wrap) { take(p, clean(wrap[1])); continue; }
    if (files.some((f) => /^javaw?(\.exe)?$/.test(base(f))) && MINECRAFT.test(cmd)) { take(p, "Minecraft"); continue; }
    for (const f of files) {
      const n = norm(f).replace(/^z:/, ""), b = base(f);
      if (mine.has(b)) { take(p, mine.get(b)); break; }
      const s = db.steam.dirs.find((d) => n.startsWith(d.dir)); if (s) { take(p, s.name, s.id); break; }
      const e = (db.epic || []).find((d) => n.startsWith(d.dir)); if (e) { take(p, e.name); break; }
      if (KNOWN[b]) { take(p, KNOWN[b]); break; }
      const g = p.exe === f && process.platform === "win32" ? gogName(f) : ""; if (g) { take(p, g); break; }
    }
  }
  const rank = (h) => (h.front ? 4 : 0) + (h.name === last ? 2 : 0) + (h.win ? 1 : 0), l = [...hits.values()].filter((h) => h.win || !LINGERS.has(h.name)).sort((a, b) => rank(b) - rank(a) || b.since - a.since), h = l[0];
  if (!h) { last = ""; return null; } if (h.front) last = h.name; else if (!l.some((x) => x.name === last)) last = "";
  return { name: h.name, since: h.since, ...(h.steam && { steam: h.steam }) };
}

// ---------- music ----------
const PLAYERS = [[/spotify/i, "Spotify"], [/youtube.?music|ytmdesktop|ytmusic|pear.?desktop/i, "YouTube Music"], [/tidal/i, "TIDAL"], [/deezer/i, "Deezer"], [/apple.?music|cider|^com\.apple\.music|^music$/i, "Apple Music"], [/yandex.?music|яндекс.?музыка/i, "Yandex Music"], [/soundcloud/i, "SoundCloud"],
  [/foobar2000/i, "foobar2000"], [/aimp/i, "AIMP"], [/musicbee/i, "MusicBee"], [/winamp/i, "Winamp"], [/strawberry/i, "Strawberry"], [/elisa/i, "Elisa"], [/rhythmbox/i, "Rhythmbox"], [/amarok/i, "Amarok"], [/audacious/i, "Audacious"], [/clementine/i, "Clementine"], [/lollypop/i, "Lollypop"], [/quodlibet/i, "Quod Libet"], [/deadbeef/i, "DeaDBeeF"], [/gnome\.music/i, "GNOME Music"], [/zunemusic/i, "Media Player"]];
const BROWSER = /firefox|librewolf|zen|waterfox|chrom|brave|edge|opera|vivaldi|plasma-browser|arc|308046b0af4a39cb|yandex\.?browser/i, SITES = [[/^https:\/\/music\.youtube\.com\//, "YouTube Music"], [/^https:\/\/open\.spotify\.com\//, "Spotify"], [/^https:\/\/(www\.|m\.)?soundcloud\.com\//, "SoundCloud"], [/^https:\/\/music\.yandex\.\w+\//, "Yandex Music"], [/^https:\/\/(www\.)?deezer\.com\//, "Deezer"], [/^https:\/\/(listen\.)?tidal\.com\//, "TIDAL"], [/^https:\/\/music\.apple\.com\//, "Apple Music"]];
// t: { app, title, artist, album, url, art, pos, len } (ms) → what friends see, or null.
// A browser plays everything there is. Only music is passed on from one: a page on a music site, or
// something with both an artist and an album. A plain video has no album, so its title stays here.
function readTrack(t) {
  if (!t || !t.title) return null;
  let on = (PLAYERS.find(([r]) => r.test(t.app)) || [])[1];
  if (!on) { if (!BROWSER.test(t.app)) return null; on = (SITES.find(([r]) => r.test(t.url || "")) || [])[1] || ""; if (!on && (t.url || !(t.artist && t.album))) return null; }
  const cover = (String(t.art || "").match(/^https:\/\/i\.scdn\.co\/image\/([0-9a-f]{32,64})$/) || [])[1];
  // The very song, where the player says which one it is (Spotify, YouTube Music): friends can open it.
  const song = String(t.url || "") + "\n" + String(t.id || ""), track = on === "Spotify" ? (song.match(/(?:open\.spotify\.com\/(?:intl-\w+\/)?track\/|spotify[:/]track[:/])([A-Za-z0-9]{22})\b/) || [])[1] : on === "YouTube Music" ? (song.match(/^https:\/\/(?:music|www)\.youtube\.com\/watch\?(?:[^\n]*&)?v=([\w-]{11})(?![\w-])/) || [])[1] : "";
  return { type: "listening", name: on, detail: clean(t.title), by: clean(t.artist).replace(/ - Topic$/, ""), len: t.len > 0 ? t.len : 0, pos: t.pos >= 0 ? t.pos : -1, ...(cover && { cover }), ...(track && { track: (on === "Spotify" ? "s:" : "y:") + track }) };
}
module.exports = { findGame, readTrack, steamRoots, steamGames, epicGames, base, clean };
