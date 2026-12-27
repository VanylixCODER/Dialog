import { useEffect, useMemo, useRef, useState } from "react";
import { Delete, Plus, Star } from "lucide-react";
import { act, fail } from "../lib/store";
import { api, ApiError } from "../lib/api";
import { t as tr, useT, type Key } from "../lib/i18n";
import { closeMenu, confirm, cx, Empty, openMenu, Spinner } from "../ui/ui";

// The classic app's emoji set, loaded the first time a picker opens.
let set: Promise<Record<string, string[]>> | null = null;
const load = () => (set ||= new Promise((ok) => { const s = document.createElement("script"); s.src = "/js/emoji.js"; s.onload = () => ok((window as any).EMOJI || {}); s.onerror = () => { set = null; ok({}); }; document.head.appendChild(s); }));
const recent = (): string[] => { try { return JSON.parse(localStorage.getItem("dialog_beta_emoji") || "[]"); } catch { return []; } };
const DEF = ["👍", "❤️", "😂", "🔥", "🎉", "😮", "😢", "🙏"];

const GIFSK = [110, 76, 92, 130, 84, 104, 72, 118].map((h, i) => <i key={i} className="sk" style={{ height: h, display: "block", marginBottom: 6 }} />);
export function EmojiGrid({ onPick, erase }: { onPick: (e: string) => void; erase?: () => void }) {
  const [all, setAll] = useState<Record<string, string[]> | null>(null), box = useRef<HTMLDivElement>(null), first = useMemo(() => [...recent(), ...DEF.filter((e) => !recent().includes(e))].slice(0, 24), []);
  useEffect(() => { void load().then(setAll); }, []);
  const pick = (e: string) => { localStorage.setItem("dialog_beta_emoji", JSON.stringify([e, ...recent().filter((x) => x !== e)].slice(0, 24))); onPick(e); };
  const groups: [string, string[]][] = [["🕒", first], ...Object.entries(all || {})];
  return (
    <div className="emo">
      <div className="emo-tabs">{groups.map(([k], i) => <button key={k} type="button" aria-label={k} onClick={() => { const b = box.current!, g = b.children[i] as HTMLElement; b.scrollTo({ top: g.offsetTop - b.offsetTop, behavior: "smooth" }); }}>{k}</button>)}{erase && <button type="button" className="emo-del" aria-label={tr("remove")} onClick={erase}><Delete size={20} /></button>}</div>
      <div className="emo-box" ref={box}>{groups.map(([k, l]) => <div key={k} className="emo-grid">{l.map((e) => <button key={e} type="button" onClick={() => pick(e)}>{e}</button>)}</div>)}</div>
    </div>
  );
}
export const openEmoji = (el: HTMLElement, pick: (e: string) => void) => openMenu(el, [], <div className="emo-pop"><EmojiGrid onPick={(e) => { closeMenu(); pick(e); }} /></div>);

type Pick = { emoji: (e: string) => void; gif: (url: string) => void; sticker: (media: string, name: string) => void };
export function Picker({ pick, only, erase }: { pick: Pick; only?: boolean; erase?: () => void }) {
  const t = useT(), [tab, setTab] = useState<"emoji" | "gifs" | "stickers">("emoji");
  return (
    <div className="picker">
      {!only && <div className="tabs" role="tablist">{(["emoji", "gifs", "stickers"] as Key[]).map((k) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k as any)}>{tab === k && <i className="tab-ind" />}<span>{t(k)}</span></button>)}</div>}
      {tab === "emoji" ? <EmojiGrid onPick={pick.emoji} erase={erase} /> : tab === "gifs" ? <Gifs onPick={pick.gif} /> : <Stickers onPick={pick.sticker} />}
    </div>
  );
}
type G = { preview: string; url: string };
function Gifs({ onPick }: { onPick: (u: string) => void }) {
  const t = useT(), [q, setQ] = useState(""), [list, setList] = useState<G[] | null>(null), [off, setOff] = useState(false), more = useRef(true), busy = useRef(false);
  const get = async (offset: number) => { const r = await api<{ results: G[]; nokey?: boolean }>(`/api/gif?q=${encodeURIComponent(q.trim())}&offset=${offset}`); setOff(!!r.nokey); more.current = r.results.length > 0; return r.results; };
  useEffect(() => { let live = true; setList(null); const i = setTimeout(() => get(0).then((r) => live && setList(r), () => live && setList([])), q ? 300 : 0); return () => { live = false; clearTimeout(i); }; }, [q]);
  const scroll = async (e: React.UIEvent<HTMLDivElement>) => { const b = e.currentTarget; if (busy.current || !more.current || !list || b.scrollHeight - b.scrollTop - b.clientHeight > 300) return; busy.current = true; try { const r = await get(list.length); setList((l) => [...(l || []), ...r]); } catch { /* scroll again */ } finally { busy.current = false; } };
  return <div className="gifs"><input className="plain" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("search")} aria-label={t("gifs")} /><div className="gif-box" onScroll={scroll}>{!list ? GIFSK : list.length ? list.map((g, i) => <button key={g.url + i} type="button" onClick={() => onPick(g.url)}><img src={g.preview} alt="GIF" loading="lazy" /></button>) : <Empty title={t(off ? "gifs_off" : "no_gifs")} />}</div></div>;
}

type S = { id?: number; name: string | null; media: string };
// A sticker is a 512 px square at most, kept transparent.
async function shrink(f: File) {
  const b = await createImageBitmap(f), k = Math.min(1, 512 / Math.max(b.width, b.height)), c = document.createElement("canvas"); c.width = Math.max(1, Math.round(b.width * k)); c.height = Math.max(1, Math.round(b.height * k));
  c.getContext("2d")!.drawImage(b, 0, 0, c.width, c.height); const w = c.toDataURL("image/webp", 0.9); return w.startsWith("data:image/webp") ? w : c.toDataURL("image/png");
}
function Stickers({ onPick }: { onPick: (m: string, n: string) => void }) {
  const t = useT(), [d, setD] = useState<{ mine: S[]; favs: S[] } | null>(null), [busy, setBusy] = useState(false), file = useRef<HTMLInputElement>(null);
  const get = () => api("/api/stickers").then(setD, (e) => { fail(e); setD({ mine: [], favs: [] }); });
  useEffect(() => { void get(); }, []);
  const add = async (f?: File) => { if (!f) return; setBusy(true); try { await api("/api/stickers", { name: f.name.replace(/\.[^.]+$/, ""), media: await shrink(f) }); await get(); } catch (e) { fail(e instanceof ApiError ? e : new ApiError("bad_image", 0, null)); } finally { setBusy(false); } };
  const drop = async (s: S, mine: boolean) => { if (await confirm(tr("remove") + "?", tr("remove"))) { await act(mine ? api(`/api/stickers/${s.id}`, undefined, "DELETE") : api("/api/stickers/fav", { media: s.media, on: false })); void get(); } };
  if (!d) return <div className="stk-box">{Array.from({ length: 12 }, (_, i) => <i key={i} className="sk" style={{ aspectRatio: 1 }} />)}</div>;
  const one = (s: S, mine: boolean) => <button key={(mine ? "m" : "f") + s.media} type="button" title={s.name || ""} onClick={() => onPick(s.media, s.name || "")} onContextMenu={(e) => { e.preventDefault(); void drop(s, mine); }}><img src={s.media} alt={s.name || t("sticker")} loading="lazy" />{!mine && <Star size={11} />}</button>;
  return <div className="stk-box"><button type="button" className={cx("stk-add")} disabled={busy} onClick={() => file.current?.click()} aria-label={t("add_sticker")}>{busy ? <Spinner /> : <Plus size={24} />}</button><input ref={file} type="file" hidden accept="image/png,image/webp,image/jpeg,image/gif" onChange={(e) => { void add(e.target.files?.[0]); e.target.value = ""; }} />{d.mine.map((s) => one(s, true))}{d.favs.map((s) => one(s, false))}{!d.mine.length && !d.favs.length && <p className="dim">{t("no_stickers")}</p>}</div>;
}
