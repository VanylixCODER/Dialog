// One way to one device: a direct data channel, or, if the two networks don't allow that, through our server
// (shares.js passes the bytes on and keeps nothing). Whoever uses a link can't tell which it is.
// The relay for calls is left alone on purpose: its free allowance is small and one film would use it up.
import { on, socket } from "../lib/store";
import { api } from "../lib/api";

export type Data = string | ArrayBuffer;
export type Link = { sid: string; id: string; direct: boolean; send(d: Data): Promise<void>; close(): void; onData: (d: Data) => void; onClose: () => void };
type Ends = Map<string, L>;
const links: Ends = new Map(), key = (id: string, sid: string) => id + "|" + sid;
let accept: (l: Link) => void = () => {}; export const whenAsked = (f: (l: Link) => void) => { accept = f; };
const tell = (ev: string, d: object, data?: Data): Promise<any> => new Promise((ok) => { const s = socket(); if (!s?.connected) return ok({ gone: true }); s.timeout(25000).emit(ev, ...(data === undefined ? [d] : [d, data]), (e: unknown, r: any) => ok(e ? { gone: true } : r || {})); });
export { tell };

let ice: RTCIceServer[] | null = null;
async function finders() {
  if (!ice) try { const r = await api<{ iceServers: RTCIceServer[] }>("/api/ice"); ice = r.iceServers.map((s) => ({ urls: [s.urls].flat().filter((u) => u.startsWith("stun:")) })).filter((s) => s.urls.length); } catch { /* the usual one */ }
  return [...(ice || []), { urls: "stun:stun.l.google.com:19302" }];
}
const relayOnly = () => localStorage.getItem("dialog_files_relay") === "1", rest = (ms: number) => new Promise((r) => setTimeout(r, ms));

class L implements Link {
  // What arrives before anyone listens waits for them.
  early: Data[] = []; hear: ((d: Data) => void) | null = null;
  get onData() { return this.hear || ((d: Data) => { this.early.push(d); }); } set onData(f) { this.hear = f; this.early.splice(0).forEach(f); }
  direct = true; onClose: () => void = () => {};
  pc: RTCPeerConnection | null = null; ch: RTCDataChannel | null = null; queue: RTCIceCandidateInit[] = []; shut = false; flying = 0; room: (() => void)[] = []; opened: () => void = () => {}; ready = new Promise<void>((ok) => { this.opened = ok; }); chain: Promise<unknown> = Promise.resolve(); lost = 0;
  constructor(public id: string, public sid: string) { links.set(key(id, sid), this); }
  async call() {
    if (!relayOnly() && typeof RTCPeerConnection !== "undefined") {
      await this.make(); this.use(this.pc!.createDataChannel("file")); await this.pc!.setLocalDescription(); this.say({ description: this.pc!.localDescription });
      await Promise.race([this.ready, rest(12000)]); if (this.shut) throw new Error("closed"); if (this.ch?.readyState === "open") return this;
      this.pc?.close(); this.pc = null; this.ch = null;
    }
    this.direct = false;
    for (let i = 0; ; i++) { const r = await tell("share-relay", { id: this.id, to: this.sid }, "hello"); if (this.shut) throw new Error("closed"); if (!r.gone && !r.wait && !r.error) return this; if (!r.wait || i > 3) { this.close(); throw new Error("gone"); } await rest(1500); }
  }
  async make() {
    const pc = (this.pc = new RTCPeerConnection({ iceServers: await finders() })); pc.onicecandidate = ({ candidate }) => { if (candidate) this.say({ candidate }); }; pc.ondatachannel = (e) => this.use(e.channel);
    pc.onconnectionstatechange = () => { clearTimeout(this.lost); if (pc !== this.pc || !this.direct) return; if (pc.connectionState === "failed" && this.ch?.readyState === "open") this.close(); else if (pc.connectionState === "disconnected") this.lost = window.setTimeout(() => this.close(), 9000); };
  }
  say(data: unknown) { void tell("share-signal", { id: this.id, to: this.sid, data }).then((r) => { if (r.gone && this.ch?.readyState !== "open") this.close(); }); }
  use(ch: RTCDataChannel) {
    this.ch = ch; ch.binaryType = "arraybuffer"; ch.bufferedAmountLowThreshold = 1 << 20; ch.onbufferedamountlow = () => this.room.splice(0).forEach((f) => f());
    ch.onmessage = (e) => this.onData(e.data); ch.onclose = () => { if (this.direct && ch === this.ch) this.close(); }; const up = () => { this.opened(); if (this.answering) { this.answering = false; accept(this); } }; if (ch.readyState === "open") up(); else ch.onopen = up;
  }
  answering = false;
  signal(d: any) {
    this.chain = this.chain.then(async () => {
      if (d.description?.type === "offer") { this.answering = true; await this.make(); await this.pc!.setRemoteDescription(d.description); await this.pc!.setLocalDescription(); this.say({ description: this.pc!.localDescription }); for (const c of this.queue.splice(0)) await this.pc!.addIceCandidate(c).catch(() => {}); }
      else if (d.description) { await this.pc?.setRemoteDescription(d.description); for (const c of this.queue.splice(0)) await this.pc?.addIceCandidate(c).catch(() => {}); }
      else if (d.candidate) { if (this.pc?.remoteDescription) await this.pc.addIceCandidate(d.candidate).catch(() => {}); else this.queue.push(d.candidate); }
    }).catch(() => {});
  }
  // Resolves when there's room for more. Everything arrives in the order of the calls: short messages never wait here.
  // Through the server the bytes share the connection the chat uses, so only as much is on the way as that connection
  // carries quickly.
  win = 2;
  async send(d: Data): Promise<void> {
    if (this.shut) throw new Error("closed");
    if (this.direct) { const ch = this.ch!; if (ch.readyState !== "open") throw new Error("closed"); ch.send(d as any); while (typeof d !== "string" && ch.bufferedAmount > 4 << 20 && !this.shut) await new Promise<void>((ok) => { this.room.push(ok); setTimeout(ok, 2000); }); return; }
    while (typeof d !== "string" && this.flying >= Math.floor(this.win) && !this.shut) await new Promise<void>((ok) => this.room.push(ok));
    if (this.shut) throw new Error("closed");
    this.flying++; const at = performance.now();
    void tell("share-relay", { id: this.id, to: this.sid }, d).then((r) => { this.flying--; const ms = performance.now() - at; this.win = ms < 400 ? Math.min(16, this.win + 0.5) : ms > 1000 ? Math.max(1, this.win / 2) : this.win; if (r.gone || r.wait || r.error) this.close(); this.room.splice(0).forEach((f) => f()); });
  }
  close() { if (this.shut) return; this.shut = true; clearTimeout(this.lost); if (links.get(key(this.id, this.sid)) === this) links.delete(key(this.id, this.sid)); this.room.splice(0).forEach((f) => f()); this.opened(); try { this.pc?.close(); } catch { /* already */ } this.onClose(); }
}
export const connect = (id: string, sid: string): Promise<Link> => new L(id, sid).call();
export const linked = (id: string, sid: string) => links.has(key(id, sid));
export const closeAll = () => { for (const l of [...links.values()]) l.close(); };

on("share-signal", ({ id, from, data }) => { let l = links.get(key(id, from)); if (data?.description?.type === "offer") { l?.close(); l = new L(id, from); } l?.signal(data); });
// The answer goes back once the bytes are taken in, which is what holds the sender to our pace.
on("share-relay", ({ id, from }, data: Data, ack: (r?: object) => void) => {
  let l = links.get(key(id, from));
  if (data === "hello") { l?.close(); l = new L(id, from); l.direct = false; accept(l); return ack({}); }
  if (l && !l.direct) l.onData(data); ack({});
});
