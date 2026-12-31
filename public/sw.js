// Service worker — Web Push (звонки и сообщения), даже при закрытом приложении.
try { importScripts("/js/device-key.js"); } catch {}   // signs for the requests made in here
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

// Playing a big file while it is still arriving (beta/src/files/stream.ts): the player asks for a stretch of
// /app/stream/<id>, the tab that is downloading the file hands over the bytes as soon as it has them.
self.addEventListener("fetch", (event) => {
  const u = new URL(event.request.url), m = u.origin === self.location.origin && /^\/app\/stream\/([\w-]{22})$/.exec(u.pathname);
  if (m) return event.respondWith(stretch(m[1], event.request.headers.get("range")));
  if (event.request.method === "POST" && u.origin === self.location.origin && u.pathname === "/app/share") return event.respondWith(shared(event.request));
  const r = event.request; if (r.method !== "GET") return;
  if (u.origin !== self.location.origin) { if (/^fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) event.respondWith(kept(r, true)); return; }
  if (r.mode === "navigate") { if (/^\/(app|go)(\/|$)/.test(u.pathname)) event.respondWith(page(r, u)); }
  else if (/^\/emoji\/(material(-colr)?|flat|film)[/.]/.test(u.pathname) || (u.pathname.startsWith("/beta/assets/") && !u.pathname.endsWith("/files.json"))) event.respondWith(kept(r, true));
  else if (/^\/uploads\/[a-f0-9]{64}\.(png|jpg|jpeg|gif|webp|avif|bmp|thumb|mp4|webm|mov|mkv|mp3|ogg|oga|opus|wav|m4a|weba)$/.test(u.pathname)) event.respondWith(media(r, u));
  else if (/^\/(src|js|emoji)\/|^\/(help\.json|ringtone\.mp3|manifest\.json)$|^\/api\/(avatar|group-avatar|server-avatar|server-banner|channel-avatar|hook-avatar)\//.test(u.pathname) && !r.headers.get("range")) event.respondWith(kept(r, false, u.pathname + (u.searchParams.has("still") ? "?still=1" : "")));
});

// ---------- without a connection ----------
// "Offline mode" (beta/src/lib/copy.ts, offline.ts) is on unless somebody turned it off. Without it the caches don't exist
// and everything goes to the network as before. "dialog-app": the app's own files; "dialog-media": pictures and voice.
const APP = "dialog-app", MEDIA = "dialog-media", SHELL = "/app-shell";
let off = false;   // turned off a moment ago: what is still under way must not make the copy anew
const box = async () => (!off && (await caches.has(APP)) && !off ? caches.open(APP) : null);
self.addEventListener("message", (e) => { if (e.data?.type === "offline") { off = !e.data.on; e.waitUntil(e.data.on ? pack().catch(() => {}) : caches.delete(APP)); } });
// The page and every file of the same version. The page is written last: a half-made set is never started.
let packing = null;
const pack = () => (packing ||= (async () => {
  const res = await fetch("/app", { cache: "no-store" }), html = await res.text(); if (!res.ok || !html.includes("/beta/assets/")) return;   // the old design is chosen
  if (off) return; const c = await caches.open(APP), old = await c.match(SHELL); if (old && (await old.text()) === html) return;
  const list = await (await fetch("/beta/assets/files.json", { cache: "no-store" })).json(); if ((html.match(/\/beta\/assets\/[^"]+/g) || []).some((f) => !list.includes(f))) return;   // caught in the middle of an update
  await Promise.all(list.map(async (f) => { if (await c.match(f)) return; const r = await fetch(f); if (!r.ok) throw new Error(f); await c.put(f, r); }));
  for (const f of ["/js/device-key.js", "/js/e2e.js", "/emoji/en.json", "/src/lil_dialog.webp"]) if (!(await c.match(f))) await fetch(f).then((r) => r.ok && c.put(f, r));
  await c.put(SHELL, new Response(html, { headers: res.headers }));
  for (const k of await c.keys()) { const p = new URL(k.url).pathname; if ((p.startsWith("/beta/assets/") && !list.includes(p)) || /^\/emoji\/(3d|move)[/.]/.test(p)) await c.delete(k); }
})().finally(() => { packing = null; }));
async function page(r, u) {
  const c = await box(), shell = c && (await c.match(SHELL)); if (!shell) return fetch(r);
  const go = /^\/go\/((?:dm|g|s)\/.+)$/.exec(u.pathname), copy = () => (u.pathname.startsWith("/go") ? Response.redirect(go ? "/app/" + go[1] + u.search : "/app") : shell);
  let late; const net = fetch(r).then((x) => (x.status >= 502 && x.status <= 504 ? copy() : x), copy);
  try { return await Promise.race([net, new Promise((ok) => { late = setTimeout(() => ok(copy()), 5000); })]); } finally { clearTimeout(late); }
}
// first: these never change under one name, so the copy is as good as the server's.
async function kept(r, first, key = r) {
  const c = await box(); if (!c) return fetch(r); const had = first && (await c.match(key)); if (had) return had;
  try { const x = await fetch(r); if (x.status === 200 || x.type === "opaque") await c.put(key, x.clone()).catch(() => {}); return x; } catch (e) { const y = await c.match(key); if (y) return y; throw e; }
}
// "Share" in another app, with Dialog installed as a web app: put aside for the page (beta/src/lib/share.ts).
async function shared(r) {
  try {
    const f = await r.formData(), c = await caches.open("dialog-share"); for (const k of await c.keys()) await c.delete(k);
    const text = [...new Set(["title", "text", "url"].map((k) => f.get(k)).filter((x) => typeof x === "string" && x.trim()))].join("\n"); if (text) await c.put("/shared/text", new Response(text));
    let i = 0; for (const x of f.getAll("files")) if (typeof x !== "string") await c.put("/shared/" + i++, new Response(x, { headers: { "Content-Type": x.type || "application/octet-stream", "x-name": encodeURIComponent(x.name) } }));
  } catch (e) { console.error(e); }
  return Response.redirect("/app?share=1", 303);
}
async function media(r, u) {
  const had = (await caches.has(MEDIA)) && (await (await caches.open(MEDIA)).match(u.pathname)); if (!had) return fetch(r);
  const m = /^bytes=(\d+)-(\d*)$/.exec(r.headers.get("range") || ""); if (!m) return had;
  const b = await had.blob(), a = Number(m[1]), z = Math.min(b.size - 1, m[2] ? Number(m[2]) : b.size - 1); if (a > z) return new Response("", { status: 416, headers: { "Content-Range": `bytes */${b.size}` } });
  return new Response(b.slice(a, z + 1), { status: 206, headers: { "Content-Type": had.headers.get("Content-Type") || "", "Content-Length": String(z - a + 1), "Content-Range": `bytes ${a}-${z}/${b.size}`, "Accept-Ranges": "bytes" } });
}
async function stretch(id, range) {
  const at = Number((/^bytes=(\d+)-/.exec(range || "") || [])[1] || 0), end = Number((/^bytes=\d+-(\d+)$/.exec(range || "") || [])[1] || 0), tabs = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  const r = await new Promise((ok) => {
    const late = setTimeout(() => ok(null), 240000);   // the browser gives up on us at five minutes
    for (const c of tabs) { const p = new MessageChannel(); p.port1.onmessage = (e) => { clearTimeout(late); ok(e.data); }; c.postMessage({ type: "stream", id, at, end }, [p.port2]); }
  });
  if (!r || !r.buf) return new Response("", { status: r && r.size ? 416 : 503, headers: r && r.size ? { "Content-Range": `bytes */${r.size}` } : {} });
  return new Response(r.buf, { status: 206, headers: { "Content-Type": r.type, "Content-Length": String(r.buf.byteLength), "Content-Range": `bytes ${at}-${at + r.buf.byteLength - 1}/${r.size}`, "Accept-Ranges": "bytes", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
}

self.addEventListener("push", (event) => {
  let data = {}; try { data = event.data.json(); } catch {}
  const isCall = data.kind === "call";
  const opts = {
    body: data.body || "", icon: data.icon || "/src/lil_dialog.webp", badge: "/src/lil_dialog.webp",
    tag: (isCall ? "call:" : data.kind === "msg" || !data.kind ? "msg:" : data.kind + ":") + (data.room || data.title || ""), renotify: true,
    requireInteraction: isCall, vibrate: isCall ? [400, 200, 400, 200, 400] : [120],
    actions: isCall ? (/^ru/i.test(self.navigator.language || "") ? [{ action: "accept", title: "Принять" }, { action: "decline", title: "Отклонить" }] : [{ action: "accept", title: "Answer" }, { action: "decline", title: "Decline" }]) : [],
    data: { room: data.room || "", kind: data.kind || "msg", link: data.link || "" },
  };
  event.waitUntil((async () => {
    const cls = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    if (!isCall && cls.some((c) => c.focused || c.visibilityState === "visible")) return; // не дублируем в фокусе
    return self.registration.showNotification(data.title || "Dialog", opts);
  })());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const d = event.notification.data || {}, autojoin = d.kind === "call";
  if (event.action === "decline") { event.waitUntil(fetch("/api/call/decline", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ room: d.room }) }).catch(() => {})); return; }
  event.waitUntil((async () => {
    // Every push carries a /go/… link and the server decides what it opens (see links.js). Both
    // designs live at the same addresses, so an open tab is told both ways: the app follows the
    // link, the old design opens the room.
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const tab = all.find((c) => /^\/(app|beta|login|signup|register|en|ru)(\/|$)/.test(new URL(c.url).pathname) && "focus" in c);
    if (tab) {
      if (d.link) tab.postMessage({ type: "open-link", link: d.link, room: d.room });
      if (d.room) tab.postMessage({ type: "open-room", room: d.room, autojoin });
      return tab.focus();
    }
    if (self.clients.openWindow) return self.clients.openWindow(d.link || "/app?room=" + encodeURIComponent(d.room || "") + (autojoin ? "&autojoin=1" : ""));
  })());
});
