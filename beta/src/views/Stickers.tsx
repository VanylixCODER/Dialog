import { useEffect, useMemo, useRef, useState } from "react";
import { Camera, Clock3, Folder, ImagePlus, Pencil, Plus, Search, Star, StarOff, Trash2, X } from "lucide-react";
import { act, fail, toast } from "../lib/store";
import { api, ApiError } from "../lib/api";
import { useT } from "../lib/i18n";
import type { Msg } from "../lib/types";
import { asUrl, moves } from "../ui/image";
import { hasCamera } from "../edit/open";
import { makeSticker } from "../edit/ways";
import { confirm, IconBtn, openMenu, Sheet, Spinner, useHold, usePhone, type Item } from "../ui/ui";
import { isFav, loadStickers, recentStickers, setFav, usedSticker, useStickers, type Fav, type Stk } from "../lib/stickers";

type One = { media: string; name: string | null; own?: Stk };
// A sticker is a 512 px square at most, kept transparent.
async function shrink(f: File) {
  const b = await createImageBitmap(f), k = Math.min(1, 512 / Math.max(b.width, b.height)), c = document.createElement("canvas"); c.width = Math.max(1, Math.round(b.width * k)); c.height = Math.max(1, Math.round(b.height * k));
  c.getContext("2d")!.drawImage(b, 0, 0, c.width, c.height); b.close(); const w = c.toDataURL("image/webp", 0.9); return w.startsWith("data:image/webp") ? w : c.toDataURL("image/png");
}
const plainName = (f: File) => f.name.replace(/\.[^.]+$/, "").slice(0, 40);

export function Stickers({ onPick }: { onPick: (m: string, n: string) => void }) {
  const t = useT(), phone = usePhone(), { mine, favs } = useStickers(), [q, setQ] = useState(""), [busy, setBusy] = useState(false), [edit, setEdit] = useState<{ s?: Stk; set?: string } | null>(null), file = useRef<HTMLInputElement>(null), box = useRef<HTMLDivElement>(null), [last] = useState(recentStickers);
  useEffect(() => { loadStickers().catch((e) => { fail(e); if (!useStickers.getState().mine) useStickers.setState({ mine: [] }); }); }, []);
  const groups = useMemo(() => {
    if (!mine) return []; const all: One[] = [...mine.map((s) => ({ media: s.media, name: s.name, own: s })), ...favs.filter((f) => !mine.some((s) => s.media === f.media)).map((f: Fav) => ({ media: f.media, name: f.name }))], by = new Map(all.map((x) => [x.media, x])), s = q.trim().toLowerCase();
    if (s) return [{ key: "q", name: "", icon: null, set: "", l: all.filter((x) => (x.name || "").toLowerCase().includes(s) || x.own?.pack.toLowerCase().includes(s)) }];
    const sets = [...new Set(mine.map((x) => x.pack).filter(Boolean))];
    return [{ key: "recent", name: t("emo_recent"), icon: <Clock3 size={17} />, set: "", l: last.map((m) => by.get(m)).filter((x): x is One => !!x).slice(0, 8) }, { key: "fav", name: t("favourites"), icon: <Star size={17} />, set: "", l: favs.map((f) => by.get(f.media)!) },
      ...sets.map((p) => ({ key: "s:" + p, name: p, icon: null, set: p, l: all.filter((x) => x.own?.pack === p) })), { key: "none", name: sets.length ? t("stk_none") : "", icon: <Folder size={17} />, set: "", l: all.filter((x) => x.own && !x.own.pack) }].filter((g) => g.l.length);
  }, [mine, favs, q, last, t]);
  // One still picture opens in the editor; several at once, and ones that move, are taken as they are.
  const add = async (l: File[]) => {
    if (!l.length) return; if (l.length === 1 && !(await moves(l[0]).catch(() => false))) return void makeSticker(l[0]);
    setBusy(true); let n = 0;
    try { for (const f of l.slice(0, 50)) { const live = await moves(f); if (live && f.size > 2 * 1024 * 1024) { toast({ kind: "error", title: t("stk_big") }); continue; } await api("/api/stickers", { name: plainName(f), media: live ? await asUrl(f) : await shrink(f) }); n++; } } catch (e) { fail(e instanceof ApiError ? e : new ApiError("bad_image", 0, null)); }
    if (n) toast({ kind: "ok", title: t("stk_added", { n }) }); await loadStickers().catch(() => {}); setBusy(false);
  };
  const more = (e: React.MouseEvent<HTMLElement>) => openMenu(e.currentTarget, [{ icon: <ImagePlus size={17} />, label: t("stk_photo"), run: () => file.current?.click() }, ...(hasCamera() ? [{ icon: <Camera size={17} />, label: t("stk_cam"), run: () => void makeSticker(null) }] : [])]);
  const menu = (x: One) => (e: { clientX: number; clientY: number }) => { const f = isFav(x.media); openMenu(e, [{ icon: f ? <StarOff size={17} /> : <Star size={17} />, label: t(f ? "stk_unfav" : "stk_fav"), run: () => void setFav(x.media, x.name || "", !f) }, ...(x.own ? [{ icon: <Pencil size={17} />, label: t("stk_edit"), run: () => setEdit({ s: x.own }) }, { icon: <Trash2 size={17} />, label: t("remove"), danger: true, run: async () => { if (await confirm(t("remove") + "?", t("remove"))) { await act(api(`/api/stickers/${x.own!.id}`, undefined, "DELETE")); void loadStickers(); } } }] : [])] as Item[]); };
  const setMenu = (p: string) => (e: React.MouseEvent<HTMLElement>) => openMenu(e.currentTarget, [{ icon: <Pencil size={17} />, label: t("rename"), run: () => setEdit({ set: p }) }, { icon: <Trash2 size={17} />, label: t("remove"), danger: true, run: async () => { if (!(await confirm(t("stk_del_set"), t("remove")))) return; for (const s of mine!.filter((y) => y.pack === p)) if (!(await act(api(`/api/stickers/${s.id}`, undefined, "DELETE")))) break; void loadStickers(); } }]);
  const jump = (k: string) => { const b = box.current!, g = b.querySelector<HTMLElement>(`[data-g="${CSS.escape(k)}"]`); if (g) b.scrollTo({ top: g.offsetTop - b.offsetTop, behavior: "smooth" }); };
  return (
    <div className="emo stk">
      <div className="stk-top"><label className="find-in emo-find"><Search size={15} /><input value={q} autoFocus={!phone} onChange={(e) => setQ(e.target.value)} placeholder={t("stk_find")} aria-label={t("stk_find")} onKeyDown={(e) => { if (e.key === "Escape" && q) { e.stopPropagation(); setQ(""); } }} />{q && <IconBtn label={t("close")} tip={false} className="small" onClick={() => setQ("")}><X size={14} /></IconBtn>}</label>
        <button type="button" className="stk-add" disabled={busy} aria-haspopup="menu" aria-label={t("add_sticker")} data-tip={t("add_sticker")} onClick={more}>{busy ? <Spinner /> : <Plus size={20} />}</button></div>
      {!q && groups.length > 1 && <div className="emo-tabs">{groups.map((g) => <button key={g.key} type="button" aria-label={g.name} onClick={() => jump(g.key)}>{g.icon || <img src={g.l[0].media} alt="" loading="lazy" />}</button>)}</div>}
      <div className="stk-box" ref={box}>{!mine ? <div className="stk-grid">{Array.from({ length: 12 }, (_, i) => <i key={i} className="sk" style={{ aspectRatio: 1 }} />)}</div>
        : groups.map((g) => <section key={g.key} data-g={g.key}>{g.name && (g.set ? <h4><button type="button" aria-haspopup="menu" onClick={setMenu(g.set)}>{g.name} <Pencil size={12} /></button></h4> : <h4>{g.name}</h4>)}<div className="stk-grid">{g.l.map((x) => <Tile key={x.media} x={x} menu={menu(x)} pick={() => { usedSticker(x.media); onPick(x.media, x.name || ""); }} />)}</div></section>)}
        {mine && !groups.some((g) => g.l.length) && <div className="stk-none">{q ? <p>{t("nothing_found")}</p> : <><b>{t("no_stickers")}</b><p>{t("stk_empty_d")}</p><button type="button" className="btn primary small" onClick={() => file.current?.click()}><ImagePlus size={17} />{t("stk_make")}</button></>}</div>}</div>
      <input ref={file} type="file" hidden multiple accept="image/png,image/webp,image/jpeg,image/gif" onChange={(e) => { void add([...(e.target.files || [])]); e.target.value = ""; }} />
      <EditSticker at={edit} close={() => setEdit(null)} />
    </div>
  );
}
function Tile({ x, menu, pick }: { x: One; menu: (e: { clientX: number; clientY: number }) => void; pick: () => void }) {
  const t = useT(), hold = useHold(menu); return <button type="button" title={x.name || ""} onClick={pick} {...hold}><img src={x.media} alt={x.name || t("sticker")} loading="lazy" draggable={false} /></button>;
}
function EditSticker({ at, close }: { at: { s?: Stk; set?: string } | null; close: () => void }) {
  const t = useT(), mine = useStickers((s) => s.mine) || [], [name, setName] = useState(""), [pack, setPack] = useState(""), [busy, setBusy] = useState(false), [keep, setKeep] = useState(at); useEffect(() => { if (at) { setKeep(at); setName(at.s?.name || ""); setPack(at.s?.pack ?? at.set ?? ""); } }, [at]);
  const save = async (e: React.FormEvent) => { e.preventDefault(); e.stopPropagation(); setBusy(true); const p = pack.trim(); for (const s of at?.s ? [at.s] : mine.filter((x) => x.pack === at?.set)) if (!(await act(api("/api/stickers/edit", { id: s.id, pack: p, name: at?.s ? name.trim() : s.name || "" })))) break; await loadStickers().catch(() => {}); setBusy(false); close(); };
  return <Sheet open={!!at} onClose={close} title={t(keep?.s ? "stk_edit" : "rename")}><form className="stk-form" onSubmit={save}>{keep?.s && <><img src={keep.s.media} alt="" /><label>{t("group_name")}<input className="plain" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} /></label></>}<label>{t("stk_set")}<input className="plain" value={pack} maxLength={40} list="stk-packs" onChange={(e) => setPack(e.target.value)} /></label><datalist id="stk-packs">{[...new Set(mine.map((s) => s.pack).filter(Boolean))].map((p) => <option key={p} value={p} />)}</datalist><p className="dim">{t("stk_set_d")}</p><div className="row end"><button type="button" className="btn ghost" onClick={close}>{t("cancel")}</button><button type="submit" className="btn primary" disabled={busy || (!keep?.s && !pack.trim())}>{t("save")}</button></div></form></Sheet>;
}

// A sticker somebody sent, pressed: big, with a star, and the whole set it belongs to.
export function StickerCard({ m, close }: { m: Msg; close: () => void }) {
  const t = useT(), { mine, favs } = useStickers(), [set, setSet] = useState<{ pack: string; items: { name: string | null; media: string }[] } | null>(null), [busy, setBusy] = useState(false), src = m.blob || m.media!, fav = favs.some((f) => f.media === m.media), missing = set ? set.items.filter((x) => !mine?.some((s) => s.media === x.media)).length : 0;
  useEffect(() => { void loadStickers().catch(() => {}); if (m.id > 0) api<{ set: typeof set }>(`/api/stickers/set/${m.id}`).then((r) => setSet(r.set), () => {}); }, [m.id]);
  const take = async () => { setBusy(true); try { const r = await api<{ added: number }>(`/api/stickers/set/${m.id}`, {}); toast({ kind: "ok", title: t("stk_added", { n: r.added }) }); await loadStickers().catch(() => {}); close(); } catch (e) { fail(e); setBusy(false); } };
  return <div className="stk-card"><img className="stk-one" src={src} alt={m.mediaName || t("sticker")} />{m.mediaName && <b>{m.mediaName}</b>}
    {/^\/uploads\//.test(m.media || "") && <button type="button" className="btn" onClick={() => void setFav(m.media!, m.mediaName || "", !fav)}>{fav ? <StarOff size={17} /> : <Star size={17} />}{t(fav ? "stk_unfav" : "stk_fav")}</button>}
    {set && <><div className="stk-grid">{set.items.map((x) => <img key={x.media} src={x.media} alt={x.name || t("sticker")} loading="lazy" />)}</div>{missing ? <button type="button" className="btn primary" disabled={busy} onClick={() => void take()}><Plus size={17} />{t("stk_add_set", { name: set.pack, n: missing })}</button> : <p className="dim">{t("stk_have")}</p>}</>}
  </div>;
}
