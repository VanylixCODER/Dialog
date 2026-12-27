// The desktop app's files and torrents, in the real app (Electron) against a local server on a throwaway database.
//   BASE_URL=https://localhost:3999 node beta/test/desktop.mjs [folder for screenshots]
//   PART=look|files runs one half: side by side they take half the time
//   APP=desktop/dist/linux-unpacked/dialog-desktop.bin tests a packaged one
import { _electron, chromium } from "playwright";
import { createHash, randomBytes } from "crypto";
import { spawn } from "child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0"; process.removeAllListeners("warning"); process.on("warning", () => {});
const BASE = process.env.BASE_URL || "https://localhost:3999", OUT = process.argv[2], ROOT = path.resolve(import.meta.dirname, "../.."), D = ROOT + "/desktop", APP = process.env.APP;
if (!/localhost|127\.0\.0\.1/.test(BASE)) { console.error("Refusing to run against", BASE); process.exit(2); }
const run = Date.now().toString(36).slice(-5), ip = "10." + process.pid % 250 + ".77." + (Date.now() & 255); let pass = 0, fail = 0;
const check = (n, ok, i) => { ok ? pass++ : fail++; console.log((ok ? "  ok   " : "  FAIL ") + n + (ok || i === undefined ? "" : "  → " + JSON.stringify(i)?.slice(0, 500))); };
const step = async (n, f) => { try { const r = await f(); check(n, r === undefined || r === true, r); } catch (e) { check(n, false, String(e.message).split("\n").slice(0, 4).join(" ")); } };
const reg = async (tag, name) => { const login = "u_" + run + tag, r = await (await fetch(BASE + "/api/register", { method: "POST", headers: { "Content-Type": "application/json", "X-Forwarded-For": ip }, body: JSON.stringify({ login, name, password: "secret12", email: login + "@example.invalid" }) })).json(); return { login, name, token: r.token, api: async (p, b) => (await fetch(BASE + p, { method: b ? "POST" : "GET", headers: { Authorization: "Bearer " + r.token, "Content-Type": "application/json" }, body: b && JSON.stringify(b) })).json() }; };
const A = await reg("a", "Anna Fox"), B = await reg("b", "Boris"); await A.api("/api/friend", { target: B.login, action: "request" }); await B.api("/api/friend", { target: A.login, action: "accept" });
const tmp = mkdtempSync(tmpdir() + "/dlg-desk-"), dl = tmp + "/My downloads", data = tmp + "/data", sum = (b) => createHash("sha256").update(b).digest("hex"); mkdirSync(dl); mkdirSync(data); writeFileSync(data + "/shell.json", JSON.stringify({ folder: dl, tray: false, ...(process.env.PART === "files" && { activity: { asked: true } }) }));

// A small swarm on this computer: a tracker and one person with the files.
const film = randomBytes(30e6), note = Buffer.from("hello from the torrent"); mkdirSync(tmp + "/seed/Holiday/notes", { recursive: true }); writeFileSync(tmp + "/seed/Holiday/film.bin", film); writeFileSync(tmp + "/seed/Holiday/notes/readme.txt", note);
const { default: WebTorrent } = await import(D + "/node_modules/webtorrent/index.js"), { Server } = await import(D + "/node_modules/bittorrent-tracker/index.js");
const tr = new Server({ udp: false, ws: false, stats: false }); await new Promise((r) => tr.listen(0, "127.0.0.1", r)); const quiet = { dht: false, lsd: false, utp: false, natUpnp: false, natPmp: false }, announce = [`http://127.0.0.1:${tr.http.address().port}/announce`];
const seeder = new WebTorrent(quiet), seed = await new Promise((r) => seeder.seed(tmp + "/seed/Holiday", { announce }, r)); writeFileSync(tmp + "/holiday.torrent", seed.torrentFile);

// A home of its own with one Steam game, and a busctl that knows nothing: what the person at this
// computer listens to is not looked at.
mkdirSync(tmp + "/bin"); writeFileSync(tmp + "/bin/busctl", "#!/bin/sh\nexit 1\n", { mode: 0o755 });
mkdirSync(tmp + "/home/.local/share/Steam/steamapps", { recursive: true }); writeFileSync(tmp + "/home/.local/share/Steam/steamapps/appmanifest_620.acf", '"AppState"\n{\n"appid" "620"\n"name" "Portal 2"\n"installdir" "Portal 2"\n}');
// PART=look or PART=files runs one half; without it, everything.
const part = (n) => !process.env.PART || process.env.PART === n;
const start = async () => {
  const app = await _electron.launch({ executablePath: APP || D + "/node_modules/electron/dist/electron", args: [...(APP ? ["--ignore-certificate-errors"] : [D, "--dev"]), "--user-data-dir=" + data, "--no-sandbox", "--ozone-platform=headless"], env: { ...process.env, DIALOG_URL: BASE, ELECTRON_RUN_AS_NODE: undefined, HOME: tmp + "/home", PATH: tmp + "/bin:" + process.env.PATH }, timeout: 30000 });
  let p; for (let i = 0; i < 100 && !p; i++) { p = app.windows().find((w) => w.url().startsWith(BASE)); if (!p) await new Promise((r) => setTimeout(r, 200)); } p.setDefaultTimeout(12000); return { app, p };
};
let { app, p } = await start(); const via = (url, range) => app.evaluate(async ({ net }, [u, r]) => { const x = await net.fetch(u, { headers: r ? { Range: r } : {} }); return [x.status, Buffer.from(await x.arrayBuffer()).toString("base64")]; }, [url, range]);
const shot = (n) => OUT && p.screenshot({ path: `${OUT}/${n}.png` });
const br = await chromium.launch({ executablePath: process.env.CHROMIUM || "/usr/bin/chromium" }), ctx = await br.newContext({ ignoreHTTPSErrors: true }); await ctx.addCookies([{ name: "dlg_sess_" + B.login, value: B.token, url: BASE }, { name: "dlg_active", value: B.login, url: BASE }]); const b = await ctx.newPage(); b.setDefaultTimeout(12000); await b.goto(BASE + "/app/dm/" + A.login); await b.locator(".composer textarea").waitFor();
await step("signs in", async () => { await p.waitForURL(/\/app\/login|\/login/); await p.fill('input[name="login"]', A.login); await p.fill('input[name="password"]', "secret12"); await p.click("form .btn.primary"); await p.locator(".dock:visible").first().waitFor(); });
if (part("look")) {
if (process.platform === "linux") await step("a running game reaches the friend's screen, once allowed, and leaves it when closed", async () => {
  const game = spawn("python3", ["-c", "import os,sys;os.execv(sys.executable,['/x/reaper','-c','import time;time.sleep(90)','SteamLaunch','AppId=620','--'])"], { stdio: "ignore" }), line = b.locator(".chat-who .act-line");
  try { await p.locator(".act-ask").waitFor({ timeout: 15000 }); if (await line.count()) return "shown before the answer"; await p.locator(".act-ask .btn.primary").click(); await line.waitFor({ timeout: 15000 }); if ((await line.innerText()) !== "Playing Portal 2") return line.innerText(); } finally { game.kill(); }
  await line.waitFor({ state: "detached", timeout: 20000 }); });
await step("the 2003 theme: a blue frame around the window, its own buttons; other themes have none", async () => {
  const at = () => app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find((x) => x.contentView.children.length); return [w.isMaximized(), w.contentView.children.at(-1).getBounds().x]; }), bar = app.windows().find((w) => w.url().includes("titlebar")), wear = async (k) => { await p.evaluate((x) => localStorage.setItem("dialog_theme", x), k); await p.reload(); await p.locator(".dock:visible").first().waitFor(); await bar.waitForFunction((x) => document.body.classList.contains("xp") === (x === "aero"), k); await p.waitForTimeout(300); return at(); };
  const xp = await wear("aero"); if (OUT) await bar.screenshot({ path: OUT + "/xp-window.png" }); await bar.evaluate(() => document.getElementById("max").click()); await p.waitForTimeout(400); const big = await at(); await bar.evaluate(() => document.getElementById("max").click()); await p.waitForTimeout(300); const plain = await wear("matrix"); return (xp[1] === 4 && plain[1] === 0 && (!big[0] || big[1] === 0)) || { xp, big, plain }; });
await step("the check for updates opens inside the app", async () => { await p.goto(BASE + "/app/settings/general"); await p.locator(".btn", { hasText: "Check for updates" }).click(); await p.locator(".upd-desk").waitFor(); await p.keyboard.press("Escape"); });
}
if (part("files")) {
const give = async (q, file) => { await q.locator('.composer input[type=file]:not([accept])').setInputFiles(file); await q.locator(".tray-big").waitFor(); await q.locator(".ib.send").click(); await q.locator(".big-warn .primary").click(); };
const big = randomBytes(80 * 1048576 + 5); writeFileSync(tmp + "/clip.mp4", big);
await step("a big file lands in the folder as a real file, half-done ones are marked", async () => {
  await give(b, tmp + "/clip.mp4"); await p.goto(BASE + "/app/dm/" + B.login); await p.locator(".doc.share[data-state=new]").waitFor({ timeout: 20000 }); await p.locator(".doc.share .doc-ic").click(); await p.locator(".doc.share[data-state=done]").waitFor({ timeout: 30000 });
  return existsSync(dl + "/clip.mp4") && !existsSync(dl + "/clip.mp4.part") && sum(readFileSync(dl + "/clip.mp4")) === sum(big); });
await step("the page can stream it, from any place, and nothing else", async () => { const id = await p.evaluate(async () => { const l = await dialogDesktop.files.create({ name: "../../evil.exe", size: 10 }); const u = await dialogDesktop.files.url(l); return [u, l]; }); id[0] = await via(id[0]); await p.evaluate((t) => dialogDesktop.files.remove(t), id[1]);
  const token = JSON.parse(readFileSync(data + "/files.json", "utf8")), k = Object.keys(token).find((t) => token[t].path.endsWith("clip.mp4")), r = await via(await p.evaluate((t) => dialogDesktop.files.url(t), k), "bytes=1000-1999"); if (id[0][0] !== 404 || r[0] !== 206 || !Buffer.from(r[1], "base64").equals(big.subarray(1000, 2000))) return [id[0][0], r[0]];
  // Two seconds of a tone, played by the page itself.
  const wav = Buffer.alloc(44 + 32000); wav.write("RIFF"); wav.writeUInt32LE(32036, 4); wav.write("WAVEfmt ", 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(32000, 40);
  const secs = await p.evaluate(async (b64) => { const b = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)), f = dialogDesktop.files, t = await f.create({ name: "tone.wav", size: b.length }); await f.open(t); await f.write(t, 0, b.buffer); await f.done(t); const a = new Audio(await f.url(t)); const d = await new Promise((ok) => { a.onloadedmetadata = () => ok(a.duration); a.onerror = () => ok("error " + a.error.message); }); await f.remove(t); return d; }, wav.toString("base64")); return secs === 2 ? true : secs; });
await step("a name can't leave the folder", async () => { const t = await p.evaluate(async () => { const t = await dialogDesktop.files.create({ name: "../../..\\evil:.txt", size: 3 }); await dialogDesktop.files.open(t); await dialogDesktop.files.write(t, 0, new Uint8Array([1, 2, 3]).buffer); await dialogDesktop.files.done(t); return t; }); await new Promise((r) => setTimeout(r, 700)); const at = JSON.parse(readFileSync(data + "/files.json", "utf8"))[t].path; return path.dirname(at) === dl && existsSync(at) ? true : at; });
await step("a big file sent from here stays readable after a restart", async () => {
  writeFileSync(tmp + "/mine.bin", big); await give(p, tmp + "/mine.bin"); await p.locator(".mine .doc.share[data-state=on]").last().waitFor({ timeout: 20000 }); await new Promise((r) => setTimeout(r, 800)); await app.close(); ({ app, p } = await start()); await p.locator(".dock:visible").first().waitFor({ timeout: 25000 });
  await b.locator(".msg:not(.mine) .doc.share .doc-ic").last().click(); await b.locator(".msg:not(.mine) .doc.share[data-state=done]").last().waitFor({ timeout: 30000 }); });
await step("a .torrent sent in a chat opens with one press; the list of files, the folder", async () => {
  await b.locator('.composer input[type=file]:not([accept])').setInputFiles(tmp + "/holiday.torrent"); await b.locator(".tray-it").waitFor(); await b.keyboard.press("Enter"); await p.goto(BASE + "/app/dm/" + B.login);
  await p.getByRole("button", { name: "Download with Dialog" }).click(); await p.locator(".tor-list li").nth(1).waitFor(); await shot("torrent-add"); const s = await p.locator(".tor-add").innerText(); return /Holiday/.test(s) && /My downloads/.test(s) && /film\.bin/.test(s) ? true : s; });
await step("it downloads, byte for byte, and seeds", async () => { await p.locator(".tor-add .primary").click(); await p.locator(".dl-row", { hasText: "Seeding" }).waitFor({ timeout: 40000 }); await shot("torrent-done"); return sum(readFileSync(dl + "/Holiday/film.bin")) === sum(film) && readFileSync(dl + "/Holiday/notes/readme.txt").equals(note); });
await step("a file from the torrent goes into a chat", async () => {
  const row = p.locator(".dl-row", { hasText: "Holiday" }); await row.locator(".ib").last().click(); await p.locator(".menu button", { hasText: "Send to a chat" }).click(); await p.locator(".menu button", { hasText: "film.bin" }).click(); await p.locator(".dlg-forward .person").first().click(); await b.locator(".doc", { hasText: "film.bin" }).waitFor({ timeout: 20000 });
  const got = await b.evaluate(async () => { const d = [...document.querySelectorAll(".doc")].find((x) => x.textContent.includes("film.bin")), r = await fetch(d.querySelector("a").href); return [...new Uint8Array(await crypto.subtle.digest("SHA-256", await r.arrayBuffer()))].map((x) => x.toString(16).padStart(2, "0")).join(""); }); await p.keyboard.press("Escape"); return got === sum(film) ? true : got; });
await step("a magnet link works too; paused torrents stay paused after a restart", async () => {
  const row = () => p.locator(".dl-row", { hasText: "Holiday" }); await row().locator(".ib").last().click(); await p.locator(".menu button", { hasText: "Delete the file" }).click(); await p.locator(".ask .danger").click(); await row().waitFor({ state: "detached" }); await new Promise((r) => setTimeout(r, 800)); if (existsSync(dl + "/Holiday")) return "files are still there"; if (!existsSync(dl + "/clip.mp4")) return "deleted too much";
  await p.getByRole("button", { name: "Add a torrent" }).first().click(); await p.locator(".tor-add input.plain").fill(seed.magnetURI); await p.keyboard.press("Enter"); await p.locator(".tor-list li").first().waitFor({ timeout: 40000 }); await p.locator(".tor-add .primary").click(); await row().getByRole("button", { name: "Pause" }).click(); await p.locator('.dl-row[data-state="paused"]').waitFor(); await new Promise((r) => setTimeout(r, 3500)); await app.close(); ({ app, p } = await start()); await p.locator(".dock:visible").first().waitFor({ timeout: 25000 }); await p.goto(BASE + "/app/downloads"); await p.locator('.dl-row[data-state="paused"]').waitFor();
  await row().getByRole("button", { name: "Continue" }).click(); await p.locator(".dl-row", { hasText: "Seeding" }).waitFor({ timeout: 40000 }); await shot("downloads-desktop"); return sum(readFileSync(dl + "/Holiday/film.bin")) === sum(film); });
}
console.log(`\n${pass} passed, ${fail} failed`); await app.close().catch(() => {}); await br.close(); seeder.destroy(); tr.close(); rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); process.exit(fail ? 1 : 0);
