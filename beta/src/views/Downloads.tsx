import { useEffect, useMemo, useState } from "react";
import { Archive, CirclePlay, CloudDownload, Download, EllipsisVertical, FileText, FolderOpen, Forward, HardDriveDownload, ImageIcon, MessageCircle, Magnet, Music2, Pause, Play, Share2, Trash2, Video, X } from "lucide-react";
import { go } from "../lib/router";
import { t as tr, useT, type Key } from "../lib/i18n";
import { clock, dayKey, dayName, size } from "../lib/format";
import { confirm, cx, Empty, IconBtn, openMenu, type Item as MenuItem } from "../ui/ui";
import { SkRows } from "../ui/Skeleton";
import { localFile, shell, toFile } from "../files/disk";
import { addTorrent, canWatch, more, torrents, watchTorrent } from "../files/torrents";
import { forward, limitOf, send, toast } from "../lib/store";
import { openDialog } from "./Dialogs";
import { useFiles, type Item } from "../files/library";
import { pause, remove, resume, shareAgain, useSeen } from "../files/swarm";
import { ext, kindOf, openItem, plays, saveItem, streams } from "../files/open";
import { canStream, watchItem } from "../files/stream";
import { part, Refind, stateText } from "./ShareCard";
import { useUrl } from "./Viewer";
import { Media } from "./Media";

const ICON = { image: ImageIcon, video: Video, audio: Music2, torrent: Magnet, archive: Archive, file: FileText };
const TABS = { all: "all", media: "mt_title", in: "dl_tab_in", out: "dl_tab_out", tor: "tor" } as const;
// Something from this list into a chat. A torrent's file is on the disk, so it is sent like any other from here.
async function sendFile(room: string, key: string, i: number) {
  const f = localFile(await torrents()!.file(key, i)), k = kindOf({ name: f.name, mime: "" });
  f.type = ["image", "video", "audio"].includes(k) ? `${k}/${({ mp3: "mpeg", jpg: "jpeg", m4a: "mp4", mov: "mp4", m4v: "mp4" } as Record<string, string>)[ext(f)] || ext(f)}` : ""; const max = limitOf(f);
  if (f.size > max && localStorage.getItem("dialog_big_ok") !== "1" && !(await confirm(tr("big_text", { n: Math.round(max / 1048576) }) + " " + tr("big_text2"), tr("big_go"), false))) return false;
  send(room, { file: f.size > max ? f : await toFile(f), name: f.name }); return true;
}
const toChat = (run: (room: string) => Promise<unknown>) => openDialog({ kind: "forward", run });
function sharing(x: Item): MenuItem | null {
  const icon = <Forward size={17} />, label = tr("tor_send");
  if (x.dir === "plain") return { icon, label, run: () => toChat((room) => forward(room, Number(x.id.slice(1)))) };
  if (x.dir !== "torrent") return x.state === "error" ? null : { icon, label, run: () => toChat((room) => shareAgain(x.id, room)) };
  const key = x.id.slice(1), t = more.get(key), tor: MenuItem = { icon: <Magnet size={17} />, label: ".torrent", run: () => toChat(async (room) => { send(room, { file: new File([await torrents()!.torrent(key)], x.name + ".torrent", { type: "application/x-bittorrent" }), asFile: true }); return true; }) };
  if (!t || !t.done) return { ...tor, icon, label: `${label} (.torrent)` };
  return { icon, label, sub: [tor, ...t.files.map((f, i) => ({ f, i })).sort((a, b) => b.f.size - a.f.size).slice(0, 12).map(({ f, i }) => ({ icon: <FileText size={17} />, label: f.name, note: size(f.size), run: () => toChat((room) => sendFile(room, key, i)) }))] };
}
export function Downloads() {
  const t = useT(), items = useFiles((s) => s.items), ready = useFiles((s) => s.ready), [tab, setTab] = useState<keyof typeof TABS>(() => (new URLSearchParams(location.search).get("tab") === "media" ? "media" : "all")), [free, setFree] = useState<[number, number] | null>(null), [folder, setFolder] = useState("");
  const list = useMemo(() => Object.values(items).filter((x) => tab === "all" || (tab === "out" ? x.dir === "out" : tab === "tor" ? x.dir === "torrent" : x.dir === "in" || x.dir === "plain")).sort((a, b) => b.at - a.at), [items, tab]), any = Object.keys(items).length;
  const days = useMemo(() => { const m = new Map<number, Item[]>(); for (const x of list) m.set(dayKey(x.at), [...(m.get(dayKey(x.at)) || []), x]); return [...m.values()]; }, [list]);
  useEffect(() => { if (shell()) void shell()!.folder().then(setFolder); else void navigator.storage?.estimate?.().then((e) => setFree([e.usage || 0, Math.max(0, (e.quota || 0) - (e.usage || 0))])).catch(() => {}); }, [any]);
  return (
    <section className="page panel downloads">
      <header className="page-head"><h1 style={{ marginRight: "auto" }}>{t("downloads")}</h1><button type="button" className="btn small" onClick={() => addTorrent()}><Magnet size={16} /> {t("tor_add")}</button></header>
      <div className="tabs wide" role="tablist">{(Object.keys(TABS) as (keyof typeof TABS)[]).map((k) => <button key={k} type="button" role="tab" aria-selected={tab === k} data-on={tab === k || undefined} onClick={() => setTab(k)}><span>{t(TABS[k] as Key)}</span></button>)}</div>
      <div className="page-body">
        {tab === "media" ? <Media /> : !ready ? <SkRows n={6} size={42} /> : !list.length ? tab === "tor" ? <Empty icon={<Magnet size={28} />} title={t(torrents() ? "dl_empty" : "tor_need")} sub={torrents() ? undefined : t("tor_need_sub")}>{torrents() ? <button type="button" className="btn primary" onClick={() => addTorrent()}>{t("tor_add")}</button> : <a className="btn primary" href="/download" target="_blank" rel="noopener">{t("tor_get")}</a>}</Empty> : <Empty icon={<HardDriveDownload size={28} />} title={t("dl_empty")} sub={t("dl_empty_sub")} /> : days.map((d) => <div key={dayKey(d[0].at)}><h4>{dayName(d[0].at)}</h4>{d.map((x) => <Row key={x.id} x={x} />)}</div>)}
        {tab === "media" ? null : folder ? <p className="dl-foot">{t("dl_folder")} <b>{folder}</b> <button type="button" className="btn small ghost" onClick={() => void shell()!.folder(true).then(setFolder)}>{t("dl_change")}</button></p> : any > 0 && free && free[0] > 1048576 ? <p className="dl-foot">{t("dl_space", { a: size(free[0]), b: size(free[1]) || "0 B" })}</p> : null}
      </div>
    </section>
  );
}
function Song({ x }: { x: Item }) { const u = useUrl(x); return u ? <audio className="dl-song" src={u} controls autoPlay /> : null; }
function Row({ x }: { x: Item }) {
  const t = useT(), seen = useSeen((s) => s[x.id]), [song, setSong] = useState(false), tor = x.dir === "torrent", key = x.id.slice(1), k = tor ? "torrent" : kindOf(x), Icon = ICON[k], run = x.state === "on" && (tor || x.dir === "in"), has = x.state === "done" || x.dir === "out", lost = x.state === "lost", mine = x.dir === "out", own = tor || (!!x.token && !!shell()), hold = () => void (tor ? torrents()!.pause(key) : pause(x.id)), go2 = () => void (tor ? torrents()!.resume(key) : resume(x.id)), send = sharing(x);
  // Films and music in a torrent, or in a file still on its way.
  const inside = tor ? (more.get(key)?.files || []).map((f, i) => ({ f, i })).filter(({ f }) => canWatch(key, f.name)) : [], early = tor ? inside.length > 0 : x.dir === "in" && !has && !lost && streams(x) && canStream(), hear = tor ? inside.every(({ f }) => kindOf({ name: f.name, mime: "" }) === "audio") : k === "audio";
  const watch = () => { if (!tor) return watchItem(x); if (inside.length > 1) return addTorrent({ key }); void watchTorrent(key, inside[0].i, x.name).catch(() => toast({ kind: "error", title: t("tor_bad") })); };
  const open = () => { if (!has || lost) return; if (tor) void torrents()!.open(key); else if (k === "audio") setSong(!song); else void openItem(x); };
  const drop = async () => { if (mine ? await confirm(t("dl_stop_q", { name: x.name }), t("dl_stop")) : await confirm(t("dl_del_q", { name: x.name }), t("del"))) void remove(x, true); };
  const menu = (e: React.MouseEvent<HTMLElement>) => openMenu(e.currentTarget, [
    ...(send && !lost ? [send] : []), ...(tor && x.state === "done" ? [{ icon: <Pause size={17} />, label: t("dl_stop"), run: hold }] : []),
    ...(has && !lost && !tor && plays(x) ? [{ icon: <Play size={17} />, label: t("play"), run: open }] : []),
    ...(has && !lost && !mine ? [{ icon: own ? <FolderOpen size={17} /> : <Download size={17} />, label: t(own ? "dl_show" : "dl_save"), run: () => void (tor ? torrents()!.show(key) : saveItem(x)) }] : []),
    ...(x.chat ? [{ icon: <MessageCircle size={17} />, label: t("dl_chat"), run: () => go(x.dir === "plain" ? `${x.chat}?m=${x.id.slice(1)}` : x.chat!) }] : []), "-",
    ...(tor ? [{ icon: <X size={17} />, label: t("dl_forget"), run: () => void torrents()!.remove(key, false) }, { icon: <Trash2 size={17} />, label: t("dl_del_file"), danger: true, run: async () => { if (await confirm(t("dl_del_q", { name: x.name }), t("del"))) void torrents()!.remove(key, true); } }] : mine ? [{ icon: <X size={17} />, label: t("dl_stop"), danger: true, run: drop }] : x.dir === "plain" ? [{ icon: <X size={17} />, label: t("dl_forget"), danger: true, run: () => void remove(x, false) }] : [...(own && has ? [{ icon: <X size={17} />, label: t("dl_forget"), run: () => void remove(x, false) }] : []), { icon: <Trash2 size={17} />, label: t(has ? "dl_del_file" : "cancel"), danger: true, run: drop }]),
  ] as MenuItem[]);
  return (
    <div className="dl-row" data-id={x.id} data-state={x.state}>
      <button type="button" className={cx("dl-main")} onClick={open} disabled={!has || lost}><span className="dl-ic" data-kind={k}><Icon size={21} /></span>
        <span><b>{x.name}</b><small>{tor ? "Torrent" : mine ? t("dl_by_you") : t("dl_from", { name: x.fromName })} · {clock(x.at)} · {size(x.size)}{!tor && ext(x) && ` · ${ext(x).toUpperCase()}`}</small>
          {(x.dir !== "plain" && (x.state !== "done" || !!x.up || tor)) && <small className="st-line" data-bad={lost || x.state === "error" || undefined}>{stateText(x, seen)}</small>}</span></button>
      {early && <IconBtn label={t(hear ? "play" : "view_watch")} onClick={watch}><CirclePlay size={21} /></IconBtn>}
      {lost ? <Refind x={x} /> : run ? <IconBtn label={t("pause")} onClick={hold}><Pause size={19} /></IconBtn> : x.state === "paused" || x.state === "error" ? <IconBtn label={t("dl_resume")} onClick={go2}>{x.state === "error" ? <CloudDownload size={19} /> : <Play size={19} />}</IconBtn> : mine ? <Share2 size={17} className="dl-mark" aria-hidden="true" /> : <IconBtn label={t(k === "audio" || plays(x) ? "play" : own ? "open" : "dl_save")} onClick={open}>{plays(x) ? <Play size={19} /> : own ? <FolderOpen size={19} /> : <Download size={19} />}</IconBtn>}
      <IconBtn label={t("more")} onClick={menu}><EllipsisVertical size={19} /></IconBtn>
      {(x.dir === "in" || tor) && !has && <i className="dl-bar" role="progressbar" aria-valuenow={Math.round(part(x) * 100)}><i style={{ width: `${part(x) * 100}%` }} /></i>}{song && <Song x={x} />}
    </div>
  );
}
