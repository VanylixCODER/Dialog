import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Camera, SquareSlash, Check, FileText, HardDriveUpload, ImageIcon, Keyboard, Lock, Paperclip, Pencil, Puzzle, Reply, SendHorizontal, Smile, UserRound, VenetianMask, X } from "lucide-react";
import { ui } from "../lib/sound";
import { limitOf, act, emit, fail, preview, reload, send, setAtBottom, toast, useStore } from "../lib/store";
import { api, ApiError } from "../lib/api";
import { getLang, useT, type Key } from "../lib/i18n";
import { mediaLink } from "../lib/links";
import { Emo, useEmoji } from "../lib/emoji";
import { byName, find, load as loadEmoji, ready as emojiReady, swap } from "../../../public/js/emoji-find.js";
import { size } from "../lib/format";
import { isSecret } from "../lib/e2e";
import { setPersona, usePersona } from "../lib/servers";
import type { Msg, Room } from "../lib/types";
import { openDialog } from "./Dialogs";
import { Avatar, cx, IconBtn, openMenu, Sheet, usePhone } from "../ui/ui";
import { remember, shell } from "../files/disk";
import { Picker } from "./Emoji";
import { canEdit, editable, hasCamera, openStudio } from "../edit/open";
import { menuOf, usePlug } from "../plugins/hooks";
import { Slot } from "../plugins/Slot";
import { OneSwitch } from "./Once";
import { MicButton, RecBar, useRecorder } from "./Recorder";

export type Mode = { kind: "reply" | "edit"; m: Msg } | null;
type Pend = { id: number; file: File; url?: string };
let pid = 0;
// How tall the phone's own keyboard is, so that the emoji panel takes exactly its place.
let tallest = { w: 0, h: 0 };
const keyboard = { get h() { return Math.max(240, Math.min(innerHeight * 0.55, Number(localStorage.getItem("dialog_kb")) || 290)); }, watch() { const v = visualViewport; if (!v || v.scale > 1.01) return; if (tallest.w !== v.width) tallest = { w: v.width, h: 0 }; tallest.h = Math.max(tallest.h, v.height); const k = tallest.h - v.height; if (k > 180 && document.activeElement?.matches("textarea, input")) localStorage.setItem("dialog_kb", String(Math.round(k))); } };
visualViewport?.addEventListener("resize", keyboard.watch); keyboard.watch();
// Unsent text survives switching chats and reloading the tab.
const drafts = { get: (r: string) => sessionStorage.getItem("draft:" + r) || "", set: (r: string, v: string) => (v ? sessionStorage.setItem("draft:" + r, v) : sessionStorage.removeItem("draft:" + r)) };

export function Composer({ room, mode, setMode }: { room: Room; mode: Mode; setMode: (m: Mode) => void }) {
  return room.can.post ? <Box room={room} mode={mode} setMode={setMode} /> : <Cant room={room} />;
}
function Cant({ room }: { room: Room }) {
  const t = useT(), w = room.can.why, v = { name: room.name }, target = room.login;
  const friend = (action: string) => act(api("/api/friend", { target, action })).then(() => reload());
  const text: Record<string, Key> = { channel: "why_channel", blocked: "why_blocked", unavailable: "why_unavailable", not_friends: "why_not_friends", requested: "why_requested", incoming: "why_incoming", closed: "why_closed", role: "sv_cant" };
  return (
    <div className="cant"><p>{t(text[w] || "why_unavailable", v)}</p>
      {w === "blocked" && <button type="button" className="btn small" onClick={() => act(api("/api/relations", { target, action: "unblock" })).then(() => reload())}>{t("unblock")}</button>}
      {w === "not_friends" && <button type="button" className="btn primary small" onClick={() => friend("request")}>{t("add_friend")}</button>}
      {w === "requested" && <button type="button" className="btn small" onClick={() => friend("cancel")}>{t("cancel_request")}</button>}
      {w === "incoming" && <><button type="button" className="btn primary small" onClick={() => friend("accept")}>{t("accept")}</button><button type="button" className="btn small" onClick={() => friend("decline")}>{t("decline")}</button></>}
    </div>
  );
}

type Sug = { key: string; login?: string; emoji?: string; label: string; sub: string; put: string };
function Box({ room, mode, setMode }: { room: Room; mode: Mode; setMode: (m: Mode) => void }) {
  const t = useT(), phone = usePhone(), me = useStore((s) => s.me!), maxFile = useStore((s) => s.maxFile), [text, setText] = useState(() => drafts.get(room.room)), [files, setFiles] = useState<Pend[]>([]), [raw, setRaw] = useState(false), [pick, setPick] = useState(false), [over, setOver] = useState(false), [caret, setCaret] = useState(0), [sel, setSel] = useState(0), [shut, setShut] = useState(""), [warn, setWarn] = useState(false), [emo, setEmo] = useState(emojiReady), [quiet, setQuiet] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null), media = useRef<HTMLInputElement>(null), any = useRef<HTMLInputElement>(null), root = useRef<HTMLDivElement>(null), typed = useRef(0), secret = room.kind === "dm" && isSecret(room.room), filesRef = useRef(files); filesRef.current = files;
  const edit = mode?.kind === "edit" ? mode.m : null, reply = mode?.kind === "reply" ? mode.m : null;
  // Writing as a webhook bot of this channel instead of yourself.
  const pid2 = usePersona((s) => s[room.room]), as = room.hooks?.find((h) => h.id === pid2) || (room.can.asOnly && room.hooks?.[0]) || null;
  // To be opened a single time: among people, for pictures, films and voice messages.
  const [one, setOne] = useState(false), people = (room.kind === "dm" || room.kind === "group") && !room.bot && !secret && !as, mayOne = people && !raw && files.length > 0 && files.every((f) => /^(image|video)\//.test(f.file.type) && f.file.size <= limitOf(f.file)), seeOnce = one && mayOne;
  const rec = useRecorder((b) => { send(room.room, { file: b, voice: true, reply, as, seeOnce: one && people }); setMode(null); setOne(false); });

  useLayoutEffect(() => { const a = area.current; if (!a) return; a.style.height = "0"; a.style.height = Math.min(a.scrollHeight, 180) + "px"; }, [text]);
  useEffect(() => { if (!edit) drafts.set(room.room, text); }, [text]);
  useEffect(() => { if (edit) { setText(edit.text); area.current?.focus(); } else if (reply) area.current?.focus(); return () => { if (edit) setText(drafts.get(room.room)); }; }, [mode]);
  useEffect(() => { if (!phone) area.current?.focus({ preventScroll: true }); return () => { filesRef.current.forEach((f) => f.url && URL.revokeObjectURL(f.url)); if (typed.current) emit("typing", false); }; }, []);
  // Typing anywhere in the chat lands in the box.
  useEffect(() => { const f = (e: KeyboardEvent) => { if (e.defaultPrevented || e.key.length !== 1 || e.metaKey || e.ctrlKey || e.altKey || e.key === " " || document.querySelector(".scrim,.menu-veil,.lb,.ed") || (e.target as Element)?.closest?.("input,textarea,select,[contenteditable],button")) return; area.current?.focus(); }; addEventListener("keydown", f); return () => removeEventListener("keydown", f); }, []);
  // Files dropped anywhere on the chat.
  useEffect(() => {
    const box = root.current?.closest<HTMLElement>(".chat"); if (!box) return; let n = 0; const has = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
    const a = (e: DragEvent) => { if (has(e)) { e.preventDefault(); n++; setOver(true); } }, o = (e: DragEvent) => { if (has(e)) e.preventDefault(); }, l = () => { if (--n <= 0) { n = 0; setOver(false); } }, d = (e: DragEvent) => { if (!has(e)) return; e.preventDefault(); n = 0; setOver(false); 
      // Where the browser can, keep a way back to the file: a big one is read again when somebody downloads it.
      const list = [...e.dataTransfer!.files], ways = [...e.dataTransfer!.items].filter((i) => i.kind === "file").map((i) => (i as any).getAsFileSystemHandle?.() as Promise<FileSystemFileHandle | null> | undefined);
      ways.forEach((w, i) => void w?.then((h) => { if (h?.kind === "file" && list[i]?.name === h.name) remember(list[i], h); }, () => {})); add(list); };
    box.addEventListener("dragenter", a); box.addEventListener("dragover", o); box.addEventListener("dragleave", l); box.addEventListener("drop", d);
    return () => { box.removeEventListener("dragenter", a); box.removeEventListener("dragover", o); box.removeEventListener("dragleave", l); box.removeEventListener("drop", d); };
  }, [secret]);

  function add(l: File[], asFile = false) {
    if (secret) return toast({ kind: "info", title: t("secret_text_only") });
    const ok = l.filter((f) => { if (!f.size) { fail(new ApiError("empty", 0, null)); return false; } return true; });
    if (asFile) setRaw(true);
    setFiles((p) => [...p, ...ok.map((file) => ({ id: ++pid, file, url: /^(image|video)\//.test(file.type) ? URL.createObjectURL(file) : undefined }))].slice(0, 20)); area.current?.focus();
  }
  const remove = (id: number) => setFiles((p) => p.filter((f) => { if (f.id === id && f.url) URL.revokeObjectURL(f.url); return f.id !== id; }));
  const change1 = async (f: Pend) => { if (!(await editable(f.file))) return toast({ kind: "error", title: t("ed_bad") }); openStudio({ kind: f.file.type.startsWith("video/") ? "video" : "photo", file: f.file, done: ({ file }) => { if (file !== f.file) setFiles((l) => l.map((x) => { if (x.id !== f.id) return x; if (x.url) URL.revokeObjectURL(x.url); return { ...x, file, url: URL.createObjectURL(file) }; })); } }); };
  const camera = () => { area.current?.blur(); setPick(false); openStudio({ kind: "photo", file: null, send: room.name, one: people, done: (x) => { ui("send"); setAtBottom(true); send(room.room, { file: x.file, name: x.file.name, text: x.caption, reply, as, seeOnce: x.once && people }); setMode(null); } }); };
  const big = files.some((f) => f.file.size > limitOf(f.file, raw));
  // A plugin's own command: what it gives back goes out in its place. Plugins that look at a message before it leaves come after.
  const cmds = usePlug((s) => s.cmds), turn2 = useRef<Promise<unknown>>(Promise.resolve());
  const through = (s: string, go: (s: string) => void) => {
    const c = !secret && /^\/(\w+)(?:\s+([\s\S]*))?$/.exec(s), own = c && !room.commands?.some((x) => x.command.replace(/^\//, "") === c[1]) && usePlug.getState().cmds.find((x) => x.name === c[1].toLowerCase()), before = secret ? null : usePlug.getState().before; if (!own && !before) return go(s);
    const back = () => { if (area.current && !area.current.value) setText(s); };
    turn2.current = turn2.current.then(async () => { let v: string | false = s; if (own) { const a = await own.run(c![2] || ""); if (typeof a !== "string" || !a.trim()) return; v = a.trim().slice(0, 4000); } else if (before) v = await before(s, room.room); if (v === false) back(); else go(v); }).catch(() => go(s));
  };
  function submit(sure?: unknown) {
    const s = swap(text.trim()); if (big && !edit && sure !== true && localStorage.getItem("dialog_big_ok") !== "1") return setWarn(true);
    if (edit) { if (s && s !== edit.text) emit("msg-edit", { id: edit.id, text: s }); drafts.set(room.room, ""); setMode(null); return; }
    if (!s && !files.length) return;
    setAtBottom(true); setPick(false);
    ui("send");
    if (files.length) files.forEach((f, i) => { const go = (text: string) => send(room.room, { file: f.file, name: f.file.name, asFile: raw && !f.file.type.startsWith("audio/"), text, reply: i ? null : reply, as, seeOnce }); if (i === files.length - 1 && s) through(s, go); else go(""); if (f.url) URL.revokeObjectURL(f.url); });
    else through(s, (text) => send(room.room, { text, reply, as, link: secret ? "" : mediaLink(text) }));
    setText(""); setFiles([]); setRaw(false); setOne(false); setMode(null); stop();
  }
  const stop = () => { if (typed.current) { typed.current = 0; emit("typing", false); } };
  // ":fire:" turns into the emoji as soon as its second colon is typed.
  const change = (v: string, c: number) => {
    if (v.includes(":") && !emo) void loadEmoji(getLang(), useEmoji.getState().set === "own").then(() => setEmo(true));
    const m = v.length > text.length && v[c - 1] === ":" && /(?:^|[^\w`]):([a-z0-9_+-]{2,40}):$/i.exec(v.slice(0, c)), e = m && byName(m[1]);
    if (e) { const i = c - m[1].length - 2; v = v.slice(0, i) + e + v.slice(c); c = i + e.length; requestAnimationFrame(() => area.current?.setSelectionRange(c, c)); }
    setText(v); setCaret(c); setSel(0); setShut(""); if (!v.trim()) return stop(); if (!edit && !as && Date.now() - typed.current > 2500) { typed.current = Date.now(); emit("typing", "text"); }
  };
  const put = (s: string) => { const a = area.current!, i = a.selectionStart ?? text.length, j = a.selectionEnd ?? i; change(text.slice(0, i) + s + text.slice(j), i + s.length); requestAnimationFrame(() => { a.setSelectionRange(i + s.length, i + s.length); if (!phone) a.focus(); }); };

  // The emoji panel's own backspace: one whole emoji at a time.
  function erase() { const a = area.current!, i = a.selectionStart ?? text.length, j = a.selectionEnd ?? i, head = text.slice(0, i), cut = i !== j ? i : i - ([...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(head)].at(-1)?.segment.length || 0); change(text.slice(0, cut) + text.slice(j), cut); requestAnimationFrame(() => a.setSelectionRange(cut, cut)); }

  // @people in groups, /commands with a bot, :names of emoji everywhere.
  const head = text.slice(0, caret), word = /(?:^|\s)([@/][\w]*)$/.exec(head)?.[1] || /(?:^|[^\p{L}\d:`]):[\p{L}\d_+-]{2,30}$/u.exec(head)?.[0].replace(/^[^:]/u, "") || "";
  const sugs = useMemo((): Sug[] => {
    if (!word || word === shut) return []; const q = word.slice(1).toLowerCase();
    if (word[0] === ":") return emo ? find(q, 8).map((x) => ({ key: x.e, emoji: x.e, label: `:${x.codes[0]}:`, sub: "", put: x.e + " " })) : [];
    if (word[0] === "/") return text.startsWith("/") && caret === word.length ? [...(room.commands || []), ...(secret ? [] : cmds.map((c) => ({ command: c.name, description: c.about || c.plugName })))].filter((c) => c.command.replace(/^\//, "").startsWith(q)).slice(0, 8).map((c, i) => ({ key: c.command + i, label: "/" + c.command.replace(/^\//, ""), sub: c.description, put: "/" + c.command.replace(/^\//, "") + " " })) : [];
    if (room.kind !== "group" && room.kind !== "server") return [];
    const people = (room.members || []).filter((m) => m.login !== me.login && (m.login.startsWith(q) || m.name.toLowerCase().includes(q))).map((m) => ({ key: m.login, login: m.login, label: m.name, sub: "@" + m.login, put: "@" + m.login + " " }));
    return [...people, ...(room.kind === "group" ? (["all", "online", "incall"] as const) : room.can.all ? (["all", "online"] as const) : []).filter((k) => k.startsWith(q)).map((k) => ({ key: k, label: "\u200e@" + k, sub: t(("mention_" + k) as Key), put: "@" + k + " " }))].slice(0, 8);
  }, [word, shut, room, me.login, t, emo, cmds]);
  const take = (s: Sug) => { const i = caret - word.length; change(text.slice(0, i) + s.put + text.slice(caret), i + s.put.length); requestAnimationFrame(() => { const a = area.current!; a.focus(); a.setSelectionRange(i + s.put.length, i + s.put.length); }); };

  function key(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.nativeEvent.isComposing) return;
    if (sugs.length) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); return setSel((sel + (e.key === "ArrowDown" ? 1 : sugs.length - 1)) % sugs.length); }
      if (e.key === "Tab" || e.key === "Enter") { e.preventDefault(); return take(sugs[sel]); }
      if (e.key === "Escape") { e.preventDefault(); return setShut(word); }
    }
    if (e.key === "Enter" && !e.shiftKey && !phone) { e.preventDefault(); return submit(); }
    if (e.key === "Escape") { if (pick) setPick(false); else if (mode) setMode(null); }
    if (e.key === "ArrowUp" && !text && !mode) { const m = room.msgs.findLast((x) => x.fromLogin === me.login && x.type === "text" && x.id); if (m) { e.preventDefault(); setMode({ kind: "edit", m }); } }
  }
  const paste = (e: React.ClipboardEvent) => { const l = [...e.clipboardData.files]; if (l.length) { e.preventDefault(); add(l); } };
  async function pickAny() { const w = window as any; if (!w.showOpenFilePicker || shell() || navigator.webdriver) return any.current?.click(); try { const hs: FileSystemFileHandle[] = await w.showOpenFilePicker({ multiple: true }), l = await Promise.all(hs.map((h) => h.getFile())); l.forEach((f, i) => remember(f, hs[i])); add(l, true); } catch { /* closed */ } }
  const attach = (e: React.MouseEvent<HTMLElement>) => openMenu(e.currentTarget, [...(hasCamera() ? [{ icon: <Camera size={17} />, label: t("camera"), run: camera }] : []), { icon: <ImageIcon size={17} />, label: t("attach_media"), run: () => media.current?.click() }, { icon: <FileText size={17} />, label: t("attach_file"), run: pickAny }, ...menuOf("composer").map((x) => ({ icon: <Puzzle size={17} />, label: x.text, run: async () => { const v = await (x.run(area.current?.value || "") as unknown as Promise<unknown>); if (typeof v === "string" && area.current) { change(v.slice(0, 4000), Math.min(4000, v.length)); area.current.focus(); } } }))]);
  const picker = <Picker only={secret} erase={phone ? erase : undefined} pick={{ emoji: put, gif: (gif) => { send(room.room, { gif, reply, as }); setPick(false); setMode(null); }, link: (link) => { send(room.room, { text: link, link, reply, as }); setPick(false); setMode(null); }, sticker: (sticker, stickerName) => { send(room.room, { sticker, stickerName, reply, as }); setPick(false); setMode(null); } }} />;
  const speak = (e: React.MouseEvent<HTMLElement>) => openMenu(e.currentTarget, [{ head: t("sv_as") }, ...(room.can.asOnly ? [] : [{ icon: <Avatar login={me.login} name={me.name} size={28} />, label: me.name, note: t("you"), radio: true, checked: !as, run: () => setPersona(room.room, 0) }]),
    ...room.hooks!.map((h) => ({ icon: <Avatar hook={h.id} name={h.name} size={28} />, label: h.name, note: t("sv_tag"), radio: true, checked: as?.id === h.id, run: () => { stop(); setPersona(room.room, h.id); area.current?.focus(); } })), ...(room.can.hooks ? ["-" as const, { icon: <VenetianMask size={17} />, label: t("sv_new_hook"), run: () => openDialog({ kind: "svset", id: room.server!.id, tab: "hooks", edit: "new", channel: room.id }) }] : [])]);
  const full = !!text.trim() || !!files.length || !!edit, busy = !!rec.state && rec.state !== "asking";
  return (
    <div className="composer" ref={root}>
      <AnimatePresence>{over && <motion.div className="drop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}><Paperclip size={26} />{t(secret ? "secret_text_only" : "drop_here")}</motion.div>}</AnimatePresence>
      <AnimatePresence>{sugs.length > 0 && <motion.div className="sugs" role="listbox" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }} transition={{ duration: 0.12 }}>{sugs.map((s, i) => <button key={s.key} type="button" role="option" aria-selected={i === sel} onPointerDown={(e) => e.preventDefault()} onPointerEnter={() => setSel(i)} onClick={() => take(s)}>{s.login && <Avatar login={s.login} name={s.label} size={28} />}{s.emoji && <i className="sug-emo"><Emo e={s.emoji} lazy={false} /></i>}<b>{s.label}</b><span>{s.sub}</span></button>)}</motion.div>}</AnimatePresence>
      <AnimatePresence>{pick && !phone && <motion.div className="pick-pop" initial={{ opacity: 0, y: 14, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 10, scale: 0.98, transition: { duration: 0.1 } }} transition={{ type: "spring", stiffness: 480, damping: 36 }}>{picker}</motion.div>}</AnimatePresence>
      <div className="comp-box" data-secret={secret || undefined}>
        <AnimatePresence initial={false}>{mode && <motion.div key={mode.m.id} className="comp-mode" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.14 }}><div>{edit ? <Pencil size={17} /> : <Reply size={17} />}<span><b>{edit ? t("editing") : t("replying", { name: mode.m.name })}</b><span>{preview(mode.m)}</span></span><IconBtn label={t("cancel")} tip={false} className="small" onClick={() => setMode(null)}><X size={16} /></IconBtn></div></motion.div>}</AnimatePresence>
        <AnimatePresence initial={false}>{as && !edit && <motion.div key="as" className="comp-mode" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.14 }}><div><Avatar hook={as.id} name={as.name} size={30} /><span><b>{t("sv_as_now", { name: as.name })}</b><span>{t("sv_as_d")}</span></span>{!room.can.asOnly && <IconBtn label={t("sv_as_me")} className="small" onClick={() => setPersona(room.room, 0)}><UserRound size={16} /></IconBtn>}</div></motion.div>}</AnimatePresence>
        {files.length > 0 && <div className="tray"><div>{files.map((f) => <span key={f.id} className="tray-it">{f.url && !raw ? (f.file.type.startsWith("video") ? <video src={f.url} muted /> : <img src={f.url} alt="" />) : <FileText size={22} />}<small>{f.file.name}<br />{size(f.file.size)}</small>{f.url && !raw && canEdit(f.file) && <button type="button" className="tray-ed" aria-label={`${t("edit")} ${f.file.name}`} onClick={() => void change1(f)}><Pencil size={13} /></button>}<button type="button" aria-label={`${t("remove")} ${f.file.name}`} onClick={() => remove(f.id)}><X size={14} /></button></span>)}</div>{files.some((f) => f.url) && <div className="tray-opts">{mayOne && <OneSwitch on={one} set={setOne} />}<label className="tray-raw"><input type="checkbox" checked={raw} onChange={(e) => setRaw(e.target.checked)} /> {t("as_file")}</label></div>}{big && <p className="tray-big"><HardDriveUpload size={16} />{t("big_note", { n: Math.round(maxFile / 1048576) })}</p>}</div>}
        <Sheet open={warn} onClose={() => setWarn(false)} title={t("big_title")} className="big-warn"><p>{t("big_text", { n: Math.round(maxFile / 1048576) })}</p><p>{t("big_text2")}</p><label className="tray-raw"><input type="checkbox" checked={quiet} onChange={(e) => setQuiet(e.target.checked)} /> {t("big_dont")}</label><div className="row end"><button type="button" className="btn ghost" onClick={() => setWarn(false)}>{t("cancel")}</button><button type="button" data-autofocus className="btn primary" onClick={() => { if (quiet) localStorage.setItem("dialog_big_ok", "1"); setWarn(false); submit(true); }}>{t("big_go")}</button></div></Sheet>
        <Slot at="composer" />
        <div className="comp-row">
          {busy ? <RecBar r={rec} one={people ? { on: one, set: setOne } : undefined} /> : <>
            {!secret && !edit ? <IconBtn label={t("attach")} onClick={attach}><Paperclip size={20} /></IconBtn> : secret ? <span className="ib comp-lock" title={t("secret_on")}><Lock size={17} /></span> : null}
            {!edit && room.hooks && (room.can.hooks || room.hooks.length > 0) && <IconBtn label={t("sv_as")} aria-haspopup="menu" aria-pressed={!!as} onClick={speak}><VenetianMask size={20} /></IconBtn>}
            {!edit && room.bot && !!room.commands?.length && <IconBtn label={t("pf_commands")} onClick={(e) => openMenu(e.currentTarget, room.commands!.map((c) => ({ label: "/" + c.command.replace(/^\//, ""), note: c.description, run: () => send(room.room, { text: "/" + c.command.replace(/^\//, "") }) })))}><SquareSlash size={20} /></IconBtn>}
            <textarea ref={area} rows={1} value={text} maxLength={4000} placeholder={t(files.length ? "caption_ph" : "message_ph")} aria-label={t("message_ph")} enterKeyHint={phone ? "enter" : "send"} onChange={(e) => change(e.target.value, e.target.selectionStart)} onSelect={(e) => setCaret(e.currentTarget.selectionStart)} onKeyDown={key} onPaste={paste} onBlur={stop} onFocus={() => phone && setPick(false)} />
            <IconBtn label={t("emoji")} aria-expanded={pick} onClick={() => { if (!phone) return setPick(!pick); if (pick) area.current?.focus(); else { area.current?.blur(); setPick(true); } }}>{phone && pick ? <Keyboard size={20} /> : <Smile size={20} />}</IconBtn></>}
          {phone && !full && !busy && !pick && !secret && !room.hooks && !room.commands?.length && hasCamera() && <IconBtn label={t("camera")} onClick={camera}><Camera size={20} /></IconBtn>}
          <span className={cx("comp-go")}>
            {full && !busy ? <motion.button key="s" type="button" className="ib send" aria-label={t(edit ? "save" : "send")} onPointerDown={(e) => e.preventDefault()} onClick={submit} initial={{ scale: 0.5, rotate: -30 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: "spring", stiffness: 600, damping: 26 }}>{edit ? <Check size={20} /> : <SendHorizontal size={20} />}</motion.button>
              : secret ? <button type="button" className="ib send" disabled aria-label={t("send")}><SendHorizontal size={20} /></button> : <MicButton r={rec} />}
          </span>
        </div>
      </div>
      {pick && phone && <div className="pick-key" style={{ height: `calc(${Math.round(keyboard.h)}px / var(--zf, 1))` }} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setPick(false); } }}>{picker}</div>}
      <input ref={media} type="file" hidden multiple accept="image/*,video/*" onChange={(e) => { add([...(e.target.files || [])]); e.target.value = ""; }} /><input ref={any} type="file" hidden multiple onChange={(e) => { add([...(e.target.files || [])], true); e.target.value = ""; }} />
    </div>
  );
}
