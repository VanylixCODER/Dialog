import { useEffect, useMemo, useRef, useState } from "react";
import { Clock3, Delete, Search, Send, X } from "lucide-react";
import { api } from "../lib/api";
import { getLang, t as tr, useT, type Key } from "../lib/i18n";
import { Emo, useEmoji } from "../lib/emoji";
import { mediaLink } from "../lib/links";
import { find, load, TABS, type E } from "../../../public/js/emoji-find.js";
import { closeMenu, Empty, IconBtn, openMenu, usePhone } from "../ui/ui";
import { Stickers } from "./Stickers";

const recent = (): string[] => { try { return JSON.parse(localStorage.getItem("dialog_beta_emoji") || "[]"); } catch { return []; } };
const DEF = ["👍", "❤️", "😂", "🔥", "🎉", "😮", "😢", "🙏"];

const GIFSK = [110, 76, 92, 130, 84, 104, 72, 118].map((h, i) => <i key={i} className="sk" style={{ height: h, display: "block", marginBottom: 6 }} />);
export function EmojiGrid({ onPick, erase }: { onPick: (e: string) => void; erase?: () => void }) {
  const t = useT(), phone = usePhone(), [q, setQ] = useState(""), [all, setAll] = useState<E[] | null>(null), own = useEmoji((s) => s.set === "own"), box = useRef<HTMLDivElement>(null), first = useMemo(() => [...recent(), ...DEF.filter((e) => !recent().includes(e))].slice(0, 24), []);
  useEffect(() => { void load(getLang(), own).then(setAll); }, [own]);
  const pick = (e: string) => { localStorage.setItem("dialog_beta_emoji", JSON.stringify([e, ...recent().filter((x) => x !== e)].slice(0, 24))); onPick(e); };
  const groups = useMemo(() => TABS.map((k, i) => [k, (all || []).filter((x) => x.g === i)] as [string, E[]]).filter((g) => g[1].length), [all]), hits = useMemo(() => (q.trim() && all ? find(q, 80) : null), [q, all]);
  const one = (e: string, code?: string) => <button key={e} type="button" title={code && `:${code}:`} aria-label={code ? code.replace(/_/g, " ") : undefined} onClick={() => pick(e)}><Emo e={e} /></button>, jump = (i: number) => { const b = box.current!, g = b.children[i] as HTMLElement; b.scrollTo({ top: g.offsetTop - b.offsetTop, behavior: "smooth" }); };
  return (
    <div className="emo">
      <label className="find-in emo-find"><Search size={15} /><input value={q} autoFocus={!phone} onChange={(e) => setQ(e.target.value)} placeholder={t("emo_find")} aria-label={t("emo_find")} onKeyDown={(e) => { if (e.key === "Enter" && hits?.[0]) { e.preventDefault(); pick(hits[0].e); } if (e.key === "Escape" && q) { e.stopPropagation(); setQ(""); } }} />{q && <IconBtn label={t("close")} tip={false} className="small" onClick={() => setQ("")}><X size={14} /></IconBtn>}</label>
      <div className="emo-tabs">{!hits && <><button type="button" aria-label={t("emo_recent")} onClick={() => jump(0)}><Clock3 size={17} /></button>{groups.map(([k], i) => <button key={k} type="button" aria-label={k} onClick={() => jump(i + 1)}><Emo e={k} lazy={false} /></button>)}</>}{erase && <button type="button" className="emo-del" aria-label={tr("remove")} onClick={erase}><Delete size={20} /></button>}</div>
      <div className="emo-box" ref={box}>{hits ? (hits.length ? <div className="emo-grid">{hits.map((x) => one(x.e, x.codes[0]))}</div> : <p className="dim emo-none">{t("nothing_found")}</p>) : <><div className="emo-grid">{first.map((e) => one(e))}</div>{groups.map(([k, l]) => <div key={k} className="emo-grid">{l.map((x) => one(x.e, x.codes[0]))}</div>)}</>}</div>
    </div>
  );
}
export const openEmoji = (el: HTMLElement, pick: (e: string) => void) => openMenu(el, [], <div className="emo-pop"><EmojiGrid onPick={(e) => { closeMenu(); pick(e); }} /></div>);

type Pick = { emoji: (e: string) => void; gif: (url: string) => void; sticker: (media: string, name: string) => void; link: (url: string) => void };
export function Picker({ pick, only, erase }: { pick: Pick; only?: boolean; erase?: () => void }) {
  const t = useT(), [tab, setTab] = useState<"emoji" | "gifs" | "stickers">("emoji");
  return (
    <div className="picker">
      {!only && <div className="tabs" role="tablist">{(["emoji", "gifs", "stickers"] as Key[]).map((k) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k as any)}>{tab === k && <i className="tab-ind" />}<span>{t(k)}</span></button>)}</div>}
      {tab === "emoji" ? <EmojiGrid onPick={pick.emoji} erase={erase} /> : tab === "gifs" ? <Gifs onPick={pick.gif} onLink={pick.link} /> : <Stickers onPick={pick.sticker} />}
    </div>
  );
}
type G = { preview: string; url: string };
function Gifs({ onPick, onLink }: { onPick: (u: string) => void; onLink: (u: string) => void }) {
  const t = useT(), [q, setQ] = useState(""), [list, setList] = useState<G[] | null>(null), [off, setOff] = useState(false), link = mediaLink(q), more = useRef(true), busy = useRef(false);
  const get = async (offset: number) => { const r = await api<{ results: G[]; nokey?: boolean }>(`/api/gif?q=${encodeURIComponent(q.trim())}&offset=${offset}`); setOff(!!r.nokey); more.current = r.results.length > 0; return r.results; };
  useEffect(() => { if (mediaLink(q)) return; let live = true; setList(null); const i = setTimeout(() => get(0).then((r) => live && setList(r), () => live && setList([])), q ? 300 : 0); return () => { live = false; clearTimeout(i); }; }, [q]);
  const scroll = async (e: React.UIEvent<HTMLDivElement>) => { const b = e.currentTarget; if (busy.current || !more.current || !list || b.scrollHeight - b.scrollTop - b.clientHeight > 300) return; busy.current = true; try { const r = await get(list.length); setList((l) => [...(l || []), ...r]); } catch { /* scroll again */ } finally { busy.current = false; } };
  return <div className="gifs"><input className="plain" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("gif_find")} aria-label={t("gifs")} />{link ? <div className="gif-link"><p className="dim">{t("gif_link_d")}</p><button type="button" className="btn primary" onClick={() => onLink(link)}><Send size={16} />{t("gif_link")}</button></div> : <div className="gif-box" onScroll={scroll}>{!list ? GIFSK : list.length ? list.map((g, i) => <button key={g.url + i} type="button" onClick={() => onPick(g.url)}><img src={g.preview} alt="GIF" loading="lazy" /></button>) : <Empty title={t(off ? "gifs_off" : "no_gifs")} sub={t("gifs_paste")} />}</div>}</div>;
}
