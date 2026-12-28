// Passing something on: a message, a file from Downloads, or what another app shared into Dialog. Pick as many people,
// groups and server channels as you like, add a few words, send once.
import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, File as FileIcon, Forward, Link2, Search, SendHorizontal, X } from "lucide-react";
import { forward, send, toast, useStore } from "../lib/store";
import { go } from "../lib/router";
import { useT, type Key } from "../lib/i18n";
import { size } from "../lib/format";
import type { Msg } from "../lib/types";
import type { Shared } from "../lib/share";
import { Avatar, Empty, Spinner } from "../ui/ui";
import { OPEN } from "../ui/Glide";
import { useSorted } from "./Sidebar";
import { ChIcon } from "./ServerList";

type To = { room: string; link: string; name: string; sub: string; ava: React.ComponentProps<typeof Avatar>; mark?: React.ReactNode };
const KIND: Record<string, Key> = { image: "photo", video: "video", voice: "voice", sticker: "sticker", file: "file" };
export function Share({ m, run, shared, shut }: { m?: Msg; run?: (room: string) => Promise<unknown>; shared?: Shared; shut: () => void }) {
  const t = useT(), chats = useSorted(), servers = useStore((s) => s.servers), friends = useStore((s) => s.people.friends), me = useStore((s) => s.me!.login), [q, setQ] = useState(""), [on, setOn] = useState<To[]>([]), [note, setNote] = useState(""), [busy, setBusy] = useState(false);
  const f = q.trim().toLowerCase();
  const parts = useMemo(() => {
    const has = (s: string) => s.toLowerCase().includes(f), known = new Set(chats.map((c) => c.login));
    const l: { key: string; title: string; list: To[] }[] = [
      { key: "chats", title: t("chats"), list: chats.filter((c) => (c.kind !== "channel" || c.owner) && has(c.name + " " + (c.login || ""))).map((c) => ({ room: c.room, link: c.link, name: c.name, sub: c.login ? "\u200e@" + c.login : t(c.kind === "channel" ? "channel" : "group"), ava: { login: c.login, group: c.id, channel: c.kind === "channel", name: c.name } })) },
      { key: "friends", title: t("friends"), list: friends.filter((p) => !known.has(p.login) && has(p.name + " " + p.login)).map((p) => ({ room: "@dm:" + [me, p.login].sort().join("~"), link: "/app/dm/" + p.login, name: p.name, sub: "\u200e@" + p.login, ava: { login: p.login, name: p.name } })) },
      ...servers.map((s) => ({ key: s.id, title: s.name, list: s.channels.filter((c) => c.write && !c.voice && !c.locked && has(c.name + " " + s.name)).map((c) => ({ room: c.room, link: c.link, name: c.name, sub: s.name, ava: { server: s.id, name: s.name }, mark: <ChIcon c={c} size={15}><span>#</span></ChIcon> })) }))];
    return l.filter((x) => x.list.length);
  }, [chats, servers, friends, f, me, t]);
  const has = (r: string) => on.some((x) => x.room === r), flip = (x: To) => { setOn((l) => (has(x.room) ? l.filter((y) => y.room !== x.room) : [...l, x])); if (f) setQ(""); };
  const go2 = async () => {
    if (busy || !on.length) return; setBusy(true); let n = 0;
    // One upload serves every chat it goes to.
    const once = (shared?.files || []).map(() => ({}));
    for (const x of on) {
      if (shared) { if (shared.files.length) shared.files.forEach((file, i) => send(x.room, { file, once: once[i], text: i ? "" : shared.text })); else send(x.room, { text: shared.text }); }
      else if (!(run ? await run(x.room) : await forward(x.room, m!.id))) continue;
      n++; if (note.trim()) send(x.room, { text: note });
    }
    setBusy(false); if (!n) return; shut(); if (n === 1 && shared) go(on[0].link); else toast({ kind: "ok", title: t(shared ? "share_ok" : "forwarded_ok"), body: on.map((x) => x.name).slice(0, 4).join(", ") + (on.length > 4 ? "…" : "") });
  };
  return (
    <div className="share">
      <What m={m} shared={shared} />
      <label className="find-in"><Search size={16} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("share_find")} aria-label={t("share_find")} autoComplete="off" /></label>
      <div className="share-on" data-any={on.length > 0 || undefined}><AnimatePresence initial={false}>{on.map((x) => <motion.button key={x.room} type="button" layout initial={{ opacity: 0, scale: 0.5 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.5 }} transition={OPEN} aria-label={`${t("remove")}: ${x.name}`} onClick={() => flip(x)}><Avatar {...x.ava} size={22} /><span>{x.mark && "# "}{x.name}</span><X size={14} /></motion.button>)}</AnimatePresence></div>
      <div className="choose">{parts.map((p) => <div key={p.key} role="group" aria-label={p.title}><h4>{p.title}</h4>{p.list.map((x) => <button key={x.room} type="button" role="checkbox" aria-checked={has(x.room)} className="person" onClick={() => flip(x)}><Avatar {...x.ava} size={38} /><span><b>{x.mark}{x.name}</b><small>{x.sub}</small></span><i className="tick">{has(x.room) && <Check size={14} />}</i></button>)}</div>)}{!parts.length && <Empty title={t("nothing_found")} />}</div>
      <div className="share-end"><input className="plain" value={note} maxLength={2000} placeholder={t("share_note")} aria-label={t("share_note")} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) void go2(); }} /><button type="button" className="btn primary" disabled={!on.length || busy || (shared && !shared.ready)} onClick={() => void go2()}>{busy ? <Spinner /> : <SendHorizontal size={17} />}{shared && !shared.ready ? shared.pct + "%" : on.length > 1 ? t("share_go_n", { n: on.length }) : t("send")}</button></div>
    </div>
  );
}
// What is being passed on, so nobody sends the wrong thing.
function What({ m, shared }: { m?: Msg; shared?: Shared }) {
  const t = useT(), pic = shared?.files.length === 1 && /^image\//.test(shared.files[0].type) ? shared.files[0] : null, [url, setUrl] = useState("");
  useEffect(() => { if (!pic) return; const u = URL.createObjectURL(pic); setUrl(u); return () => URL.revokeObjectURL(u); }, [pic]);
  if (m) { const k = KIND[m.type]; return <div className="share-what">{m.type === "image" && m.media ? <img src={m.media} alt="" /> : <i><Forward size={18} /></i>}<span><b>{m.name}</b><small>{m.text || m.mediaName || (k ? t(k) : "")}</small></span></div>; }
  if (!shared) return null; const n = shared.names.length, link = /^\s*https?:\/\/\S+\s*$/.test(shared.text);
  return <div className="share-what">{pic && url ? <img src={url} alt="" /> : <i>{n ? <FileIcon size={18} /> : <Link2 size={18} />}</i>}<span>{n > 0 && <b>{n === 1 ? shared.names[0].name : t("share_files", { n })}</b>}{n > 0 && <small>{size(shared.names.reduce((a, x) => a + x.size, 0))}</small>}{shared.text && (n ? <small>{shared.text}</small> : <span className={link ? "link" : undefined}>{shared.text}</span>)}</span></div>;
}
