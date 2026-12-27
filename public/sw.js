// Service worker — Web Push (звонки и сообщения), даже при закрытом приложении.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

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
