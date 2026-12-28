// The Android app without internet, on a real (virtual) phone: .github/workflows/test-android.yml runs this.
//   SHOTS=<folder> node android/test/offline.mjs
// Needs one device in adb with the debug build made with -PappUrl=http://localhost:3999/go/, and a server on
// port 3999 with a throwaway database.
import { _android } from "playwright";
import { execFileSync } from "child_process";
import { mkdirSync, writeFileSync } from "fs";
const BASE = "http://localhost:3999", PKG = "xyz.dialogmsg.app", OUT = process.env.SHOTS || "shots", run = Date.now().toString(36).slice(-6); mkdirSync(OUT, { recursive: true });
const adb = (...a) => execFileSync("adb", a, { maxBuffer: 1e8 }), sh = (s) => adb("shell", s).toString(), wait = (s) => new Promise((r) => setTimeout(r, s * 1000));
let pass = 0, fail = 0; const step = async (n, f) => { let r; try { r = await f(); } catch (e) { r = String(e.message).slice(0, 400); } const ok = r === undefined || r === true; ok ? pass++ : fail++; console.log((ok ? "  ok   " : "  FAIL ") + n + (ok ? "" : "  → " + JSON.stringify(r))); if (!ok) shot("failed-" + fail); };
const shot = (n) => writeFileSync(`${OUT}/${n}.png`, adb("exec-out", "screencap", "-p"));
const net = (on) => { sh(`svc wifi ${on ? "enable" : "disable"}; svc data ${on ? "enable" : "disable"}`); if (on) adb("reverse", "tcp:3999", "tcp:3999"); else adb("reverse", "--remove-all"); };
// The start screen isn't a web page: its button is found by its colour.
function button() { const b = adb("exec-out", "screencap"), w = b.readUInt32LE(0), h = b.readUInt32LE(4), at = b.length - w * h * 4; let n = 0, X = 0, Y = 0; for (let y = 0; y < h; y += 4) for (let x = 0; x < w; x += 4) { const i = at + (y * w + x) * 4; if (b[i] < 8 && Math.abs(b[i + 1] - 230) < 6 && Math.abs(b[i + 2] - 92) < 8) { n++; X += x; Y += y; } } return n > 200 ? [Math.round(X / n), Math.round(Y / n)] : null; }
const until = async (f, s, what) => { for (let i = 0; i < s * 2; i++) { const r = await f(); if (r) return r; await wait(0.5); } throw new Error("waited for " + what); };
const start = () => sh(`am start -n ${PKG}/.MainActivity`), stop = async () => { sh("input keyevent HOME"); await wait(4); sh("am force-stop " + PKG); await wait(1); };
const reg = async (tag, name) => { const login = `p_${run}${tag}`, r = await (await fetch(BASE + "/api/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ login, name, password: "secret12", email: login + "@example.invalid" }) })).json(), api = async (p, b) => (await fetch(BASE + p, { method: b ? "POST" : "GET", headers: { Authorization: "Bearer " + r.token, "Content-Type": "application/json" }, body: b && JSON.stringify(b) })).json(); return { login, api }; };
const A = await reg("a", "Anna Fox"), B = await reg("b", "Boris"); await A.api("/api/friend", { target: B.login, action: "request" }); await B.api("/api/friend", { target: A.login, action: "accept" });
const [device] = await _android.devices(); console.log(device.model(), "Android", sh("getprop ro.build.version.release").trim());
const page = async () => { const v = await device.webView({ pkg: PKG }, { timeout: 40000 }), p = await v.page(); p.setDefaultTimeout(30000); return p; };
const room = "@dm:" + [A.login, B.login].sort().join("~"), theirs = async () => JSON.stringify((await B.api("/api/v2/open?path=/app/dm/" + A.login)).msgs || []);

net(true); start(); let p = await page();
await step("with internet: opens, signs in, offline mode is on by itself", async () => {
  console.log("  " + (await p.evaluate(() => navigator.userAgent.match(/Chrome\/\d+/)[0])));
  await p.locator('input[name="login"]').waitFor(); shot("0-sign-in"); await p.fill('input[name="login"]', A.login); await p.fill('input[name="password"]', "secret12"); await p.click("form .btn.primary"); await p.locator(".dock:visible").first().waitFor();
  await p.goto(BASE + "/app/dm/" + B.login); await p.fill(".composer textarea", "kept on this phone"); await p.locator(".ib.send").click(); await until(async () => (await theirs()).includes("kept on this phone"), 20, "the message");
  await p.goto(BASE + "/app/settings/prefs"); if (await p.getByRole("switch", { name: "Offline mode" }).getAttribute("aria-checked") !== "true") return "it is off"; await p.waitForFunction(() => /Messages: [1-9].*updated/.test(document.body.innerText), null, { timeout: 60000 }); await p.waitForFunction(async () => !!(await (await caches.open("dialog-app")).match("/app-shell")), null, { timeout: 60000, polling: 1000 }); });
const share = (t) => sh(`am start -a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT '${t}' -n ${PKG}/.MainActivity`), send = async (t) => { await p.locator(".share-what", { hasText: t }).waitFor(); await wait(1); await p.locator(".share .person", { hasText: "Boris" }).first().click(); await p.locator(".share-end .btn.primary").click(); await until(async () => (await theirs()).includes(t), 20, "the link"); };
await step("shared from another app while Dialog is open: the window with the chats, and it arrives", async () => { share("https://example.com/reel-one"); await p.locator(".share-what", { hasText: "reel-one" }).waitFor(); await wait(1); shot("0-share"); await send("https://example.com/reel-one"); });
await step("…and while it is closed", async () => { await stop(); share("https://example.com/reel-two"); p = await page(); await send("https://example.com/reel-two"); shot("0-share-cold"); });
await stop(); net(false);
await step("without internet: says so, keeps saying it, and offers the button", async () => { start(); const at = await until(button, 20, "the button"); shot("1-no-internet"); await wait(10); return !!button() || "gone: " + at; });
await step("the button opens the kept chats, with Offline mode on top", async () => {
  sh("input tap " + button().join(" ")); await until(() => !button(), 5, "the button to go"); shot("2-opening"); p = await page(); await p.locator(".chat-row", { hasText: "Boris" }).waitFor(); await p.locator(".offline", { hasText: "Offline mode" }).waitFor(); await wait(2); shot("3-offline-chats"); await p.locator(".chat-row", { hasText: "Boris" }).click(); await p.locator(".msg", { hasText: "kept on this phone" }).waitFor(); });
await step("a message written there goes out when the internet is back; the strip leaves", async () => {
  await p.fill(".composer textarea", "written without internet"); await p.locator(".ib.send").click(); await p.locator(".mine", { hasText: "written without internet" }).waitFor(); shot("4-offline-chat"); net(true); await until(async () => (await theirs()).includes("written without internet"), 60, "the message"); await p.locator(".offline").waitFor({ state: "detached" }); });
await step("never turned on: the button explains it, and Dialog opens by itself later", async () => {
  await stop(); sh("pm clear " + PKG); for (const x of ["RECORD_AUDIO", "CAMERA", "POST_NOTIFICATIONS"]) sh(`pm grant ${PKG} android.permission.${x}`); net(false); start(); await until(button, 20, "the button"); sh("input tap " + button().join(" ")); await wait(5); shot("5-nothing-kept"); if (!button()) return "no button"; net(true); await until(() => !button(), 40, "Dialog"); p = await page(); await p.locator('input[name="login"]').waitFor(); shot("6-back"); });
await step("opened before, but nothing kept: the same, and it opens by itself later", async () => { await p.waitForFunction(() => navigator.serviceWorker.ready.then(() => true)); await stop(); net(false); start(); await until(button, 20, "the button"); sh("input tap " + button().join(" ")); await wait(8); shot("6b-nothing-kept"); if (!button()) return "no button"; net(true); await until(() => !button(), 40, "Dialog"); });
await step("internet, but Dialog doesn't answer: says that and tries again", async () => { await stop(); adb("reverse", "--remove-all"); start(); await until(button, 30, "the button"); await wait(1); shot("7-no-answer"); adb("reverse", "tcp:3999", "tcp:3999"); await until(() => !button(), 30, "Dialog"); });
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
