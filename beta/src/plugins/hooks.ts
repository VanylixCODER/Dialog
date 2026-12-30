// What the screens know about plugins. Small on purpose: this is always loaded, the engine (engine.ts) only once something is
// installed. Whatever a plugin adds stands in this store; with none of them it is empty and nothing is drawn.
import { create } from "zustand";
import type { Msg, Room } from "../lib/types";

export type Fn = { $f: number };
export type Node = { k: string; c?: Node[]; [x: string]: unknown } | string | number;
export type Part = { key: string; plug: string; name: string; place: string; node: Node; opts: Record<string, unknown> };
export type MenuBit = { key: string; plug: string; where: string; text: string; icon?: string; run: (x: unknown) => unknown };
export type Cmd = { key: string; plug: string; plugName: string; name: string; about: string; run: (args: string) => Promise<unknown> };
// What a plugin says about one message: other words, a line under it, a colour, or "leave it out".
export type Mark = { text?: string; notes?: { plug: string; node: Node }[]; color?: string; hide?: boolean; by: string };
type State = { on: boolean; parts: Part[]; menus: MenuBit[]; cmds: Cmd[]; marks: Record<number, Mark>; before: ((text: string, room: string) => Promise<string | false>) | null; safe: number };
export const usePlug = create<State>(() => ({ on: false, parts: [], menus: [], cmds: [], marks: {}, before: null, safe: 0 }));

// The person's own answers about plugins (what one may do, removing one) must never be touched by a plugin: while such a
// window is open their styles and changes to the page are off.
export const guard = () => { usePlug.setState((s) => ({ safe: s.safe + 1 })); return () => usePlug.setState((s) => ({ safe: s.safe - 1 })); };
export const menuOf = (where: string) => usePlug.getState().menus.filter((m) => m.where === where);
export const pressFn = { run: (_plug: string, _f: Fn, ..._a: unknown[]) => {} };   // set by the engine
export const plain = (m: Msg, me: string) => ({ id: m.id, text: m.text, type: m.type, from: { login: m.fromLogin || "", name: m.name }, mine: m.fromLogin === me, at: m.ts, chat: m.room, ...(m.replyTo ? { reply: { id: m.replyTo, name: m.replyName || "", text: m.replyText || "" } } : {}) });
export const plainRoom = (r: Room | undefined) => (r ? { id: r.room, name: r.name, kind: r.kind, canWrite: r.can.post } : null);
