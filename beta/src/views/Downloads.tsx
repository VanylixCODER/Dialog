import { useEffect, useMemo, useState } from "react";
import { Archive, CloudDownload, Download, EllipsisVertical, FileText, FolderOpen, HardDriveDownload, ImageIcon, MessageCircle, Magnet, Music2, Pause, Play, Share2, Trash2, Video, X } from "lucide-react";
import { go } from "../lib/router";
import { useT, type Key } from "../lib/i18n";
import { clock, dayKey, dayName, size } from "../lib/format";
import { confirm, cx, Empty, IconBtn, openMenu, type Item as MenuItem } from "../ui/ui";
import { SkRows } from "../ui/Skeleton";
import { shell } from "../files/disk";
import { useFiles, type Item } from "../files/library";
import { pause, remove, resume, useSeen } from "../files/swarm";
import { ext, kindOf, openItem, plays, saveItem } from "../files/open";
import { part, Refind, stateText } from "./ShareCard";
import { useUrl } from "./Viewer";

const ICON = { image: ImageIcon, video: Video, audio: Music2, torrent: Magnet, archive: Archive, file: FileText };
const TABS = { all: "all", in: "dl_tab_in", out: "dl_tab_out" } as const;
export function Downloads() {
  const t = useT(), items = useFiles((s) => s.items), ready = useFiles((s) => s.ready), [tab, setTab] = useState<keyof typeof TABS>("all"), [free, setFree] = useState<[number, number] | null>(null), [folder, setFolder] = useState("");
  const list = useMemo(() => Object.values(items).filter((x) => tab === "all" || (tab === "out" ? x.dir === "out" : x.dir !== "out")).sort((a, b) => b.at - a.at), [items, tab]), any = Object.keys(items).length;
  const days = useMemo(() => { const m = new Map<number, Item[]>(); for (const x of list) m.set(dayKey(x.at), [...(m.get(dayKey(x.at)) || []), x]); return [...m.values()]; }, [list]);
  useEffect(() => { if (shell()) void shell()!.folder().then(setFolder); else void navigator.storage?.estimate?.().then((e) => setFree([e.usage || 0, Math.max(0, (e.quota || 0) - (e.usage || 0))])).catch(() => {}); }, [any]);
  return (
    <section className="page panel downloads">
      <header className="page-head"><h1>{t("downloads")}</h1></header>
      <div className="tabs wide" role="tablist">{(Object.keys(TABS) as (keyof typeof TABS)[]).map((k) => <button key={k} type="button" role="tab" aria-selected={tab === k} data-on={tab === k || undefined} onClick={() => setTab(k)}><span>{t(TABS[k] as Key)}</span></button>)}</div>
      <div className="page-body">
        {!ready ? <SkRows n={6} size={42} /> : !list.length ? <Empty icon={<HardDriveDownload size={28} />} title={t("dl_empty")} sub={t("dl_empty_sub")} /> : days.map((d) => <div key={dayKey(d[0].at)}><h4>{dayName(d[0].at)}</h4>{d.map((x) => <Row key={x.id} x={x} />)}</div>)}
        {folder ? <p className="dl-foot">{t("dl_folder")} <b>{folder}</b> <button type="button" className="btn small ghost" onClick={() => void shell()!.folder(true).then(setFolder)}>{t("dl_change")}</button></p> : any > 0 && free && free[0] > 1048576 ? <p className="dl-foot">{t("dl_space", { a: size(free[0]), b: size(free[1]) || "0 B" })}</p> : null}
      </div>
    </section>
  );
}
function Song({ x }: { x: Item }) { const u = useUrl(x); return u ? <audio className="dl-song" src={u} controls autoPlay /> : null; }
function Row({ x }: { x: Item }) {
  const t = useT(), seen = useSeen((s) => s[x.id]), [song, setSong] = useState(false), k = kindOf(x), Icon = ICON[k], run = x.state === "on" && x.dir === "in", has = x.state === "done" || x.dir === "out", lost = x.state === "lost", mine = x.dir === "out", own = !!x.token && !!shell();
  const open = () => { if (!has || lost) return; if (k === "audio") setSong(!song); else void openItem(x); };
  const drop = async () => { if (mine ? await confirm(t("dl_stop_q", { name: x.name }), t("dl_stop")) : await confirm(t("dl_del_q", { name: x.name }), t("del"))) void remove(x, true); };
  const menu = (e: React.MouseEvent<HTMLElement>) => openMenu(e.currentTarget, [
    ...(has && !lost && plays(x) ? [{ icon: <Play size={17} />, label: t("play"), run: open }] : []),
    ...(has && !lost && !mine ? [{ icon: own ? <FolderOpen size={17} /> : <Download size={17} />, label: t(own ? "dl_show" : "dl_save"), run: () => void saveItem(x) }] : []),
    ...(x.chat ? [{ icon: <MessageCircle size={17} />, label: t("dl_chat"), run: () => go(x.dir === "plain" ? `${x.chat}?m=${x.id.slice(1)}` : x.chat!) }] : []), "-",
    ...(mine ? [{ icon: <X size={17} />, label: t("dl_stop"), danger: true, run: drop }] : x.dir === "plain" ? [{ icon: <X size={17} />, label: t("dl_forget"), danger: true, run: () => void remove(x, false) }] : [...(own && has ? [{ icon: <X size={17} />, label: t("dl_forget"), run: () => void remove(x, false) }] : []), { icon: <Trash2 size={17} />, label: t(has ? "dl_del_file" : "cancel"), danger: true, run: drop }]),
  ] as MenuItem[]);
  return (
    <div className="dl-row" data-id={x.id} data-state={x.state}>
      <button type="button" className={cx("dl-main")} onClick={open} disabled={!has || lost}><span className="dl-ic" data-kind={k}><Icon size={21} /></span>
        <span><b>{x.name}</b><small>{mine ? t("dl_by_you") : t("dl_from", { name: x.fromName })} · {clock(x.at)} · {size(x.size)}{ext(x) && ` · ${ext(x).toUpperCase()}`}</small>
          {(x.dir !== "plain" && (x.state !== "done" || !!x.up)) && <small className="st-line" data-bad={lost || x.state === "error" || undefined}>{stateText(x, seen)}</small>}</span></button>
      {lost ? <Refind x={x} /> : run ? <IconBtn label={t("pause")} onClick={() => void pause(x.id)}><Pause size={19} /></IconBtn> : x.state === "paused" || x.state === "error" ? <IconBtn label={t("dl_resume")} onClick={() => void resume(x.id)}>{x.state === "error" ? <CloudDownload size={19} /> : <Play size={19} />}</IconBtn> : mine ? <Share2 size={17} className="dl-mark" aria-hidden="true" /> : <IconBtn label={t(k === "audio" || plays(x) ? "play" : own ? "open" : "dl_save")} onClick={open}>{plays(x) ? <Play size={19} /> : own ? <FolderOpen size={19} /> : <Download size={19} />}</IconBtn>}
      <IconBtn label={t("more")} onClick={menu}><EllipsisVertical size={19} /></IconBtn>
      {x.dir === "in" && !has && <i className="dl-bar" role="progressbar" aria-valuenow={Math.round(part(x) * 100)}><i style={{ width: `${part(x) * 100}%` }} /></i>}{song && <Song x={x} />}
    </div>
  );
}
