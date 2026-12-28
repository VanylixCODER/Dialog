// "Pictures and videos" in Downloads: everything from your chats in one place, each of them can be kept on this device by hand.
// The latest pictures of the latest chats are kept by Offline mode anyway (lib/offline.ts); films only when asked for here.
import { useEffect, useMemo, useRef, useState } from "react";
import { Check, CircleCheck, Download, Images, MessageCircle, Play, WifiOff } from "lucide-react";
import { fail, useStore } from "../lib/store";
import { api, ApiError } from "../lib/api";
import { go } from "../lib/router";
import { useT } from "../lib/i18n";
import { dayKey, dayName, size } from "../lib/format";
import { allMedia, possible, type Kept, type MediaItem } from "../lib/copy";
import { pin, turn, unpin, useOffline } from "../lib/offline";
import { heavy, smallOf } from "../lib/picture";
import type { Msg } from "../lib/types";
import { SkCards } from "../ui/Skeleton";
import { cx, Empty, IconBtn, openMenu, Spinner, useHold } from "../ui/ui";
import { openMedia } from "./Lightbox";

const msg = (m: MediaItem) => ({ ...m, fromLogin: null, text: "", reactions: {} }) as unknown as Msg;
export function Media() {
  const t = useT(), me = useStore((s) => s.me!.login), live = useStore((s) => s.live), off = useOffline(), [list, setList] = useState<MediaItem[] | null>(null), [next, setNext] = useState(0), [only, setOnly] = useState(false), [kept, setKept] = useState<Map<string, Kept>>(new Map()), [busy, setBusy] = useState<string[]>([]), end = useRef<HTMLDivElement>(null), loading = useRef(false);
  const look = () => allMedia(me).then((l) => setKept(new Map(l.map((k) => [k.url, k]))));
  const more = async (before = 0) => { if (loading.current) return; loading.current = true; try { const r = await api<{ items: MediaItem[]; next: number }>("/api/v2/media" + (before ? "?before=" + before : "")); setList((l) => (before ? [...(l || []), ...r.items] : r.items)); setNext(r.next); } catch (e) { if (!before) { setList([]); setOnly(true); } else fail(e); } loading.current = false; };
  useEffect(() => { void look(); }, [off.bytes, off.busy]); useEffect(() => { void more(); }, [live]);
  useEffect(() => { const e = end.current; if (!e || !next || only) return; const o = new IntersectionObserver(([x]) => { if (x.isIntersecting) void more(next); }, { rootMargin: "600px" }); o.observe(e); return () => o.disconnect(); }, [next, only]);
  // Without a connection there is still what was kept here by hand.
  const shown = useMemo(() => (only ? [...new Map([...(list || []).filter((m) => kept.has(m.media)), ...[...kept.values()].flatMap((k) => k.pin || [])].map((m) => [m.media, m])).values()].sort((a, b) => b.ts - a.ts) : list || []), [list, kept, only]);
  const days = useMemo(() => { const m = new Map<number, MediaItem[]>(); for (const x of shown) m.set(dayKey(x.ts), [...(m.get(dayKey(x.ts)) || []), x]); return [...m.values()]; }, [shown]), msgs = useMemo(() => shown.map(msg), [shown]);
  const keep = async (m: MediaItem) => { if (busy.includes(m.media)) return; setBusy((b) => [...b, m.media]); try { if (kept.get(m.media)?.pin) await unpin(m.media); else if (!(await pin(m))) throw new ApiError("network", 0, null); } catch (e) { fail(e); } await look(); setBusy((b) => b.filter((x) => x !== m.media)); };
  if (!possible() || !off.on) return <Empty icon={<WifiOff size={28} />} title={t("offl")} sub={t(possible() ? "mt_off" : "offl_no")}>{possible() && <button type="button" className="btn primary" onClick={() => void turn(true)}>{t("mt_turn_on")}</button>}</Empty>;
  return (
    <>
      <div className="mt-top"><div className="seg" role="radiogroup" aria-label={t("mt_title")}>{[false, true].map((v) => <button key={String(v)} type="button" role="radio" aria-checked={only === v} onClick={() => setOnly(v)}>{t(v ? "mt_here" : "all")}</button>)}</div><small className="dim">{t("mt_have", { n: kept.size, s: size([...kept.values()].reduce((a, k) => a + k.size, 0)) || "0 B" })}</small></div>
      {!list ? <SkCards n={12} h={110} /> : !shown.length ? <Empty icon={<Images size={28} />} title={t("mt_empty")} sub={t("mt_empty_d")} /> : days.map((d) => <div key={dayKey(d[0].ts)}><h4>{dayName(d[0].ts)}</h4><div className="mt-grid">{d.map((m) => <One key={m.id} m={m} pinned={!!kept.get(m.media)?.pin} has={kept.has(m.media)} busy={busy.includes(m.media)} keep={() => void keep(m)} open={() => openMedia(m.room, m.id, m.media, msgs)} />)}</div></div>)}
      <div ref={end}>{next > 0 && !only && list && <Spinner />}</div>
    </>
  );
}
function One({ m, pinned, has, busy, keep, open }: { m: MediaItem; pinned: boolean; has: boolean; busy: boolean; keep: () => void; open: () => void }) {
  const t = useT(), film = m.type === "video", big = heavy(msg(m)), [small, setSmall] = useState(big), menu = useHold((e) => openMenu(e, [{ icon: <MessageCircle size={17} />, label: t("dl_chat"), run: () => go(`${m.link}?m=${m.id}`) }, { icon: pinned ? <Check size={17} /> : <Download size={17} />, label: t(pinned ? "mt_drop" : "mt_keep"), run: keep }]));
  return (
    <div className={cx("mt-one")} {...menu}><button type="button" className="mt-pic" aria-label={`${t(film ? "video" : "photo")}: ${m.name}`} onClick={open}>{film ? <video src={m.media + "#t=0.1"} preload="metadata" muted playsInline tabIndex={-1} /> : <img src={small ? smallOf(msg(m)) : m.media} alt="" loading="lazy" decoding="async" onError={() => small && setSmall(false)} />}{film && <i><Play size={18} fill="currentColor" /></i>}</button>
      <IconBtn label={`${t(pinned ? "mt_drop" : has ? "mt_auto" : "mt_keep")}${m.mediaSize ? " · " + size(m.mediaSize) : ""}`} tip={false} title={t(pinned ? "mt_drop" : has ? "mt_auto" : "mt_keep")} className="small mt-keep" data-has={has || undefined} data-pin={pinned || undefined} disabled={busy} onClick={keep}>{busy ? <Spinner /> : pinned ? <CircleCheck size={17} /> : has ? <Check size={17} /> : <Download size={17} />}</IconBtn></div>
  );
}
