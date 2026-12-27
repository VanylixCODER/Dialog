// Service worker — Web Push (звонки и сообщения), даже при закрытом приложении.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

// Playing a big file while it is still arriving (beta/src/files/stream.ts): the player asks for a stretch of
// /app/stream/<id>, the tab that is downloading the file hands over the bytes as soon as it has them.
self.addEventListener("fetch", (event) => {
  const u = new URL(event.request.url), m = u.origin === self.location.origin && /^\/app\/stream\/([\w-]{22})$/.exec(u.pathname);
  if (m) event.respondWith(stretch(m[1], event.request.headers.get("range")));
});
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
