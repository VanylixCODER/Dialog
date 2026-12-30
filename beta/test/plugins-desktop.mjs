// What plugins can do only in the computer app: ask a program on this computer, hear what a game sends, keys, and the layer
// over a game. The real desktop app on a hidden screen, as in keys-desktop.mjs (needs the same programs, Linux only).
//   BASE_URL=https://localhost:3999 node beta/test/plugins-desktop.mjs [folder for screenshots]
import { _electron } from "playwright";
import { spawnSync, execFileSync } from "child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import http from "http";
import https from "https";
import { tmpdir } from "os";
import path from "path";
const BASE = process.env.BASE_URL || "https://localhost:3999", OUT = process.argv[2], D = path.resolve(import.meta.dirname, "../../desktop"), me = import.meta.filename;
if (!/localhost|127\.0\.0\.1/.test(BASE)) { console.error("Refusing to run against", BASE); process.exit(2); }
if (!process.env.PLUG_INSIDE) {
  const dir = mkdtempSync(tmpdir() + "/dlg-plug-"), sh = dir + "/in.sh", q = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";
  writeFileSync(sh, `#!/bin/bash\nXwayland :78 -geometry 1280x800 >/dev/null 2>&1 & X=$!; sleep 1.5\nDISPLAY=:78 XDG_SESSION_TYPE=x11 PLUG_INSIDE=1 PLUG_DIR=${q(dir)} env -u WAYLAND_DISPLAY ${q(process.execPath)} ${q(me)} ${OUT ? q(path.resolve(OUT)) : ""} > ${q(dir + "/out")} 2>&1\necho $? > ${q(dir + "/code")}; kill $X\n`, { mode: 0o755 });
  const env = { ...process.env, BASE_URL: BASE }; delete env.WAYLAND_DISPLAY; delete env.DISPLAY;
  spawnSync("timeout", ["80", "dbus-run-session", "kwin_wayland", "--virtual", "--no-lockscreen", "--no-global-shortcuts", "--socket", "wl-dlg-plug", "--exit-with-session", sh], { env, stdio: "ignore" });
  let code = 1; try { process.stdout.write(readFileSync(dir + "/out", "utf8")); code = +readFileSync(dir + "/code", "utf8"); } catch { console.log("the hidden screen didn't start"); } rmSync(dir, { recursive: true, force: true }); process.exit(code);
}
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0"; process.removeAllListeners("warning"); process.on("warning", () => {});
const tmp = process.env.PLUG_DIR, run = Date.now().toString(36).slice(-5), ip = "10." + process.pid % 250 + ".79." + (Date.now() & 255); let pass = 0, fail = 0;
const step = async (n, f) => { let r; try { r = await f(); } catch (e) { r = String(e.message).split("\n").slice(0, 3).join(" "); } const ok = r === undefined || r === true; ok ? pass++ : fail++; console.log((ok ? "  ok   " : "  FAIL ") + n + (ok ? "" : "  → " + JSON.stringify(r)?.slice(0, 400))); };
const login = "g_" + run, reg = await (await fetch(BASE + "/api/register", { method: "POST", headers: { "Content-Type": "application/json", "X-Forwarded-For": ip }, body: JSON.stringify({ login, name: "Anna Fox", password: "secret12", email: login + "@example.invalid" }) })).json(); if (!reg.token) throw new Error(JSON.stringify(reg));
// A "game" on this computer: plain on one port, with a certificate it made itself on another.
const said = [], answer = (req, res) => { let b = ""; req.on("data", (d) => (b += d)); req.on("end", () => { said.push([req.method, req.url, b]); res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify({ gold: 1250, url: req.url })); }); };
execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", tmp + "/k.pem", "-out", tmp + "/c.pem", "-days", "2", "-subj", "/CN=game"], { stdio: "ignore" });
const g1 = http.createServer(answer).listen(28998, "127.0.0.1"), g2 = https.createServer({ key: readFileSync(tmp + "/k.pem"), cert: readFileSync(tmp + "/c.pem") }, answer).listen(28999, "127.0.0.1");
mkdirSync(tmp + "/home"); mkdirSync(tmp + "/data"); writeFileSync(tmp + "/data/shell.json", JSON.stringify({ tray: false, activity: { asked: true } }));
const app = await _electron.launch({ executablePath: process.env.APP || D + "/node_modules/electron/dist/electron", args: [...(process.env.APP ? ["--ignore-certificate-errors"] : [D, "--dev"]), "--user-data-dir=" + tmp + "/data", "--no-sandbox", "--ozone-platform=x11", "--disable-gpu"], env: { ...process.env, DIALOG_URL: BASE, ELECTRON_RUN_AS_NODE: undefined, HOME: tmp + "/home" }, timeout: 30000 });
let p; for (let i = 0; i < 100 && !p; i++) { p = app.windows().find((w) => w.url().startsWith(BASE)); if (!p) await new Promise((r) => setTimeout(r, 200)); } p.setDefaultTimeout(9000);
if (OUT) mkdirSync(OUT, { recursive: true }); const shot = (n) => OUT && p.screenshot({ path: `${OUT}/${n}.png` }), logged = (s) => p.locator(".pl-log p", { hasText: s }).first().waitFor(), over = () => app.windows().find((w) => w.url() === "about:blank");
const tryIt = async (s) => { await p.locator('.pl-files [role="tab"]').first().click(); await p.locator(".pl-ed").fill(s); await p.locator(".pl-code .btn", { hasText: /Try it|Run again/ }).click(); await logged("It runs"); };
const send = (o) => new Promise((ok) => { const r = http.request({ host: "127.0.0.1", port: 28997, method: "POST", path: "/gsi", ...o }, (res) => ok(res.statusCode)); r.on("error", (e) => ok(e.code)); r.end('{"round":7}'); });

console.log("plugins in the computer app");
await step("signs in and opens the create page", async () => { await p.waitForURL(/login/); await p.fill('input[name="login"]', login); await p.fill('input[name="password"]', "secret12"); await p.click("form .btn.primary"); await p.locator(".dock:visible").first().waitFor(); await p.goto(BASE + "/app/plugins/create"); await p.locator(".pl-ed").waitFor(); });
await step("asks a game on this computer, also one with its own certificate", async () => { await tryIt(`dialog.local.get(28998, "/live?x=1").then((r) => console.log("A " + r.status + " " + r.body)); dialog.local.post(28999, "/do", { a: 1 }, { https: true }).then((r) => console.log("B " + r.status)); dialog.local.get(28996).catch((e) => console.log("C " + e.message));`); await logged('A 200 {"gold":1250,"url":"/live?x=1"}'); await logged("B 200"); await logged("C nothing answers on that port"); return JSON.stringify(said.find((x) => x[0] === "POST")) === JSON.stringify(["POST", "/do", '{"a":1}']) || said; });
await step("a port that isn't on the plugin's list is refused", async () => { await tryIt(`const n = 28990; dialog.local.get(28998, "/"); dialog.local.get(n + 9, "/").catch((e) => console.log("D " + e.message));`); await logged("D port 28999 isn't on this plugin's list"); });
await step("hears what a game sends; a website can't", async () => { await tryIt(`dialog.local.listen(28997, (x) => console.log("E " + x.path + " " + x.body.round)).then(() => console.log("listening"));`); await logged("listening"); const l = [await send({}), await send({ headers: { Origin: "https://evil.example" } }), await send({ headers: { Host: "evil.example" } }), await send({ method: "GET" })]; await logged("E /gsi 7"); return l.join() === "200,403,403,403" || l; });
await step("stopped: the port is closed", async () => { await p.locator(".pl-code .btn", { hasText: "Stop" }).click(); await p.waitForTimeout(400); const c = await send({}); return c === "ECONNREFUSED" || c; });
await step("a layer over the game: on top, see-through, takes no clicks and no keyboard", async () => {
  await tryIt(`let n = 1250; const u = dialog.ui, o = dialog.overlay.show(() => u.row([u.icon("zap", { color: "warn" }), u.text("Gold " + n, { bold: true })]), { at: "tr" }); setTimeout(() => { n = 1300; o.update(); }, 1500);`);
  for (let i = 0; i < 40 && !over(); i++) await p.waitForTimeout(100); const w = over(); if (!w) return "no window"; await w.locator(".plg-over-box", { hasText: "Gold 1300" }).waitFor();
  const o = await app.evaluate(async ({ BrowserWindow, screen }) => { const w = BrowserWindow.getAllWindows().find((x) => x.isAlwaysOnTop() && !x.isFocusable()); if (!w) return null; const b = w.getBounds(), s = screen.getPrimaryDisplay().bounds, i = await w.webContents.capturePage(), z = i.getSize(), m = i.toBitmap(), at = (x, y) => m[(y * z.width + x) * 4 + 3]; let ink = 0; for (let y = 0; y < 60; y++) for (let x = z.width - 160; x < z.width - 16; x++) if (at(x, y) > 90) ink++; return { b, s, full: s.width - b.width < 2 && s.height - b.height < 2, clear: at(z.width >> 1, z.height >> 1), ink, focus: w.isFocused(), vis: w.isVisible() }; });
  if (OUT) await w.screenshot({ path: OUT + "/plugin-overlay.png" }); return (o && o.full && o.clear === 0 && o.ink > 400 && !o.focus && o.vis) || o; });
await step("it goes when the plugin stops, and with a reload", async () => { await p.locator(".pl-code .btn", { hasText: "Stop" }).click(); for (let i = 0; i < 30 && over(); i++) await p.waitForTimeout(100); if (over()) return "still there"; await tryIt(`dialog.overlay.show(dialog.ui.text("x"));`); for (let i = 0; i < 40 && !over(); i++) await p.waitForTimeout(100); if (!over()) return "didn't come back"; await p.reload(); await p.locator(".pl-ed").waitFor(); for (let i = 0; i < 30 && over(); i++) await p.waitForTimeout(100); return !over(); });
await shot("plugin-desktop");
console.log(`\n${pass} passed, ${fail} failed`); g1.close(); g2.close(); await app.evaluate(({ app }) => { app.isQuitting = true; app.exit(0); }).catch(() => {}); process.exit(fail ? 1 : 0);
