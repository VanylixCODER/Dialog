export type Status = "online" | "dnd" | "invisible" | "offline";
export type Last = { type: string; text: string; mediaName: string | null; ts?: number; name?: string; from?: string };   // name, from: who started a call
export type Chat = { room: string; link: string; kind: "dm" | "group" | "channel"; name: string; login?: string; id?: string; bot?: boolean; status?: Status; owner?: boolean; last: Last | null; ts: number; unread: number; mention?: boolean; pinned: boolean; muted: boolean; call: number; nsfw?: boolean };
// A server and its channels, as the list draws them. perms: a sum of PERM (lib/servers.ts); cat: the category.
export type Channel = { id: string; room: string; link: string; voice: boolean; name: string; topic: string | null; cat: string | null; in?: number | null; stage?: boolean; seats?: number; speaks?: boolean; closed: boolean; write: boolean; join: boolean; unread: number; pings: number; ts: number; muted: boolean; people: { login: string; name: string; on?: boolean }[];   // in: the heading it stands under; stage: an auditorium, where speaks = I needn't ask, people.on = speaking now; seats: 0 = no limit
  emoji: string; pic: boolean; nsfw?: boolean; locked?: boolean; own?: string };   // icon: an emoji or a picture; locked: 18+ and I never said how old I am; own: whose personal voice channel
export type Cat = { id: number; name: string | null; std: "text" | "voice" | null };   // a heading; std: one a server starts with, named in the reader's language until somebody renames it
export type Server = { id: string; name: string; about: string; members: number; online?: number; pic: boolean; banner: boolean; nsfw?: boolean; owner: boolean; cats?: Cat[]; perms: number; level: "all" | "mentions" | "none"; channels: Channel[] };
export type Person = { login: string; name: string; bot?: boolean; status?: Status };
export type Invite = { id: number; groupId: string; name: string; channel: boolean; from: string; fromName: string };
export type Asked = { server: string; name: string; from: string; fromName: string };   // somebody asked me into a server
export type People = { friends: Person[]; incoming: Person[]; sent: Person[]; blocked: Person[]; invites: Invite[]; asks: Asked[] };
export type Notif = { id: number; kind: "mention" | "reply" | "call" | "friend" | "invite" | "feedback" | "medal" | "plugin" | "copied" | "signin"; actor: string | null; room: string | null; messageId: number | null; title: string; body: string; link: string; at: number; read: boolean };
export type Msg = {
  id: number; localId?: string; room: string; fromLogin: string | null; hook?: number | null; name: string; ts: number; type: string; text: string; media?: string | null; mediaName?: string | null; mediaSize?: number | null;
  reactions?: Record<string, string[]>; edited?: boolean; replyTo?: number | null; replyName?: string | null; replyType?: string | null; replyText?: string | null; fwdFrom?: string | null; fwdName?: string | null;
  buttons?: { t: string; u?: string; d?: string }[][] | null;
  once?: { seen?: boolean; gone?: boolean; by?: { login: string; name: string }[] };   // type "once" (mediaName: image, video or audio): whether I opened it; on mine, who did
  // hook: written by a webhook bot (then there is no fromLogin)
  state?: "sending" | "failed"; error?: string; progress?: number; blob?: string;   // only on messages of mine not confirmed yet
};
export type Can = { post: boolean; why: string; call: boolean; pin: boolean; manage: boolean; invite: boolean; moderate: boolean; hooks?: boolean; all?: boolean; voice?: boolean; asOnly?: boolean };   // asOnly: I may write here only as a webhook bot
export type Pinned = { id: number; name: string; type: string; text: string; mediaName: string | null } | null;
export type Room = {
  room: string; link: string; kind: "dm" | "group" | "channel" | "server"; name: string; login?: string; id?: string; bot?: boolean; status?: Status; about?: string; accountStatus?: string; owner?: string; isPublic?: boolean;
  nsfw?: boolean; emoji?: string; pic?: string; voice?: boolean; stage?: boolean; server?: { id: string; name: string; pic: boolean; banner: boolean }; hooks?: { id: number; name: string }[];   // kind "server": a channel in one
  members?: (Person & { status: Status; color?: string; role?: string })[]; can: Can; msgs: Msg[]; more: boolean; newer: boolean; pinned: Pinned; marks: Record<string, { delivered: number; seen: number }>; favs: number[]; autoClearMs: number; focus: number; focusTick?: number; readTo?: number; commands?: { command: string; description: string }[]; miniApp?: string; mine?: boolean;   // a bot: its mini app, and whether I made it
};
export type Push = { dm?: boolean; group?: boolean; mention?: boolean; call?: boolean; friend?: boolean; invite?: boolean; preview?: boolean; alerts?: boolean; muted?: Record<string, number>; quiet?: { on: boolean; from: string; to: string; tz: number } | null };
export type Prefs = { friendReq: "everyone" | "fof" | "nobody"; groupAdd: boolean; groupAuto: boolean; readReceipts: boolean; dmOpen: boolean };
export type Me = { login: string; name: string; description: string; status: Status; activity: string; accountStatus: string; admin: boolean; adult: boolean | null };
