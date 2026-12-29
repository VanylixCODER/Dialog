// Settings → Appearance: ready themes, the theme studio, the workshop, and how big things are.
// While a theme is being edited the whole app wears it; leaving without saving puts the old one back
// and keeps the draft on this device.
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Check, Copy, Dices, Download, Globe, GlobeLock, ImagePlus, Paintbrush, Pencil, Pipette, Plus, Redo2, Search, Share2, SlidersHorizontal, Sparkles, Store, Trash2, TriangleAlert, Undo2, X } from "lucide-react";
import { motion } from "framer-motion";
import { act, fail, toast } from "../lib/store";
import { api, ApiError, upload } from "../lib/api";
import { go, useRoute } from "../lib/router";
import { useT, type Key } from "../lib/i18n";
import { applyDisplay, applyTheme, BUBBLES, contrast, currentTheme, DEF, fromPicture, inkOf, patternCss, PATTERNS, PRESETS, readableInk, readCode, rgb, surprise, textSize, themeCode, THEMES, userTokens, washCss, WASHES, zoom, type Tokens } from "../lib/theme";
import { emojiSrc, SETS, setEmoji, useEmoji } from "../lib/emoji";
import { Switch } from "../bencho/Switch";
import { confirm, cx, Empty, IconBtn, openMenu, Sheet, usePhone, type Item } from "../ui/ui";
import { TAB } from "../ui/Glide";
import { SkCards } from "../ui/Skeleton";
import { bytes, cropped, pickImage } from "../ui/image";
import { copy } from "./Message";
import { Card, Row } from "./Settings";

type Tk = Partial<Tokens>;
export type Theme = { id: number; name: string; owner: string; tokens: Tk; published?: boolean; installs?: number };
type Draft = { id: number | null; name: string; t: Tk };
const TABS = [["", "themes", Paintbrush], ["studio", "studio", SlidersHorizontal], ["workshop", "workshop", Store], ["display", "display", Pipette]] as const;
const DRAFT = "dialog_beta_draft";
const draft = (): Draft | null => { try { const d = JSON.parse(localStorage.getItem(DRAFT) || "null"); return d && d.t ? d : null; } catch { return null; } };
const keep = (d: Draft) => localStorage.setItem(DRAFT, JSON.stringify(d));
const tab = (k: string) => go("/app/settings/look" + (k ? "-" + k : ""), { replace: true });
const edit = (d: Draft) => { keep(d); tab("studio"); };

export function Look() {
  const t = useT(), r = useRoute(), last = useRef(""), cur = r.view === "settings" ? (last.current = r.tab.split("-")[1] || "") : last.current, at = TABS.some((x) => x[0] === cur) ? cur : "";
  return (
    <>
      <div className="tabs look-tabs" role="tablist">{TABS.map(([k, l, Icon]) => <button key={k} type="button" role="tab" aria-selected={at === k} onClick={() => tab(k)}>{at === k && <motion.i layoutId="look-tab" className="tab-ind" transition={TAB} />}<span><Icon size={15} />{t(l)}</span></button>)}</div>
      {at === "studio" ? <Studio /> : at === "workshop" ? <Workshop /> : at === "display" ? <Display /> : <Themes />}
    </>
  );
}

// ---------- a theme as a tiny picture of the app ----------
const ok = (c: string | undefined, d: string) => (/^#[0-9a-f]{3,8}$/i.test(c || "") ? c! : d);
const RAD = { soft: 5, round: 9, sharp: 1, outline: 4 };
function Mock({ t: k }: { t: Tk }) {
  const p = ok(k.primary, DEF.primary), bg = ok(k.bg, DEF.bg), ink = ok(inkOf(k), "#888888"), rk = Math.min(2, Number(k.radius ?? 1)), mine = ok(k.mine, ""), out = k.bubble === "outline", r = (RAD[k.bubble || "soft"] ?? 5) * rk, pr = rgb(p).join(", "), sr = rgb(ok(k.secondary, p)).join(", ");
  const img = /^(https:\/\/|\/uploads\/)[^\s"'()\\<>]+$/.test(k.bgImage || "") ? `linear-gradient(rgba(${rgb(bg).join(",")}, ${k.dim ?? 0.55}) 0 0), url("${k.bgImage}") center / cover` : "", wall = [patternCss(k.pattern, pr), washCss(k.wash, pr, sr)].filter(Boolean).join(", ");
  const bub = (own: boolean, w: string): CSSProperties => ({ width: w, borderRadius: r, background: out ? "transparent" : own ? mine || `rgba(${pr}, .3)` : `color-mix(in srgb, ${bg} 86%, ${ink})`, boxShadow: out ? `inset 0 0 0 1px ${own ? p : `rgba(${pr}, .4)`}` : undefined });
  return (
    <span className="mock" aria-hidden="true" style={{ background: bg, color: ink }}>
      <i className="mock-side" style={{ borderColor: `rgba(${pr}, .25)` }}>{[p, ok(k.secondary, p), ink].map((c, i) => <s key={i}><u style={{ background: c, borderRadius: rk ? 9 : 0 }} /><em /></s>)}</i>
      <i className="mock-chat" style={{ background: img || (wall ? wall + ", " + bg : undefined) }}><b style={bub(false, "58%")} /><b style={bub(true, "48%")} className="me" /><b style={bub(false, "38%")} /><q style={{ borderRadius: 8 * rk, boxShadow: `inset 0 0 0 1px rgba(${pr}, .35)` }}><u style={{ background: p, borderRadius: rk ? 9 : 0, boxShadow: k.glow ? `0 0 ${8 * k.glow}px ${p}` : undefined }} /></q></i>
    </span>
  );
}
const STOCK: Record<string, Tk> = { matrix: { primary: "#00ff5a", secondary: "#88ffaa", bg: "#000604", mine: "#00401c" }, mono: { primary: "#ffffff", secondary: "#71717a", bg: "#0a0a0a", mine: "#ffffff", text: "#d4d4d4" }, flashbang: { primary: "#15803d", secondary: "#374151", bg: "#ffffff", mine: "#15803d", text: "#363c47" }, aero: { primary: "#245edb", secondary: "#3c9a3c", bg: "#ece9d8", mine: "#c1d2ee", text: "#222222", radius: 0 } };
function Pick({ name, sub, tk, on, onUse, onMore }: { name: string; sub?: string; tk: Tk; on?: boolean; onUse: () => void; onMore?: (el: HTMLElement) => void }) {
  const t = useT();
  return <div className="theme" data-on={on || undefined}><button type="button" className="theme-go" aria-pressed={!!on} onClick={onUse}><Mock t={tk} /><b>{name}</b>{sub && <small>{sub}</small>}{on && <i className="theme-ok"><Check size={13} /></i>}</button>{onMore && <IconBtn label={t("more")} tip={false} className="small theme-more" onClick={(e) => onMore(e.currentTarget)}>⋯</IconBtn>}</div>;
}

function Themes() {
  const t = useT(), [cur, setCur] = useState(currentTheme), [worn, setWorn] = useState(() => JSON.stringify(userTokens())), [mine, setMine] = useState<Theme[] | null>(null);
  const load = () => api<{ themes: Theme[] }>("/api/themes").then((r) => setMine(r.themes), () => setMine([])); useEffect(() => { void load(); }, []);
  const use = (k: string, tk?: Tk) => { applyTheme(k, tk, true); setCur(k); setWorn(JSON.stringify(tk || null)); }, is = (tk: Tk) => cur === "user" && worn === JSON.stringify(tk);
  const more = (x: Theme) => (el: HTMLElement) => openMenu(el, [
    { icon: <Pencil size={17} />, label: t("edit"), run: () => edit({ id: x.id, name: x.name, t: x.tokens }) }, { icon: <Copy size={17} />, label: t("duplicate"), run: () => edit({ id: null, name: x.name + " 2", t: x.tokens }) }, { icon: <Share2 size={17} />, label: t("copy_code"), run: () => copy(themeCode(x.tokens)) },
    { icon: x.published ? <GlobeLock size={17} /> : <Globe size={17} />, label: t(x.published ? "unpublish" : "publish"), run: async () => { if (await act(api(`/api/themes/${x.id}/publish`, { published: !x.published }), t(x.published ? "saved" : "published"))) void load(); } }, "-",
    { icon: <Trash2 size={17} />, label: t("del"), danger: true, run: async () => { if (await confirm(t("del_theme_q", { name: x.name }), t("del")) && await act(api("/api/themes/" + x.id, undefined, "DELETE"))) void load(); } }] as Item[]);
  return (
    <>
      <Card title={t("themes")}><div className="themes">{THEMES.map((x) => <Pick key={x.key} name={t(x.name)} tk={STOCK[x.key]} on={cur === x.key} onUse={() => use(x.key)} />)}</div></Card>
      <Card title={t("my_themes")}><div className="themes"><button type="button" className="theme theme-new" onClick={() => edit({ id: null, name: "", t: { ...DEF, ...(cur === "user" ? userTokens() : STOCK[cur]) } })}><span><Plus size={24} /></span><b>{t("new_theme")}</b></button>{mine === null ? <i className="sk theme-sk" /> : mine.map((x) => <Pick key={x.id} name={x.name} sub={x.published ? t("in_workshop") : undefined} tk={x.tokens} on={is(x.tokens)} onUse={() => use("user", x.tokens)} onMore={more(x)} />)}</div></Card>
      <Card title={t("ideas")}><div className="themes">{PRESETS.map((x) => <Pick key={x.name} name={x.name} tk={x.t} on={is(x.t)} onUse={() => use("user", x.t)} onMore={(el) => openMenu(el, [{ icon: <Pencil size={17} />, label: t("change_it"), run: () => edit({ id: null, name: x.name, t: x.t }) }])} />)}</div></Card>
    </>
  );
}

// ---------- studio ----------
const FONTS = ["", "Inter", "Roboto", "Poppins", "Nunito", "Rubik", "Space Grotesk", "Comfortaa", "Playfair Display", "JetBrains Mono", "Pixelify Sans", "VT323"];
const MAIN = [["primary", "c_primary"], ["secondary", "c_secondary"], ["bg", "c_bg"], ["text", "c_text"], ["mine", "c_mine"]] as const, EXTRA = [["border", "c_border"], ["online", "online"], ["dnd", "dnd"], ["offline", "offline"]] as const;
function Studio() {
  const t = useT(), phone = usePhone(), first = useMemo<Draft>(() => draft() || { id: null, name: "", t: { ...DEF, ...(currentTheme() === "user" ? userTokens() : STOCK[currentTheme()]) } }, []);
  const [d, setD] = useState(first), [past, setPast] = useState<Tk[]>([]), [next, setNext] = useState<Tk[]>([]), [busy, setBusy] = useState(""), saved = useRef(false), at = useRef(0), k = d.t;
  // The theme worn before the studio opened comes back unless this one is saved.
  useEffect(() => { const key = currentTheme(), tk = userTokens(); applyTheme("user", first.t); return () => { if (!saved.current) applyTheme(key, tk); }; }, []);
  const wear = (n: Draft) => { setD(n); keep(n); saved.current = false; applyTheme("user", n.t); };
  const set = (p: Tk) => { const now = Date.now(); if (now - at.current > 450) { setPast((l) => [...l.slice(-60), k]); setNext([]); } at.current = now; wear({ ...d, t: { ...k, ...p } }); };
  const jump = (p: Tk) => { at.current = 0; set(p); at.current = 0; };
  const undo = () => { const p = past.at(-1); if (!p) return; setPast(past.slice(0, -1)); setNext([k, ...next]); wear({ ...d, t: p }); }, redo = () => { const p = next[0]; if (!p) return; setNext(next.slice(1)); setPast([...past, k]); wear({ ...d, t: p }); };
  useEffect(() => { const f = (e: KeyboardEvent) => { if (!(e.ctrlKey || e.metaKey) || e.code !== "KeyZ" || (e.target as HTMLElement).matches?.("input:not([type=range]):not([type=color]), textarea")) return; e.preventDefault(); e.shiftKey ? redo() : undo(); }; addEventListener("keydown", f); return () => removeEventListener("keydown", f); });
  const save = async () => {
    const name = d.name.trim() || t("my_theme"); setBusy("save");
    try { await api("/api/themes", { id: d.id, name, tokens: k }); saved.current = true; localStorage.removeItem(DRAFT); applyTheme("user", k); toast({ kind: "ok", title: t("theme_saved", { name }) }); tab(""); } catch (e) { fail(e); } setBusy("");
  };
  const picture = async (as: "colors" | "wall") => {
    const f = await pickImage(); if (!f) return; setBusy(as);
    try {
      const p: Tk = as === "colors" ? await fromPicture(f) : {};
      if (as === "wall") { const b = await createImageBitmap(f), z = Math.min(1, 2000 / Math.max(b.width, b.height)), small = bytes(await cropped(f, Math.round(b.width * z), Math.round(b.height * z))); p.bgImage = (await upload(small, { name: "wallpaper" }).done).media; }
      jump(p);
    } catch (e) { fail(e instanceof ApiError ? e : new ApiError("bad_image", 0, null)); } setBusy("");
  };
  const [code, setCode] = useState<string | null>(null), pasted = readCode(code || "");
  const cr = contrast(inkOf(k), ok(k.bg, DEF.bg)), good = cr >= 4.5;
  const colour = ([f, l]: readonly [keyof Tokens, Key]) => <Colour key={f} label={t(l)} value={ok(k[f] as string, "")} auto={f === "text" ? inkOf(k) : f === "border" || f === "mine" ? ok(k.primary, DEF.primary) : DEF[f] as string} clear={f === "text" || f === "mine" || f === "border"} onChange={(v) => set({ [f]: v })} />;
  const tiles = <T extends string>(list: readonly T[], on: T, prefix: string, draw: (x: T) => ReactNode, put: (x: T) => void, label: string) => <div className="opts" role="radiogroup" aria-label={label}>{list.map((x) => <button key={x} type="button" role="radio" aria-checked={on === x} onClick={() => put(x)}>{draw(x)}<small>{t((prefix + x) as Key)}</small></button>)}</div>;
  const pr = rgb(ok(k.primary, DEF.primary)).join(", "), sr = rgb(ok(k.secondary, DEF.secondary)).join(", ");
  return (
    <div className="studio">
      <div className="st-top">
        <input className="plain" value={d.name} maxLength={40} placeholder={t("theme_name")} aria-label={t("theme_name")} onChange={(e) => { const n = { ...d, name: e.target.value }; setD(n); keep(n); }} />
        <IconBtn label={t("undo")} disabled={!past.length} onClick={undo}><Undo2 size={18} /></IconBtn><IconBtn label={t("redo")} disabled={!next.length} onClick={redo}><Redo2 size={18} /></IconBtn>
        <IconBtn label={t("more")} onClick={(e) => openMenu(e.currentTarget, [{ icon: <Share2 size={17} />, label: t("copy_code"), run: () => copy(themeCode(k)) }, { icon: <Download size={17} />, label: t("use_code"), run: () => setCode("") }, { icon: <Trash2 size={17} />, label: t("start_over"), danger: true, run: () => jump({ ...DEF, text: "", mine: "", bubble: "soft", pattern: "none", wash: "none", glow: 0 }) }])}><Share2 size={18} /></IconBtn>
        <button type="button" className="btn primary" disabled={!!busy} onClick={save}>{t("save")}</button>
      </div>
      <div className="st-cols">
        <Preview small={phone} />
        <div className="st-set">
          <div className="st-magic"><button type="button" onClick={() => jump(surprise())}><Dices size={20} /><span>{t("surprise")}</span></button><button type="button" disabled={!!busy} onClick={() => picture("colors")}><Sparkles size={20} /><span>{t("from_picture")}</span></button></div>
          <div className="st-pre" aria-label={t("ideas")}>{PRESETS.map((x) => <button key={x.name} type="button" title={x.name} aria-label={x.name} onClick={() => jump({ text: "", mine: "", bubble: "soft", pattern: "none", wash: "none", glow: 0, ...x.t })}><i style={{ background: `linear-gradient(135deg, ${x.t.bg} 50%, ${x.t.primary} 50% 76%, ${x.t.secondary} 76%)` }} /></button>)}</div>
          <Card title={t("colours")}><div className="cols">{MAIN.map((x) => colour(x))}</div>
            <p className={cx("st-read", !good && "bad")}>{good ? <Check size={15} /> : <TriangleAlert size={15} />}<span>{t(good ? "read_ok" : "read_bad")} · {cr.toFixed(1)}</span>{!good && <button type="button" className="btn small" onClick={() => jump({ text: readableInk(ok(k.bg, DEF.bg)) })}>{t("fix")}</button>}</p>
            <details><summary>{t("more")}</summary><div className="cols">{EXTRA.map((x) => colour(x))}</div></details></Card>
          <Card title={t("bubbles")}>{tiles(BUBBLES, k.bubble || "soft", "bub_", (x) => <i className="opt-b" data-b={x}><b /><b /></i>, (bubble) => jump({ bubble }), t("bubbles"))}</Card>
          <Card title={t("backdrop")}>{tiles(PATTERNS, k.pattern || "none", "pat_", (x) => <i style={{ background: patternCss(x, pr) || undefined, backgroundSize: { dots: "11px 11px", grid: "14px 14px", rain: "10px 40px" }[x as "dots"] }} />, (pattern) => jump({ pattern }), t("backdrop"))}
            {tiles(WASHES, k.wash || "none", "wash_", (x) => <i style={{ background: washCss(x, pr, sr) || undefined }} />, (wash) => jump({ wash }), t("backdrop"))}
            <Row title={t("picture")}><span className="row">{k.bgImage && <button type="button" className="btn ghost small" onClick={() => jump({ bgImage: "" })}><X size={15} />{t("remove")}</button>}<button type="button" className="btn small" disabled={!!busy} onClick={() => picture("wall")}><ImagePlus size={15} />{t("choose")}</button></span></Row>
            {k.bgImage && <Slide label={t("s_dim")} min={0} max={0.95} step={0.05} value={k.dim ?? 0.55} show={(v) => Math.round(v * 100) + "%"} onChange={(dim) => set({ dim })} />}</Card>
          <Card title={t("shape")}>
            <Slide label={t("s_round")} min={0} max={2} step={0.1} value={Number(k.radius ?? 1)} show={(v) => Math.round(v * 100) + "%"} onChange={(radius) => set({ radius })} />
            <Slide label={t("s_glow")} min={0} max={1} step={0.05} value={k.glow || 0} show={(v) => Math.round(v * 100) + "%"} onChange={(glow) => set({ glow })} />
            <Slide label={t("s_solid")} min={0.4} max={1} step={0.02} value={k.alpha ?? 1} show={(v) => Math.round(v * 100) + "%"} onChange={(alpha) => set({ alpha })} />
            <Slide label={t("s_blur")} min={0} max={30} step={1} value={k.blur || 0} show={(v) => v + " px"} onChange={(blur) => set({ blur })} /></Card>
          <Card title={t("font")}><div className="fonts" role="radiogroup" aria-label={t("font")}>{FONTS.map((f) => <button key={f} type="button" role="radio" aria-checked={(k.font || "") === f} style={f ? { fontFamily: `"Dialog Emoji", "${f}", var(--font-ui)` } : undefined} onClick={() => jump({ font: f })}>{f || t("auto")}</button>)}</div><FontLinks /></Card>
        </div>
      </div>
      <Sheet open={code !== null} onClose={() => setCode(null)} title={t("use_code")}><textarea className="plain" rows={4} data-autofocus value={code || ""} placeholder={t("paste_code")} aria-label={t("paste_code")} spellCheck={false} onChange={(e) => setCode(e.target.value)} />{!!code?.trim() && !pasted && <p className="field-err">{t("bad_code_theme")}</p>}{pasted && <div className="code-mock"><Mock t={pasted} /></div>}<div className="row end"><button type="button" className="btn primary" disabled={!pasted} onClick={() => { jump({ ...DEF, ...pasted }); setCode(null); }}>{t("use_it")}</button></div></Sheet>
    </div>
  );
}
// Each font button is written in its own font; only the letters of the names are fetched.
const FontLinks = () => <link rel="stylesheet" href={"https://fonts.googleapis.com/css2?" + FONTS.filter(Boolean).map((f) => "family=" + f.replace(/ /g, "+")).join("&") + "&display=swap&text=" + encodeURIComponent([...new Set(FONTS.join(""))].join(""))} />;
function Slide({ label, value, show, onChange, ...p }: { label: string; value: number; show: (v: number) => string; onChange: (v: number) => void; min: number; max: number; step: number }) {
  return <label className="slide"><span>{label}</span><input type="range" {...p} value={value} style={{ "--at": ((value - p.min) / (p.max - p.min)) * 100 + "%" } as CSSProperties} onChange={(e) => onChange(Number(e.target.value))} /><small>{show(value)}</small></label>;
}
function Colour({ label, value, auto, clear, onChange }: { label: string; value: string; auto: string; clear?: boolean; onChange: (v: string) => void }) {
  const t = useT(), [typed, setTyped] = useState<string | null>(null), shown = value || auto, six = "#" + rgb(shown).map((n) => n.toString(16).padStart(2, "0")).join("");
  return (
    <div className="colour"><label><i style={{ background: shown }} /><input type="color" value={six} aria-label={label} onChange={(e) => onChange(e.target.value)} /></label><span><b>{label}</b><input value={typed ?? (value || t("auto"))} spellCheck={false} aria-label={label + " HEX"} onFocus={(e) => { setTyped(value || shown); const el = e.target; requestAnimationFrame(() => el.select()); }} onBlur={() => setTyped(null)} onChange={(e) => { const v = e.target.value.trim(); setTyped(v); const h = v.startsWith("#") ? v : "#" + v; if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(h)) onChange(h); }} /></span>{clear && value && <IconBtn label={t("auto")} className="small" onClick={() => onChange("")}><X size={14} /></IconBtn>}</div>
  );
}
// Real pieces of the app, so what you see is what you get.
function Preview({ small }: { small?: boolean }) {
  const t = useT();
  return (
    <aside className="st-view" aria-hidden="true" data-small={small || undefined}>
      <header><i className="st in" data-st="online" /><b>Dialog</b><i className="badge">3</i></header>
      <div className="msgs-box"><div className="msgs-in"><div className="msg first last"><div className="bub-wrap"><div className="bub"><span className="txt">{t("pv_1")}</span></div></div></div><div className="msg mine first"><div className="bub-wrap"><div className="bub"><span className="txt">{t("pv_2")}</span></div></div></div><div className="msg mine last"><div className="bub-wrap"><div className="bub"><span className="txt">👀</span></div></div></div><div className="msg first last"><div className="bub-wrap"><div className="bub"><div className="quote"><b>{t("you")}</b><span>{t("pv_2")}</span></div><span className="txt">{t("pv_3")}</span></div></div></div></div></div>
      <footer><span className="plain">{t("message_ph")}</span><i className="btn primary small">{t("send")}</i></footer>
    </aside>
  );
}

// ---------- workshop ----------
function Workshop() {
  const t = useT(), [q, setQ] = useState(""), [sort, setSort] = useState<"popular" | "new">("popular"), [list, setList] = useState<Theme[] | null>(null), [worn, setWorn] = useState(() => (currentTheme() === "user" ? JSON.stringify(userTokens()) : ""));
  useEffect(() => { let on = true; const i = setTimeout(() => api<{ themes: Theme[] }>(`/api/themes/workshop?sort=${sort}&q=${encodeURIComponent(q.trim())}`).then((r) => on && setList(r.themes), () => on && setList([])), q ? 180 : 0); return () => { on = false; clearTimeout(i); }; }, [q, sort]);
  const use = (x: Theme) => { applyTheme("user", x.tokens, true); setWorn(JSON.stringify(x.tokens)); void api(`/api/themes/${x.id}/install`, {}).catch(() => {}); };
  const more = (x: Theme) => (el: HTMLElement) => openMenu(el, [{ icon: <Download size={17} />, label: t("keep_theme"), run: () => void act(api("/api/themes", { name: x.name, tokens: x.tokens }), t("saved")) }, { icon: <Pencil size={17} />, label: t("change_it"), run: () => edit({ id: null, name: x.name, t: x.tokens }) }, { icon: <Share2 size={17} />, label: t("copy_code"), run: () => copy(themeCode(x.tokens)) }]);
  return (
    <>
      <div className="row shop-top"><label className="find-in"><Search size={16} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("shop_find")} aria-label={t("shop_find")} /></label><div className="seg" role="radiogroup" aria-label={t("sort")}>{(["popular", "new"] as const).map((s) => <button key={s} type="button" role="radio" aria-checked={sort === s} onClick={() => setSort(s)}>{t(("sort_" + s) as Key)}</button>)}</div></div>
      {!list ? <SkCards n={8} h={150} /> : list.length ? <div className="themes">{list.map((x) => <Pick key={x.id} name={x.name} sub={t("workshop_by", { name: x.owner }) + (x.installs ? ` · ${x.installs}` : "")} tk={x.tokens} on={worn === JSON.stringify(x.tokens)} onUse={() => use(x)} onMore={more(x)} />)}</div> : <Empty icon={<Store size={28} />} title={t(q ? "nothing_found" : "workshop_empty")} sub={q ? undefined : t("workshop_empty_d")}>{!q && <button type="button" className="btn primary" onClick={() => tab("studio")}>{t("studio")}</button>}</Empty>}
    </>
  );
}

// ---------- display ----------
const again = () => { applyDisplay(); dispatchEvent(new Event("resize")); };
export function Scale() {
  const t = useT(), [v, setV] = useState(() => Math.round(zoom() * 100)), [auto, setAuto] = useState(!localStorage.getItem("dialog_ui_scale"));
  const put = (n: number) => { setV(n); setAuto(false); localStorage.setItem("dialog_ui_scale", String(n / 100)); again(); };
  // Applied on release: the slider would run away from the finger if the page resized under it.
  return <Row title={t("ui_scale")}><span className="range"><input type="range" min={80} max={200} step={5} value={v} aria-label={t("ui_scale")} style={{ "--at": (v - 80) / 1.2 + "%" } as CSSProperties} onChange={(e) => setV(Number(e.target.value))} onPointerUp={(e) => put(Number(e.currentTarget.value))} onKeyUp={(e) => put(Number(e.currentTarget.value))} /><small>{v}%</small><button type="button" className="btn small ghost" aria-pressed={auto} onClick={() => { localStorage.removeItem("dialog_ui_scale"); again(); setV(Math.round(zoom() * 100)); setAuto(true); }}>{t("auto")}</button></span></Row>;
}
const put = (k: string, v: string) => { localStorage.setItem(k, v); applyDisplay(); };
// Sizes and the shape of avatars: here and in Settings, Preferences.
export function Sizes() {
  const t = useT(), [text, setText] = useState(textSize), [dense, setDense] = useState(localStorage.getItem("dialog_beta_dense") === "1"), [shape, setShape] = useState(localStorage.getItem("dialog_ava_shape") || "theme");
  return (
    <>
      <Card title={t("sizes")}><Scale /><Slide label={t("text_size")} min={0.85} max={1.5} step={0.05} value={text} show={(v) => Math.round(v * 100) + "%"} onChange={(v) => { setText(v); put("dialog_beta_text", String(v)); }} /><Row title={t("dense")} sub={t("dense_d")}><Switch on={dense} label={t("dense")} onChange={(v) => { setDense(v); put("dialog_beta_dense", v ? "1" : "0"); }} /></Row></Card>
      <Card title={t("ava_shape")}><div className="opts" role="radiogroup" aria-label={t("ava_shape")}>{(["theme", "circle", "rounded", "square"] as const).map((k) => <button key={k} type="button" role="radio" aria-checked={shape === k} onClick={() => { setShape(k); put("dialog_ava_shape", k); }}><i className="opt-a" data-a={k} /><small>{t(("av_" + k) as Key)}</small></button>)}</div></Card>
      <EmojiSet />
    </>
  );
}
const FACES = ["😂", "❤️", "👍"];
function EmojiSet() {
  const t = useT(), set = useEmoji((s) => s.set);
  return <Card title={t("emo_set")}><p className="dim small">{t("emo_set_d")}</p><div className="opts" role="radiogroup" aria-label={t("emo_set")}>{SETS.map((k) => <button key={k} type="button" role="radio" aria-checked={set === k} onClick={() => setEmoji(k)}><i className="opt-e" data-e={k}>{FACES.map((e) => (k === "own" ? <span key={e}>{e}</span> : <img key={e} src={emojiSrc(e, k)} alt="" draggable={false} />))}</i><small>{t(("emo_" + k) as Key)}</small></button>)}</div></Card>;
}
export function Motion() { const t = useT(), [mot, setMot] = useState(localStorage.getItem("dialog_beta_motion") !== "0"); return <Row title={t("motion")} sub={t("motion_d")}><Switch on={mot} label={t("motion")} onChange={(v) => { setMot(v); put("dialog_beta_motion", v ? "1" : "0"); }} /></Row>; }
function Display() {
  const t = useT(), [wp, setWp] = useState(!!localStorage.getItem("dialog_bg_global"));
  const background = async () => { const f = await pickImage(); if (!f) return; try { const b = await createImageBitmap(f), z = Math.min(1, 1600 / Math.max(b.width, b.height)); localStorage.setItem("dialog_bg_global", await cropped(f, Math.round(b.width * z), Math.round(b.height * z))); setWp(true); } catch { fail(new ApiError("bad_image", 0, null)); } };
  return (
    <>
      <Preview small />
      <Sizes />
      <Card><Row title={t("wallpaper")} sub={t("wallpaper_d")}><span className="row">{wp && <button type="button" className="btn ghost small" onClick={() => { localStorage.removeItem("dialog_bg_global"); setWp(false); }}>{t("remove")}</button>}<button type="button" className="btn small" onClick={background}>{t("choose")}</button></span></Row><Motion /></Card>
    </>
  );
}
