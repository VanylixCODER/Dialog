// Servers in the app: what the list and the settings need to know about rights and channels. The server decides
// everything again (servers.js); this only says what to show.
import { create } from "zustand";
import type { Channel, Server } from "./types";

export const PERM = { manage: 1, channels: 2, roles: 4, hooks: 8, messages: 16, kick: 32, ban: 64, invite: 128, write: 256, join: 512, all: 1024, voice: 2048, admin: 4096 } as const;
export type Perm = keyof typeof PERM;
export const VOICE_MAX = 16;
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
// Channels in the order of the list, in groups: the ones without a category first, then each category as it first appears.
export function groupsOf(s: Server): { key: string; name: string; voice?: boolean; list: Channel[] }[] {
  const free = s.channels.filter((c) => !c.cat), out = [{ key: "text", name: "", voice: false, list: free.filter((c) => !c.voice) }, { key: "voice", name: "", voice: true, list: free.filter((c) => c.voice) }] as ReturnType<typeof groupsOf>;
  for (const c of s.channels) if (c.cat) { const g = out.find((x) => x.name === c.cat); if (g) g.list.push(c); else out.push({ key: "c:" + c.cat, name: c.cat, list: [c] }); }
  return out;
}

// Which webhook bot I'm writing as, per channel. Gone after a reload, so nobody goes on writing as one by accident.
export const usePersona = create<Record<string, number>>(() => ({}));
export const setPersona = (room: string, id: number) => usePersona.setState({ [room]: id });

// The members beside a channel: open by itself on a computer, until somebody closes it.
const MK = "dialog_members"; export const membersOpen = () => localStorage.getItem(MK) !== "0", setMembers = (on: boolean) => localStorage.setItem(MK, on ? "1" : "0");
// Where you were in a server last, so that opening it again leads back there.
const LK = "dialog_server_last", lasts = (): Record<string, string> => { try { return JSON.parse(localStorage.getItem(LK) || "{}"); } catch { return {}; } };
export const setLast = (id: string, link: string) => localStorage.setItem(LK, JSON.stringify({ ...lasts(), [id]: link }));
export const lastOf = (s: Server) => s.channels.find((c) => c.link === lasts()[s.id]) || s.channels.find((c) => !c.voice && !c.locked) || s.channels.find((c) => !c.voice);
