// Web push on this device. What gets sent, and whether, is decided on the server.
import { api } from "./api";

const can = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const sub = async () => (await navigator.serviceWorker.ready).pushManager.getSubscription();
export async function pushState(): Promise<"on" | "off" | "blocked" | "none"> {
  if (!can) return "none"; if (Notification.permission === "denied") return "blocked";
  return Notification.permission === "granted" && (await Promise.race([sub(), new Promise<null>((ok) => setTimeout(() => ok(null), 2000))])) ? "on" : "off";
}
export async function pushOn(key: string) {
  if ((await Notification.requestPermission()) !== "granted") return;
  const bytes = Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(key.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
  const s = (await sub()) || (await (await navigator.serviceWorker.ready).pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes }));
  await api("/api/push/subscribe", s.toJSON());
}
export async function pushOff() { await (await sub())?.unsubscribe(); }
// The browser may have replaced the subscription, or another account signed in here.
export async function pushRefresh() { if ((await pushState()) === "on") { const s = await sub(); if (s) await api("/api/push/subscribe", s.toJSON()).catch(() => {}); } }
