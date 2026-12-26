// The beta in real browsers: messages, files, voice, links and calls (beta↔beta, beta↔classic,
// group, screen share). Same rules as api.mjs: a local server on a THROWAWAY database.
//   BASE_URL=https://localhost:3999 node beta/test/ui.mjs [messages|links|calls|mixed|screens|tongues|all] [folder for screenshots]
// Each part stands alone, so `npm run test:ui` runs them side by side.
import { chromium } from "playwright";
import { mkdirSync } from "fs";
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0"; process.removeAllListeners("warning"); process.on("warning", () => {});
const BASE = process.env.BASE_URL || "https://localhost:3999", PART = process.argv[2] || "all", OUT = process.argv[3], part = (n) => PART === "all" || PART === n;
if (!/localhost|127\.0\.0\.1/.test(BASE)) { console.error("Refusing to run against", BASE); process.exit(2); }
if (OUT) mkdirSync(OUT, { recursive: true });
const run = Date.now().toString(36).slice(-4) + PART[1]; // Sign-in is limited per address; each run is its own.
const ip = "10." + process.pid % 250 + "." + (Date.now() >> 8 & 255) + "." + (Date.now() & 255); let pass = 0, fail = 0;
const check = (n, ok, i) => { ok ? pass++ : fail++; console.log((ok ? "  ok   " : "  FAIL ") + n + (ok || i === undefined ? "" : "  → " + JSON.stringify(i)?.slice(0, 400))); return ok; };
const step = async (n, f) => { try { const r = await f(); check(n, r === undefined || r === true, r); } catch (e) { check(n, false, String(e.message).split("\n").slice(0, 3).join(" ")); } };
const reg = async (tag, name) => { const login = "u_" + run + tag, r = await (await fetch(BASE + "/api/register", { method: "POST", headers: { "Content-Type": "application/json", "X-Forwarded-For": ip }, body: JSON.stringify({ login, name, password: "secret12", email: login + "@example.invalid" }) })).json(); if (!r.token) throw new Error("register " + JSON.stringify(r)); return { login, name, token: r.token, api: (p, b, m) => fetch(BASE + p, { method: m || (b ? "POST" : "GET"), headers: { Authorization: "Bearer " + r.token, ...(b ? { "Content-Type": "application/json" } : {}) }, body: b && JSON.stringify(b) }).then((x) => x.json().catch(() => null)) }; };
const [A, B, C] = [await reg("a", "Anna Fox"), await reg("b", "Boris"), await reg("c", "Clara Classic")];
for (const [x, y] of [[A, B], [A, C], [B, C]]) { await x.api("/api/friend", { target: y.login, action: "request" }); await y.api("/api/friend", { target: x.login, action: "accept" }); }
const G = await A.api("/api/groups", { name: "Weekend trip" });
for (const u of [B, C]) { await A.api(`/api/groups/${G.id}/members`, { add: [u.login] }); const i = (await u.api("/api/v2/boot")).people.invites[0]; await u.api(`/api/group-invites/${i.id}/accept`, {}); }

const br = await chromium.launch({ executablePath: process.env.CHROMIUM || "/usr/bin/chromium", args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--auto-select-desktop-capture-source=Entire screen", "--autoplay-policy=no-user-gesture-required", "--disable-features=WebRtcHideLocalIpsWithMdns"] });
const errs = [];
async function open(u, path = "/beta", o = {}) {
  const ctx = await br.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 800 }, locale: "en-GB", permissions: ["microphone", "camera", "clipboard-read", "clipboard-write"], ...o });
  // One browser window on a desk has focus; in a test several do.
  await ctx.addInitScript(() => { Document.prototype.hasFocus = () => !window.__blur; });
  await ctx.addInitScript(() => { const O = RTCPeerConnection; window.__pcs = []; window.RTCPeerConnection = class extends O { constructor(...a) { super(...a); window.__pcs.push(this); } }; });
  if (u) await ctx.addCookies([{ name: "dlg_sess_" + u.login, value: u.token, url: BASE, httpOnly: true, secure: true }, { name: "dlg_active", value: u.login, url: BASE, httpOnly: true, secure: true }]);
  const p = await ctx.newPage(); p.setDefaultTimeout(9000);
  p.on("pageerror", (e) => errs.push([u?.name, path, e.message])); p.on("console", (m) => { if (m.type() === "error" && /Content Security|Uncaught|React/.test(m.text())) errs.push([u?.name, m.text().slice(0, 300)]); });
  await p.goto(BASE + path); return p;
}
const shot = (p, n) => OUT && p.screenshot({ path: `${OUT}/${n}.png` });
const say = async (p, s) => { await p.fill(".composer textarea", s); await p.keyboard.press("Enter"); };
const has = (p, s, o) => p.locator(".bub", { hasText: s }).last().waitFor(o).then(() => true);

if (part("messages")) {
console.log("sign in");
const p0 = await open(null, "/beta/dm/" + B.login, { extraHTTPHeaders: { "X-Forwarded-For": ip } });
await step("an address opened while signed out leads to sign-in and back", async () => {
  await p0.fill('input[name="login"]', A.login); await p0.fill('input[name="password"]', "wrong-one"); await shot(p0, "signin"); await p0.click("form .btn.primary"); await p0.locator(".note.bad").waitFor();
  await p0.fill('input[name="password"]', "secret12"); await p0.click("form .btn.primary"); await p0.waitForURL("**/beta/dm/" + B.login); await p0.locator(".chat-who").waitFor();
});
await step("the session isn't readable from the page", async () => !(await p0.evaluate((t) => document.cookie.includes(t) || JSON.stringify(localStorage).includes(t), "dlg_sess")));
await p0.context().close();

console.log("messages");
const a = await open(A, "/beta/dm/" + B.login), b = await open(B, "/beta/dm/" + A.login);
await a.locator(".composer textarea").waitFor(); await b.locator(".composer textarea").waitFor();
await step("text arrives, is marked as seen", async () => { await say(a, "Hey Boris! **Saturday** still on?"); await has(b, "Saturday"); await a.locator(".mine .seen").first().waitFor(); });
await step("typing shows on the other side", async () => { await b.locator(".composer textarea").pressSequentially("yes"); await a.locator(".chat-who .typing").waitFor(); });
await step("markup stays text", async () => { await b.fill(".composer textarea", "<img src=x onerror=window.__x=1> ok"); await b.keyboard.press("Enter"); await has(a, "onerror"); return !(await a.evaluate(() => window.__x)); });
await step("reply, edit, react", async () => {
  const m = a.locator(".msg:not(.mine) .bub").last(); await m.click({ button: "right" }); await a.locator(".menu button", { hasText: "Reply" }).click(); await say(a, "replying to you"); await b.locator(".quote").waitFor();
  await a.locator(".composer textarea").press("ArrowUp"); await a.fill(".composer textarea", "replying to you, edited"); await a.keyboard.press("Enter"); await has(b, "you, edited");
  await b.locator(".msg:not(.mine) .bub").last().click({ button: "right" }); await b.locator(".rx-emo").nth(1).click(); await a.locator(".rx-chip").waitFor(); });
await step("delete asks first, then disappears for both", async () => { await say(a, "oops wrong chat"); await has(b, "oops wrong"); await a.locator(".mine .bub", { hasText: "oops wrong" }).click({ button: "right" }); await a.locator(".menu .danger").click(); await a.locator(".sheet .btn.danger").click(); await b.locator(".bub", { hasText: "oops wrong" }).waitFor({ state: "detached" }); });
const png = Buffer.from(await a.evaluate(() => { const c = document.createElement("canvas"); c.width = 900; c.height = 600; const x = c.getContext("2d"), g = x.createLinearGradient(0, 0, 900, 600); g.addColorStop(0, "#f7b267"); g.addColorStop(1, "#4d5b9e"); x.fillStyle = g; x.fillRect(0, 0, 900, 600); x.fillStyle = "#fff8"; x.beginPath(); x.arc(650, 180, 70, 0, 7); x.fill(); return c.toDataURL("image/png").split(",")[1]; }), "base64");
await step("photo with a caption", async () => { await a.locator('.composer input[accept^="image"]').setInputFiles({ name: "sunset.png", mimeType: "image/png", buffer: png }); await a.locator(".tray-it").waitFor(); await say(a, "the place"); await b.locator(".media img").waitFor(); return b.locator(".media img").evaluate(async (i) => { await i.decode(); return i.naturalWidth === 900; }); });
await step("photo opens full size", async () => { await b.locator(".pic button").click(); await b.locator(".lb > img").waitFor(); await b.keyboard.press("Escape"); await b.locator(".lb").waitFor({ state: "detached" }); });
await step("a 20 MB file arrives byte for byte", async () => { const f = Buffer.alloc(20e6, 7); f.write("start"); await a.locator('.composer input[type=file]:not([accept])').setInputFiles({ name: "archive.zip", mimeType: "application/zip", buffer: f }); await a.click(".ib.send"); await b.locator(".doc", { hasText: "archive.zip" }).waitFor({ timeout: 20000 }); const n = await b.evaluate(async () => { const r = await (await fetch(document.querySelector(".doc a").href)).arrayBuffer(); return [r.byteLength, String.fromCharCode(...new Uint8Array(r, 0, 5))]; }); return n[0] === 20e6 && n[1] === "start" ? true : n; });
await step("an over-limit file is refused with a reason", async () => { await a.evaluate(() => { const t = new DataTransfer(); t.items.add(new File([new Uint8Array(76 * 1048576)], "huge.bin")); const i = document.querySelector('.composer input[type=file]:not([accept])'); i.files = t.files; i.dispatchEvent(new Event("change", { bubbles: true })); }); await a.locator(".toast", { hasText: "too big" }).waitFor(); return (await a.locator(".tray-it").count()) === 0; });
const mic = async (p) => { const r = await p.locator(".ib.mic").boundingBox(); return [r.x + r.width / 2, r.y + r.height / 2]; };
const voices = (p) => p.locator(".voice").count();
await step("voice: hold and release sends", async () => { const [x, y] = await mic(a); await a.mouse.move(x, y); await a.mouse.down(); await a.locator(".rec").waitFor(); await b.locator(".chat-who", { hasText: "recording" }).waitFor(); await a.waitForTimeout(1300); await a.mouse.up(); await b.locator(".voice").waitFor(); });
await step("…and it plays, with a real length", async () => { await b.locator(".v-play").first().click(); await b.waitForFunction(() => document.querySelectorAll(".v-bars [data-on]").length > 3); const t = await b.locator(".voice").first().getAttribute("data-voice"); return !!t; });
await step("voice: slide left cancels", async () => { const n = await voices(a), [x, y] = await mic(a); await a.mouse.move(x, y); await a.mouse.down(); await a.locator(".rec").waitFor(); await a.waitForTimeout(700); await a.mouse.move(x - 60, y); await a.mouse.move(x - 150, y); await a.locator(".rec").waitFor({ state: "detached" }); await a.mouse.up(); await a.waitForTimeout(500); return (await voices(a)) === n; });
await step("voice: tap keeps recording, then send", async () => { const n = await voices(b), [x, y] = await mic(a); await a.mouse.click(x, y); await a.locator(".rec[data-locked]").waitFor(); await a.waitForTimeout(900); await a.click(".ib.send"); await b.waitForFunction((k) => document.querySelectorAll(".voice").length === k, n + 1); });
await step("sent while offline goes out once when back", async () => {
  await a.context().setOffline(true); await a.waitForFunction(() => document.querySelector(".offline"), null, { timeout: 40000 }).catch(() => {}); await say(a, "written in a tunnel"); await a.waitForTimeout(400); const pending = await a.locator('.mine .meta svg[aria-label="Sending"]').count();
  await a.context().setOffline(false); await has(b, "in a tunnel", { timeout: 20000 }); await b.waitForTimeout(700); const n = await b.locator(".bub", { hasText: "in a tunnel" }).count(); return pending === 1 && n === 1 ? true : { pending, n }; });
await shot(a, "chat"); await shot(b, "chat-b");

await a.context().close(); await b.context().close();
}
if (part("links")) {
console.log("links and alerts");
const a = await open(A, "/beta/dm/" + B.login), b = await open(B); await a.locator(".composer textarea").waitFor();
await step("a mention makes an alert that opens the exact message", async () => {
  await b.goto(BASE + "/beta/alerts"); await a.goto(BASE + "/beta/g/" + G.id); await a.locator(".composer textarea").waitFor();
  await a.locator(".composer textarea").pressSequentially("tickets are booked @" + B.login.slice(0, 7)); await a.locator(".sugs [role=option]").first().waitFor(); await a.keyboard.press("Enter"); for (let i = 0; i < 3; i++) await a.keyboard.press("Enter").then(() => a.waitForTimeout(60)); for (let i = 1; i < 4; i++) await say(a, "note " + i);
  await b.locator(".alert", { hasText: "mentioned you" }).waitFor(); await shot(b, "alerts"); await b.locator(".alert", { hasText: "mentioned you" }).click(); await b.locator(".msg.flash", { hasText: "tickets" }).waitFor(); return (await (await fetch(BASE + "/api/v2/notifs", { headers: { Authorization: "Bearer " + B.token } })).json()).items.find((x) => x.kind === "mention").read; });
await step("the canonical link follows the chosen client", async () => { await b.goto(BASE + "/go/g/" + G.id); const classic = b.url().includes("/app"); await B.api("/x").catch(() => {}); await b.evaluate(() => fetch("/api/v2/ui", { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"beta":true}' })); await b.goto(BASE + "/go/g/" + G.id); return classic && b.url().endsWith("/beta/g/" + G.id) ? true : b.url(); });
await step("a chat you're not in says nothing about itself", async () => { await b.goto(BASE + "/beta/g/999999"); await b.locator(".empty", { hasText: "Nothing here" }).waitFor(); });
await step("search opens the message", async () => { await a.locator('.chat-head [aria-label="Search in chat"]').click(); await a.fill(".find input", "tickets"); await a.locator(".find-list button").first().click(); await a.locator(".msg.flash", { hasText: "tickets" }).waitFor(); });
await step("Ctrl+K jumps to a chat", async () => { await a.keyboard.press("Control+k"); await a.keyboard.type("Boris"); await a.locator('[cmdk-item][data-selected="true"]', { hasText: "Boris" }).waitFor(); await shot(a, "palette"); await a.keyboard.press("Enter"); await a.waitForURL("**/beta/dm/" + B.login); });

await a.context().close(); await b.context().close();
}
// Sound that is really decoded and playing: its energy grows on n incoming streams. (A track's own "muted" flag can stay on while sound flows.)
const flowing = (p, n = 1) => p.evaluate(async (n) => {
  const read = async () => { const m = {}; for (const [i, pc] of __pcs.entries()) if (pc.connectionState === "connected") for (const x of (await pc.getStats()).values()) if (x.type === "inbound-rtp" && x.kind === "audio") m[i + x.id] = x.totalAudioEnergy; return m; };
  let got = 0, on = 0; for (let k = 0; k < 12; k++) { const a = await read(); await new Promise((r) => setTimeout(r, 1000)); const b = await read(); got = Object.keys(a).filter((x) => b[x] > a[x]).length; on = [...document.querySelectorAll("audio")].filter((x) => x.srcObject && !x.paused && !x.muted && x.volume > 0).length; if (got >= n && on >= n) return true; } return { got, on }; }, n);
const playing = (p, sel, n = 1) => p.waitForFunction(([s, k]) => [...document.querySelectorAll(s)].filter((v) => v.videoWidth > 0 && v.currentTime > 0.1).length >= k, [sel, n], { timeout: 15000 });
if (part("calls")) {
console.log("calls");
const a = await open(A, "/beta/dm/" + B.login), b = await open(B, "/beta/dm/" + A.login); await a.locator(".composer textarea").waitFor(); await b.locator(".composer textarea").waitFor(); await b.locator("body").click({ position: { x: 5, y: 5 } });
await step("ringing, answer, sound both ways", async () => { await a.click('.chat-head [aria-label="Call"]'); await b.locator(".ring").waitFor(); await shot(b, "ringing"); await b.click(".call-b.good"); await a.waitForFunction(() => /\d:\d\d/.test(document.querySelector(".stage-head small")?.textContent || "")); const f = await Promise.all([flowing(a), flowing(b)]); return f[0] === true && f[1] === true ? true : f; });
await step("it sits between the chats and the chat, pushing nothing down", async () => { const q = (s) => a.locator(s).boundingBox(), [l, m, r] = [await q(".side"), await q(".call-panel"), await q(".chat")]; return l.y === 0 && r.y === 0 && Math.abs(l.x + l.width - m.x) < 2 && Math.abs(m.x + m.width - r.x) < 2 && r.width > 350 ? true : [l, m, r]; });
await step("minimize to the bar and back", async () => { await a.click('.stage-head [aria-label="Minimise"]'); await a.locator(".call-panel").waitFor({ state: "detached" }); await a.waitForTimeout(300); await shot(a, "call-bar"); await a.click(".bar-go"); await a.locator(".call-panel[data-mode=dock]").waitFor(); });
await step("camera both ways", async () => { await a.locator(".tiles .tile").nth(1).waitFor(); await a.click('.stage-bar [aria-label="Turn camera on"]'); await playing(b, ".tile video"); await b.click('.stage-bar [aria-label="Turn camera on"]'); await playing(a, ".tile video", 2); });
await a.waitForTimeout(500); await shot(a, "call-dock"); await a.click('.stage-head [aria-label="Expand"]'); await a.waitForTimeout(700); await shot(a, "call-stage"); await a.keyboard.press("Escape"); await a.locator(".call-panel[data-mode=dock]").waitFor();
await step("mute shows on the other side", async () => { await a.click('.stage-bar [aria-label="Turn microphone off"]'); await b.locator('.tile-name svg').first().waitFor(); await a.click('.stage-bar [aria-label="Turn microphone on"]'); });
await step("screen share arrives and stops", async () => { await a.click('.stage-bar [aria-label="Share screen"]'); await a.locator(".menu button").first().click(); await playing(b, ".tile[data-screen] video"); await b.waitForTimeout(500); await shot(b, "call-screen"); await a.click('.stage-bar [aria-label="Stop sharing"]'); await b.locator(".tile[data-screen]").waitFor({ state: "detached" }); });
await step("a dropped connection to the server doesn't end the call", async () => { await a.context().setOffline(true); await a.waitForTimeout(1500); await a.context().setOffline(false); await a.waitForTimeout(6000); const n = await b.locator(".tile").count(); const f = await Promise.all([flowing(a), flowing(b)]); return n === 2 && f[0] === true && f[1] === true ? true : { n, f }; });
await step("hanging up ends it for both and writes the length", async () => { await b.click(".stage .call-b.bad"); await a.locator(".call-panel").waitFor({ state: "detached", timeout: 15000 }); await a.locator(".sys", { hasText: "Call ended" }).waitFor(); });
await step("an incoming call shows where the person chose", async () => {
  const spots = {}; for (const k of ["center", "tl", "tr"]) { await a.evaluate((x) => localStorage.setItem("dialog_beta_ring", x), k); await a.reload(); await a.locator(".composer textarea").waitFor(); await a.waitForTimeout(400); await b.click('.chat-head [aria-label="Call"]'); await a.locator(".ring").waitFor(); await a.waitForTimeout(500); const r = await a.locator(".ring").boundingBox(); spots[k] = [Math.round(r.x + r.width / 2), Math.round(r.y)]; await shot(a, "ring-" + k); if (k === "center") await shot(b, "calling"); await a.click(".ring .call-b.bad"); await b.click(".stage-bar .call-b.bad"); await b.locator(".call-panel").waitFor({ state: "detached" }); await b.waitForTimeout(400); }
  return Math.abs(spots.center[0] - 640) < 3 && spots.tl[0] < 300 && spots.tr[0] > 980 && spots.tr[1] < 40 ? true : spots; });
await a.context().close(); await b.context().close();
}
if (part("mixed")) {
console.log("beta and classic together");
const a = await open(A, "/beta/g/" + G.id), b = await open(B, "/beta/g/" + G.id), c = await open(C, "/app"); await c.waitForFunction(() => window.profile || document.querySelector(".chatlist .chat-item, .chatlist [data-key]"), null, { timeout: 25000 }).catch(() => {}); await c.waitForTimeout(1500); await shot(c, "classic"); await b.locator("body").click({ position: { x: 5, y: 5 } });
await step("classic app and beta in one group call", async () => {
  await a.click('.chat-head [aria-label="Call"]'); await a.locator(".call-panel").waitFor();
  await b.locator(".ring").waitFor(); await b.click(".call-b.good");
  await shot(c, "classic-ring"); const btn = c.locator("#toastJoin, #ciAccept, .ci-btn.accept").first(); await btn.click({ timeout: 8000 }); await a.waitForFunction(() => document.querySelectorAll(".tile").length === 3, null, { timeout: 15000 });
  await a.waitForFunction(() => !document.querySelector(".tile-wait"), null, { timeout: 15000 }); await shot(a, "call-group");
  const f = await Promise.all([a, b, c].map((p) => flowing(p, 2))); return f.every((x) => x === true) ? true : f; });
await step("…camera from beta reaches the classic app", async () => { await a.click('.stage-bar [aria-label="Turn camera on"]'); await c.waitForFunction(() => [...document.querySelectorAll("video")].some((v) => v.videoWidth > 0 && v.currentTime > 0.1), null, { timeout: 15000 }); });
await shot(c, "call-classic"); for (const p of [a, b, c]) await p.context().close();
}
if (part("screens")) {
const a = await open(A, "/beta/dm/" + B.login), b = await open(B, "/beta/dm/" + A.login); await a.locator(".composer textarea").waitFor(); await b.locator(".composer textarea").waitFor();
for (const [p, x] of [[a, "Hey! Are we still on for Saturday?"], [b, "Of course 🙌"], [b, "I'll bring the **projector**, you bring snacks"], [a, "Deal. Train is at 10:40, platform 3"], [b, "🔥"]]) { await say(p, x); await a.waitForTimeout(150); }
await a.locator(".ib.mic").click(); await a.locator(".rec[data-locked]").waitFor(); await a.waitForTimeout(1500); await a.click(".ib.send"); await b.locator(".voice").waitFor(); await b.locator(".composer textarea").waitFor(); await b.context().close();

console.log("everything opens");
for (const s of ["people", "people/requests", "people/discover", "alerts", "settings/profile", "settings/account", "settings/look", "settings/sound", "settings/notifications", "settings/privacy", "settings/devices"]) await step(s, async () => { await a.goto(BASE + "/beta/" + s); await a.locator(".page h1").waitFor(); await a.waitForTimeout(350); await shot(a, s.replace("/", "-")); });
await step("info panel, group", async () => { await a.goto(BASE + "/beta/g/" + G.id); await a.click(".chat-who"); await a.locator(".info .person").nth(2).waitFor(); await a.waitForTimeout(400); await shot(a, "info"); });
await step("emoji picker", async () => { await a.keyboard.press("Escape"); await a.click('.composer [aria-label="Emoji"]'); await a.locator(".emo-grid").nth(2).waitFor(); await a.waitForTimeout(300); await shot(a, "emoji"); });
for (const th of ["matrix", "mono", "flashbang", "aero"]) { await a.evaluate((k) => localStorage.setItem("dialog_theme", k), th); await a.goto(BASE + "/beta/dm/" + B.login); await a.locator(".voice").first().waitFor(); await a.waitForTimeout(500); await step("theme " + th, async () => (await a.evaluate(() => document.body.dataset.theme)) === th); await shot(a, "theme-" + th); }
const ph = await open(A, "/beta", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
await step("phone: list → chat → back", async () => { await ph.locator(".chat-row").first().waitFor(); await shot(ph, "phone-list"); await ph.locator(".chat-row", { hasText: "Boris" }).tap(); await ph.locator(".voice").first().waitFor(); await ph.waitForTimeout(400); await shot(ph, "phone-chat"); await ph.locator('[aria-label="Back"]').tap(); await ph.locator(".chat-row").first().waitFor(); });
await step("phone: nothing wider than the screen", async () => { for (const s of ["", "people", "settings", "settings/look", "settings/sound", "dm/" + B.login]) { await ph.goto(BASE + "/beta/" + s); await ph.waitForTimeout(350); const w = await ph.evaluate(() => [...document.querySelectorAll("#root *")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && !e.closest(".tray,.emo-tabs,.tabs,.msgs")).slice(0, 2).map((e) => e.className || e.tagName)); if (w.length) return { s, w }; await shot(ph, "phone-" + (s || "home").replace("/", "-").replace(B.login, "b")); } });
await step("the menu behind your name: status, profile, accounts", async () => {
  const li = await a.context().request.post(BASE + "/api/login", { data: { login: C.login, password: "secret12" }, headers: { "X-Forwarded-For": ip, Origin: BASE } }); if (!li.ok()) return await li.text(); await a.context().request.post(BASE + "/api/session/activate", { data: { login: A.login }, headers: { Origin: BASE } });
  await a.goto(BASE + "/beta"); await a.click(".me"); await a.locator(".menu button", { hasText: "Do not disturb" }).waitFor(); await a.waitForTimeout(300); await shot(a, "me-menu"); await a.locator(".menu button", { hasText: "Do not disturb" }).click(); await a.locator(".me small", { hasText: "Do not disturb" }).waitFor();
  await a.click(".me"); await a.locator(".menu button", { hasText: "Clara" }).click(); await a.locator(".me b", { hasText: "Clara" }).waitFor(); await a.click(".me"); await a.locator(".menu button", { hasText: "Anna" }).click(); await a.locator(".me b", { hasText: "Anna" }).waitFor(); });
await step("big screens: larger interface, chat uses the whole width", async () => { for (const [w, h] of [[2560, 1305], [3840, 2000]]) { const p = await open(A, "/beta/dm/" + B.login, { viewport: { width: w, height: h } }); await p.locator(".voice").first().waitFor(); await p.waitForTimeout(500); await shot(p, "big-" + w); if (w === 2560) { await p.goto(BASE + "/beta/settings/sound"); await p.locator(".set").nth(1).waitFor(); await p.waitForTimeout(400); await shot(p, "big-settings"); await p.goto(BASE + "/beta/dm/" + B.login); await p.locator(".composer").waitFor(); await p.waitForTimeout(300); } const r = await p.evaluate(() => { const b = (s) => document.querySelector(s).getBoundingClientRect(); return [parseFloat(document.documentElement.style.zoom), b(".chat").right - innerWidth, b(".composer").width - b(".chat").width, b(".chat").bottom - innerHeight]; }); await p.context().close(); if (r[0] < 1.25 || r.slice(1).some((x) => Math.abs(x) > 3)) return [w, r]; } });
await step("phone: an incoming call fills the screen too", async () => { const c = await open(B, "/beta/dm/" + A.login); await a.evaluate(() => fetch("/api/v2/boot")); await ph.goto(BASE + "/beta/dm/" + B.login); await ph.locator(".composer textarea").waitFor(); await ph.locator(".chat-who").tap(); await ph.goto(BASE + "/beta"); await ph.locator(".me").tap(); await ph.locator(".menu button", { hasText: "Online" }).tap(); await ph.waitForTimeout(400);
  await c.click('.chat-head [aria-label="Call"]'); await ph.locator(".ring").waitFor(); await ph.waitForTimeout(600); await shot(ph, "phone-ring"); const r = await ph.locator(".ring").boundingBox(); await c.evaluate(() => { document.body.dataset.theme = "flashbang"; }); await c.waitForTimeout(300); await shot(c, "dock-light"); await ph.locator(".ring .call-b.good").tap(); await ph.locator(".stage-bar").waitFor(); await ph.waitForTimeout(800); await shot(ph, "phone-incall"); await ph.locator('.stage-head [aria-label="Minimise"]').tap(); await ph.locator(".call-bar").waitFor(); await ph.waitForTimeout(400); await shot(ph, "phone-bar"); await ph.locator(".call-bar .call-b.bad").tap(); await c.context().close(); await ph.goto(BASE + "/beta/dm/" + B.login); await ph.waitForTimeout(4500); return r.width === 390 && Math.abs(r.height - 844) < 2 ? true : r; });
await step("phone: call fills the screen", async () => { await ph.locator('.chat-head [aria-label="Call"]').tap(); await ph.locator(".stage-bar").waitFor(); await ph.waitForTimeout(700); await shot(ph, "phone-call"); const r = await ph.locator(".call-panel").boundingBox(); await ph.locator(".stage .call-b.bad").tap(); return r.width === 390 && Math.abs(r.height - 844) < 2 ? true : r; });
}
if (part("tongues")) {
console.log("languages");
const a = await open(A, "/beta/settings/look"); await a.locator(".page h1").waitFor();
await step("choosing a language changes the page at once and survives a reload", async () => { await a.locator("select:has(option[lang=de])").selectOption("de"); await a.locator("h1", { hasText: "Einstellungen" }).waitFor(); await a.reload(); await a.locator("h1", { hasText: "Einstellungen" }).waitFor(); return (await a.evaluate(() => document.documentElement.lang)) === "de"; });
await a.context().close();
await Promise.all(["ru", "uk", "es", "pt-BR", "de", "fr", "it", "pl", "tr"].map((l) => step(l + ": every page fits, wide and on a phone", async () => {
  const bad = [];
  for (const [v, o] of [["wide", {}], ["phone", { viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true }]]) {
    const p = await open(null, "/beta/login", o); await p.evaluate((x) => localStorage.setItem("dialog_beta_lang", x), l);
    const look = async (s) => { await p.goto(BASE + "/beta/" + s); await p.waitForFunction((x) => document.documentElement.lang === x, l); await p.locator(/^settings\//.test(s) ? ".set-body > *" : /^(people|alerts)/.test(s) ? ".page h1" : /^(login|signup)/.test(s) ? ".auth-card" : s ? ".chat-who" : ".chat-row").first().waitFor({ timeout: 20000 }); await p.waitForTimeout(400);
      const w = await p.evaluate(() => [...document.querySelectorAll("#root *")].filter((e) => { const r = e.getBoundingClientRect(); if (!r.width || e.closest(".tray,.emo-tabs,.tabs,.msgs,svg,option")) return false; const label = e.matches("button,label,h1,h2,.btn") && e.scrollWidth > e.clientWidth + 2 && e.clientWidth > 0; const card = e.closest(".set")?.getBoundingClientRect(); return r.right > innerWidth + 1 || label || (card && r.right > card.right + 1) || (e.matches(".dock small") && e.scrollWidth > e.clientWidth); }).slice(0, 3).map((e) => (e.className || e.tagName) + ": " + e.textContent.slice(0, 50)));
      const thin = await p.evaluate(() => [...document.querySelectorAll("#root svg[width]")].filter((e) => { const r = e.getBoundingClientRect(); return r.height > 0 && r.width < r.height * .8 && e.getAttribute("width") === e.getAttribute("height"); }).slice(0, 2).map((e) => "squashed icon: " + e.parentElement.textContent)); w.push(...thin); if (w.length) bad.push([v, s, w]); if (l === "de" && s === "settings/look" || ["de", "pl", "uk"].includes(l) && /login|account|sound|requests|dm/.test(s)) await shot(p, `lang-${l}-${v}-${s.replace(/\W/g, "-").replace(B.login, "b")}`); };
    await look("login"); await look("signup");
    await p.context().addCookies([{ name: "dlg_sess_" + A.login, value: A.token, url: BASE, httpOnly: true, secure: true }, { name: "dlg_active", value: A.login, url: BASE, httpOnly: true, secure: true }]);
    for (const s of ["", "people", "people/requests", "people/discover", "alerts", "settings/profile", "settings/account", "settings/look", "settings/sound", "settings/notifications", "settings/privacy", "settings/devices", "dm/" + B.login, "g/" + G.id]) await look(s);
    await p.context().close();
  }
  return bad.length ? bad : true; })));
}
check("no script errors or blocked resources", errs.length === 0, errs.slice(0, 5));
console.log(`\n${pass} passed, ${fail} failed`); await br.close(); process.exit(fail ? 1 : 0);
