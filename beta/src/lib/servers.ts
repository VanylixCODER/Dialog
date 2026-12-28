// Servers in the app: what the list and the settings need to know about rights and channels. The server decides
// everything again (servers.js); this only says what to show.
import { create } from "zustand";
import { t } from "./i18n";
import type { Cat, Channel, Server } from "./types";

export const PERM = { manage: 1, channels: 2, roles: 4, hooks: 8, messages: 16, kick: 32, ban: 64, invite: 128, write: 256, join: 512, all: 1024, voice: 2048, admin: 4096 } as const;
export type Perm = keyof typeof PERM;
export const can = (s: { perms: number } | undefined, p: Perm) => !!s && !!(s.perms & PERM[p]);
// Any of the rights that open the settings window.
export const runs = (s: { perms: number }) => !!(s.perms & (PERM.manage | PERM.channels | PERM.roles | PERM.hooks | PERM.kick | PERM.ban));
export const isChannel = (room: string) => room.startsWith("@ch:");
export function findChannel(servers: Server[], room: string): { s: Server; c: Channel } | null {
  if (!isChannel(room)) return null;
  for (const s of servers) { const c = s.channels.find((x) => x.room === room); if (c) return { s, c }; } return null;
}
// What counts in the number on the tab and the app's icon: only what you asked to be told about.
export const counts = (s: Server, c: Channel) => (c.muted || s.level === "none" ? 0 : s.level === "all" ? c.unread : c.pings);
export const serverCount = (l: Server[]) => l.reduce((a, s) => a + s.channels.reduce((n, c) => n + counts(s, c), 0), 0);
// A heading's name. The two a server starts with follow the reader's language until somebody renames them.
export const catName = (k: Cat) => k.name || t(k.std === "voice" ? "sv_voice" : "sv_text");
export type Group<C> = { key: string; id: number | null; cat?: Cat; list: C[] };
// Channels as the list shows them: first the ones without a heading, then every heading in its order.
export function grouped<C>(cats: Cat[], channels: C[], of: (c: C) => number | null | undefined): Group<C>[] {
  const has = new Set(cats.map((k) => k.id));
  return [{ key: "free", id: null, list: channels.filter((c) => !has.has(of(c) || 0)) }, ...cats.map((k) => ({ key: "c" + k.id, id: k.id, cat: k, list: channels.filter((c) => of(c) === k.id) }))];
}
export const groupsOf = (s: Server) => grouped(s.cats || [], s.channels, (c) => c.in);
// ---------- the order of things: what "move up" and dragging send ----------
export type Layout = { cats: number[]; channels: { id: number; cat: number | null }[] };
export const layoutOf = <C extends { id: number | string }>(cats: Cat[], channels: C[], of: (c: C) => number | null | undefined): Layout => ({ cats: cats.map((k) => k.id), channels: grouped(cats, channels, of).flatMap((g) => g.list.map((c) => ({ id: Number(c.id), cat: g.id }))) });
// `before`: the channel it lands above; null = the end of that heading.
export function moveTo(l: Layout, id: number, cat: number | null, before: number | null): Layout {
  if (before === id) return l; const rest = l.channels.filter((c) => c.id !== id), one = { id, cat }, i = before === null ? -1 : rest.findIndex((c) => c.id === before);
  return { ...l, channels: i < 0 ? [...rest, one] : [...rest.slice(0, i), one, ...rest.slice(i)] };
}
// One place up or down; at the edge of a heading it goes over into the next one. null = nowhere left to go.
export function step(l: Layout, id: number, up: boolean): Layout | null {
  const heads = [null, ...l.cats], me = l.channels.find((c) => c.id === id)!, mates = l.channels.filter((c) => c.cat === me.cat), i = mates.indexOf(me), h = heads.indexOf(me.cat);
  if (up) { if (i) return moveTo(l, id, me.cat, mates[i - 1].id); return h ? moveTo(l, id, heads[h - 1], null) : null; }
  if (i < mates.length - 1) return moveTo(l, id, me.cat, mates[i + 2]?.id ?? null);
  return h < heads.length - 1 ? moveTo(l, id, heads[h + 1], l.channels.find((c) => c.cat === heads[h + 1])?.id ?? null) : null;
}
export const stepCat = (l: Layout, id: number, up: boolean): Layout | null => { const cats = [...l.cats], i = cats.indexOf(id), j = i + (up ? -1 : 1); if (j < 0 || j >= cats.length) return null; [cats[i], cats[j]] = [cats[j], cats[i]]; return { ...l, cats }; };

// Which webhook bot I'm writing as, per channel. Gone after a reload, so nobody goes on writing as one by accident.
export const usePersona = create<Record<string, number>>(() => ({}));
export const setPersona = (room: string, id: number) => usePersona.setState({ [room]: id });

// The members beside a channel: open by itself on a computer, until somebody closes it.
const MK = "dialog_members"; export const membersOpen = () => localStorage.getItem(MK) !== "0", setMembers = (on: boolean) => localStorage.setItem(MK, on ? "1" : "0");
// Where you were in a server last, so that opening it again leads back there.
const LK = "dialog_server_last", lasts = (): Record<string, string> => { try { return JSON.parse(localStorage.getItem(LK) || "{}"); } catch { return {}; } };
export const setLast = (id: string, link: string) => localStorage.setItem(LK, JSON.stringify({ ...lasts(), [id]: link }));
export const lastOf = (s: Server) => s.channels.find((c) => c.link === lasts()[s.id]) || s.channels.find((c) => !c.voice && !c.locked) || s.channels.find((c) => !c.voice);
// A colour of its own for whatever has no banner: always the same for the same name.
export const hue = (name: string) => [...name].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
