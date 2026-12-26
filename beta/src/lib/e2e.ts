// Secret DMs use the classic app's crypto module as is (same device key, same envelopes).
import { api } from "./api";
type Dev = { deviceId: string; spki: string };
type Core = { available(): boolean; deviceId(): string; spki(): Promise<string>; encrypt(t: string, d: Dev[]): Promise<string>; decrypt(e: string): Promise<string | null>; fingerprint(s: string[]): Promise<string> };
let core: Promise<Core | null> | null = null;
const load = () => (core ||= new Promise((ok) => {
  const s = document.createElement("script"); s.src = "/js/e2e.js";
  s.onload = () => { const c = (window as any).E2E as Core | undefined; ok(c && c.available() ? c : null); }; s.onerror = () => { core = null; ok(null); };
  document.head.appendChild(s);
}));
const rooms = (): Set<string> => { try { return new Set(JSON.parse(localStorage.getItem("dialog_secret") || "[]")); } catch { return new Set(); } };
export const isSecret = (room: string) => rooms().has(room);
export function setSecret(room: string, on: boolean) { const r = rooms(); on ? r.add(room) : r.delete(room); localStorage.setItem("dialog_secret", JSON.stringify([...r])); }
const devices = async (login: string) => (await api<{ devices: Dev[] }>("/api/e2e/keys/" + login)).devices;
export async function publishKey() { const c = await load(); if (c) await api("/api/e2e/keys", { deviceId: c.deviceId(), pubkey: await c.spki() }).catch(() => {}); return !!c; }
export const peerReady = async (login: string) => (await publishKey()) && (await devices(login)).length > 0;
// Throws rather than ever letting plain text through.
export async function encrypt(text: string, me: string, peer: string) {
  const c = await load(); if (!c) throw new Error("no crypto");
  const theirs = await devices(peer); if (!theirs.length) throw new Error("no devices");
  return c.encrypt(text, [...(await devices(me)), ...theirs]);
}
const plain = new Map<string, Promise<string | null>>();
export function decrypt(env: string) { let p = plain.get(env); if (!p) plain.set(env, (p = load().then((c) => (c ? c.decrypt(env) : null)))); return p; }
export const remember = (env: string, text: string) => plain.set(env, Promise.resolve(text));
export async function safetyNumber(me: string, peer: string) { const c = await load(); return c ? c.fingerprint([...(await devices(me)), ...(await devices(peer))].map((d) => d.spki)) : ""; }
