// Which program counts as a game and which sound as music (desktop/src/games.js), with made-up programs
// for all three systems, and on Linux the real way of asking: a pretend game and a pretend player on a
// session bus of its own. Needs no server.   node beta/test/activity.mjs
import { spawn, spawnSync } from "child_process";
import { createRequire } from "module";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";
const require = createRequire(import.meta.url), ROOT = path.resolve(import.meta.dirname, "../.."), G = require(ROOT + "/desktop/src/games.js");
let pass = 0, fail = 0; const check = (n, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); ok ? pass++ : fail++; console.log((ok ? "  ok   " : "  FAIL ") + n + (ok ? "" : "  → " + JSON.stringify(got))); };
const tmp = mkdtempSync(path.join(tmpdir(), "dlg-act-"));

if (process.argv[2] !== "bus") {
  const lib = tmp + "/Steam/steamapps"; mkdirSync(lib, { recursive: true });
  const acf = (id, name, dir) => writeFileSync(`${lib}/appmanifest_${id}.acf`, `"AppState"\n{\n\t"appid"\t\t"${id}"\n\t"name"\t\t"${name}"\n\t"installdir"\t\t"${dir}"\n}\n`);
  acf(620, "Portal 2™", "Portal 2"); acf(1493710, "Proton Experimental", "Proton - Experimental"); acf(431960, "Wallpaper Engine", "wallpaper_engine");
  writeFileSync(lib + "/libraryfolders.vdf", `"libraryfolders"\n{\n\t"0"\n\t{\n\t\t"path"\t\t"${tmp}/Steam"\n\t}\n}\n`);
  const steam = G.steamGames([tmp + "/Steam"]), L = lib + "/common/", db = { steam, epic: [{ dir: "d:/epic/alanwake/", name: "Alan Wake" }], mine: [{ exe: "mygame.exe", name: "My Game" }] }, find = (...p) => G.findGame(p.map((x, i) => ({ pid: i, start: 1000 + i, cmd: "", ...x })), db);
  console.log("games");
  check("Steam's list has the game, not Steam's tools", [...steam.byId], [[620, "Portal 2"]]);
  check("Linux: a game started by Steam", find({ exe: "/x/reaper", cmd: "/x/reaper\0SteamLaunch\0AppId=620\0--\0/x/portal2.sh\0" }), { name: "Portal 2", since: 1000, steam: 620 });
  check("Linux: Proton itself is not a game", find({ exe: "/x/reaper", cmd: "/x/reaper\0SteamLaunch\0AppId=1493710\0--\0x\0" }, { exe: L + "Proton - Experimental/files/bin/wineserver", cmd: "" }), null);
  check("by its folder, also through Wine's drive", [find({ exe: L + "Portal 2/portal2.exe" }), find({ exe: "Z:" + (L + "Portal 2/portal2.exe").replace(/\//g, "\\") })].map((x) => x?.name), ["Portal 2", "Portal 2"]);
  check("Wallpaper Engine is not a game", find({ exe: L + "wallpaper_engine/wallpaper32.exe" }), null);
  check("Windows: Epic, a known game, one added by hand", [find({ exe: "D:\\Epic\\AlanWake\\Alan.exe" }), find({ exe: "C:\\Riot Games\\VALORANT\\live\\VALORANT-Win64-Shipping.exe" }), find({ exe: "E:\\stuff\\MyGame.exe" })].map((x) => x?.name), ["Alan Wake", "VALORANT", "My Game"]);
  check("macOS: a Mac game", find({ exe: "/Applications/League of Legends.app/Contents/LoL/Game/LeagueofLegends.app/Contents/MacOS/LeagueofLegends" })?.name, "League of Legends");
  check("Minecraft, but not any Java program", [find({ exe: "java", cmd: "java\0-cp\0x\0net.minecraft.client.main.Main\0" })?.name, find({ exe: "java", cmd: "java\0-jar\0idea.jar\0" })], ["Minecraft", null]);
  check("ordinary programs stay private", find({ exe: "/usr/bin/firefox", cmd: "/usr/bin/firefox\0--private-window\0https://secret.example/VALORANT-Win64-Shipping.exe\0" }, { exe: "C:\\Program Files\\KeePass\\KeePass.exe" }), null);
  check("through Wine", find({ exe: "/usr/bin/wine64", cmd: "/usr/bin/wine64\0/games/osu!.exe\0" })?.name, "osu!");
  check("two games: the later one", find({ exe: L + "Portal 2/portal2", start: 5 }, { exe: "osu!.exe", start: 9 })?.name, "osu!");
  {
    const W = (front, ...p) => G.findGame(p, db, front), rb = { pid: 1, exe: "RobloxPlayerBeta.exe", start: 9e9 }, pubg = { pid: 2, exe: "TslGame.exe", start: 5, win: true };
    check("Roblox left in the background is not being played", [W(2, { ...rb, win: false }, pubg)?.name, W(7, { ...rb, win: false })], ["PUBG: BATTLEGROUNDS", null]);
    check("the game in front wins, and stays when you look elsewhere", [W(2, { ...rb, win: true }, pubg)?.name, W(7, { ...rb, win: true }, pubg)?.name, W(1, { ...rb, win: true }, pubg)?.name], ["PUBG: BATTLEGROUNDS", "PUBG: BATTLEGROUNDS", "Roblox"]);
    const R = require(ROOT + "/desktop/src/roblox.js"), join = "x [FLog::Output] ! Joining game 'ab-1' place 4924922222 at 1.2.3.4\n", load = "x [FLog::GameJoinLoadTime] Report game_join_loadtime: placeid:4924922222, universeid:1686885941, x\n", leave = "x [FLog::Network] Time to disconnect replication data: 1\n";
    check("Roblox: joined, loaded, left", [R.follow(null, join), R.follow(null, join + load), R.follow(null, join + load + leave), R.follow(null, "nothing\n")], [{ place: "4924922222", universe: "" }, { place: "4924922222", universe: "1686885941" }, null, null]);
    mkdirSync(tmp + "/rb"); const f = tmp + "/rb/0.1_Player_ABC_last.log"; writeFileSync(f, join); const a = R.read([tmp + "/rb"]); writeFileSync(f, join + load); const b = R.read([tmp + "/rb"]); writeFileSync(f, join + load + leave);
    check("read from its log as it grows", [a?.universe, b?.universe, R.read([tmp + "/rb"])], ["", "1686885941", null]);
  }
  console.log("music");
  const T = (x) => { const r = G.readTrack({ title: "Song", artist: "Band", len: 0, pos: -1, ...x }); return r && [r.name, r.detail, r.by, ...(r.cover ? [r.cover.length] : [])]; };
  check("Spotify, with its cover", T({ app: "spotify", art: "https://i.scdn.co/image/" + "ab".repeat(20) }), ["Spotify", "Song", "Band", 40]);
  check("Windows' own names", [T({ app: "Spotify.exe" }), T({ app: "SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify" }), T({ app: "AppleInc.AppleMusicWin_nzyj5cx40ttqa!App" })].map((x) => x[0]), ["Spotify", "Spotify", "Apple Music"]);
  check("a browser on a music site", T({ app: "chromium.instance1", url: "https://music.youtube.com/watch?v=1" }), ["YouTube Music", "Song", "Band"]);
  check("a browser without an address: only with an album", [T({ app: "firefox.instance_1_2", album: "LP" }), T({ app: "firefox.instance_1_2" })], [["", "Song", "Band"], null]);
  check("a video in the browser stays private", [T({ app: "chrome", url: "https://www.youtube.com/watch?v=1", album: "x" }), T({ app: "MSEdge", title: "Private video", artist: "Someone" })], [null, null]);
  check("video players stay private", T({ app: "vlc", album: "x" }), null);
  const song = (x) => G.readTrack({ title: "Song", artist: "Band", len: 0, pos: -1, ...x })?.track, id = "4PTG3Z6ehGkBFwjybzWkR8";
  check("the very song, where the player says which", [song({ app: "spotify", url: "https://open.spotify.com/track/" + id }), song({ app: "spotify", id: "/com/spotify/track/" + id }), song({ app: "Spotify", id: "spotify:track:" + id }), song({ app: "firefox.instance1", url: "https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=x" }), song({ app: "Spotify.exe" }), song({ app: "spotify", url: "https://open.spotify.com/episode/" + id })], ["s:" + id, "s:" + id, "s:" + id, "y:dQw4w9WgXcQ", undefined, undefined]);
  {
    const Module = require("module"), load = Module._load, opened = []; let there = true; Module._load = (n, ...a) => (n === "electron" ? { app: { isPackaged: true, getApplicationNameForProtocol: () => (there ? "x" : "") , getVersion: () => "0" }, shell: { openExternal: async (u) => { opened.push(u); } } } : load(n, ...a));
    const K = require(ROOT + "/desktop/src/links.js"); Module._load = load;
    check("only a game's and a song's address become Steam's and Spotify's own", ["https://store.steampowered.com/app/730/CS2/", "https://open.spotify.com/intl-de/track/" + id + "?si=1", "https://open.spotify.com/search/a%20b%22", "https://store.steampowered.com/app/730x", "https://evil.example/app/730", "http://open.spotify.com/track/" + id, "steam://run/730"].map(K.inProgram), ["steam://store/730", "spotify:track:" + id, "spotify:search:a%20b%22", "", "", "", ""]);
    check("a page can't open such an address itself", [K.decide("steam://run/730"), K.decide("spotify:track:" + id)], [{}, {}]);
    await K.openOut("https://store.steampowered.com/app/730"); there = false; await K.openOut("https://store.steampowered.com/app/730"); check("without Steam the browser gets it", opened, ["steam://store/730", "https://store.steampowered.com/app/730"]);
  }
  rmSync(tmp, { recursive: true, force: true });
  if (process.platform === "linux" && !spawnSync("busctl", ["--version"]).error && !spawnSync("dbus-run-session", ["--version"]).error) { const r = spawnSync("dbus-run-session", ["--", process.execPath, import.meta.filename, "bus"], { encoding: "utf8", timeout: 40000 }); process.stdout.write(r.stdout); if (r.status !== 0) { fail++; console.log("  FAIL the real thing on Linux", r.stderr.slice(-600)); } else pass += Number(r.stdout.match(/(\d+) passed/)?.[1] || 0); }
} else {
  // Our own bus, our own home: nothing of the person at this computer is read.
  console.log("the real thing on Linux");
  const home = tmp, lib = home + "/.local/share/Steam/steamapps"; mkdirSync(lib, { recursive: true }); process.env.HOME = home;
  writeFileSync(lib + "/appmanifest_620.acf", `"AppState"\n{\n"appid" "620"\n"name" "Portal 2"\n"installdir" "Portal 2"\n}`);
  writeFileSync(tmp + "/player.py", `
import gi,sys
from gi.repository import Gio,GLib
X='<node><interface name="org.mpris.MediaPlayer2.Player"><property name="PlaybackStatus" type="s" access="read"/><property name="Metadata" type="a{sv}" access="read"/><property name="Position" type="x" access="read"/></interface></node>'
def get(c,s,p,i,n):
    V=GLib.Variant
    return {'PlaybackStatus':V('s','Playing'),'Position':V('x',61000000),'Metadata':V('a{sv}',{'xesam:title':V('s','Песня «Ünï»'),'xesam:artist':V('as',['One','Two']),'xesam:album':V('s','LP'),'mpris:length':V('x',200000000),'mpris:artUrl':V('s','https://i.scdn.co/image/'+'ab'*20)})}[n]
def on(c,n): c.register_object('/org/mpris/MediaPlayer2',Gio.DBusNodeInfo.new_for_xml(X).interfaces[0],None,get,None)
Gio.bus_own_name(Gio.BusType.SESSION,'org.mpris.MediaPlayer2.spotify',0,on,lambda c,n:print('ready',flush=True),None)
GLib.MainLoop().run()`);
  const kids = [spawn("python3", [tmp + "/player.py"], { stdio: ["ignore", "pipe", "inherit"] })];
  // The pretend game's arguments must read like Steam's: [reaper, SteamLaunch, AppId=620, --].
  kids.push(spawn("python3", ["-c", "import os;os.execv('/usr/bin/python3',['/x/reaper','-c','import time;time.sleep(30)','SteamLaunch','AppId=620','--'])"], { stdio: "ignore" }));
  await new Promise((r) => kids[0].stdout.once("data", r)); await new Promise((r) => setTimeout(r, 400));
  const Module = require("module"), load = Module._load; let saved = { activity: { games: true, music: true, asked: true, mine: [] } };
  Module._load = (n, ...a) => (n === "electron" ? { dialog: {} } : n === "./store" ? { all: () => saved, set: (x) => Object.assign(saved, x) } : load(n, ...a));
  const A = require(ROOT + "/desktop/src/activity.js"), told = []; let handler; A.setup({ mine: (e) => e === 1, win: () => null, tell: (l) => told.push(l) }, { handle: (_c, f) => (handler = f) });
  const wait = async (f) => { for (let i = 0; i < 60; i++) { if (f()) return true; await new Promise((r) => setTimeout(r, 100)); } return false; };
  check("a stranger's page gets nothing", await handler(2, "watch", true), null);
  await handler(1, "watch", true); await wait(() => told.length); const l = told.at(-1) || [], g = l[0] || {}, m = l[1] || {};
  check("the game, with its Steam number and a sane start", [g.type, g.name, g.steam, g.ago >= 0 && g.ago < 20000], ["playing", "Portal 2", 620, true]);
  check("the song, artists, cover, length and place", [m.name, m.detail, m.by, m.len, m.cover?.length, Math.abs(m.ago - 61000) < 3000], ["Spotify", "Песня «Ünï»", "One, Two", 200000, 40, true]);
  await handler(1, "set", { games: false, music: false }); check("switched off, it clears at once", told.at(-1), []);
  for (const k of kids) k.kill(); rmSync(tmp, { recursive: true, force: true });
}
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
