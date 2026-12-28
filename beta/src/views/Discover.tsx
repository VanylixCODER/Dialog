// Discover, laid out the way the old design had it: a search with ideas under it, what is popular first, then everything
// as cards with banners. Servers, channels, groups and bots whose owners put them here.
import { useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import { Bot, Compass, Megaphone, Network, Search, Users, X } from "lucide-react";
import { act, fail, loadServers, useStore } from "../lib/store";
import { api } from "../lib/api";
import { go } from "../lib/router";
import { plural, useT, type Key } from "../lib/i18n";
import { hue } from "../lib/servers";
import { cx, Avatar, Empty, IconBtn, Spinner } from "../ui/ui";
import { TAB } from "../ui/Glide";
import { asAdult, openDialog } from "./Dialogs";
import { Adult } from "./ServerList";
import { openMiniApp } from "./MiniApp";

type Kind = "server" | "channel" | "group" | "bot";
type Item = { key: string; kind: Kind; id: string; name: string; about: string; banner: string; members: number; online?: number; nsfw?: boolean; active: number; created: number; mini?: string; link?: string };
type Raw = { groups: { id: number; name: string; about: string | null; channel: number; members: number; nsfw?: number; has_banner: number; last_ts: number | null; created: number }[]; bots: { login: string; name: string; description: string | null; miniapp?: string; has_banner: number }[] };
type Sv = { id: string; name: string; about: string | null; banner: boolean; nsfw: boolean; members: number; online: number; created: number; active: number; link: string };
const ICON = { server: Network, channel: Megaphone, group: Users, bot: Bot }, NAME: Record<Kind, Key> = { server: "server", channel: "channel", group: "group", bot: "bot" }, DAY = 864e5;
const TABS: ["all" | Kind, Key][] = [["all", "all"], ["server", "servers"], ["channel", "channels"], ["group", "groups"], ["bot", "tab_bots"]];

async function load(): Promise<Item[]> {
  const [d, s] = await Promise.all([api<Raw>("/api/directory"), api<{ servers: Sv[] }>("/api/v2/discover")]);
  return [
    ...s.servers.map((x): Item => ({ ...x, key: "s" + x.id, kind: "server", about: x.about || "", banner: x.banner ? `/api/server-banner/${x.id}?still=1` : "" })),
    ...d.groups.map((g): Item => ({ key: "g" + g.id, kind: g.channel ? "channel" : "group", id: String(g.id), name: g.name, about: g.about || "", banner: Number(g.has_banner) ? "/api/group-banner/" + g.id : "", members: Number(g.members), nsfw: !!g.nsfw, active: Number(g.last_ts) || 0, created: Number(g.created) || 0 })),
    ...d.bots.map((b): Item => ({ key: "b" + b.login, kind: "bot", id: b.login, name: b.name, about: b.description || "", banner: Number(b.has_banner) ? "/api/banner/" + b.login : "", members: 0, active: 0, created: 0, mini: b.miniapp || undefined }))];
}
// Words that come up most in what is listed: something to press for people who don't know what to look for.
const SKIP = new Set("the and for with you your are this that from all new here our not can have what who как для что это все при или его она они так уже ваш наш про где чтобы есть und der die das les des pour una para con los las".split(" "));
function ideas(l: Item[]) {
  const n = new Map<string, number>(); for (const x of l) for (const w of new Set(`${x.name} ${x.about}`.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [])) if (!SKIP.has(w) && !/^\d+$/.test(w)) n.set(w, (n.get(w) || 0) + 1);
  return [...n].filter(([, c]) => c > 1).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 6).map(([w]) => w);
}
const fits = (x: Item, q: string) => { const n = `${x.name} ${x.kind === "bot" ? x.id : ""}`.toLowerCase(); return n.startsWith(q) ? 3 : n.includes(q) ? 2 : x.about.toLowerCase().includes(q) ? 1 : 0; };

export function Discover() {
  const t = useT(), [all, setAll] = useState<Item[] | null>(null), [q, setQ] = useState(""), [tab, setTab] = useState<"all" | Kind>("all"), x = q.trim().toLowerCase();
  useEffect(() => { let on = true; load().then((l) => on && setAll(l), (e) => { fail(e); if (on) setAll([]); }); return () => { on = false; }; }, []);
  const words = useMemo(() => ideas(all || []), [all]), kinds = useMemo(() => new Set((all || []).map((i) => i.kind)), [all]);
  const list = (all || []).filter((i) => tab === "all" || i.kind === tab), found = x ? list.map((i) => [fits(i, x), i] as const).filter(([n]) => n).sort((a, b) => b[0] - a[0] || b[1].members - a[1].members).map(([, i]) => i) : [...list].sort((a, b) => b.members - a.members || b.active - a.active);
  const top = !x && found.length > 4 ? found.filter((i) => i.members > 0).slice(0, 3) : [], rest = found.filter((i) => !top.includes(i));
  return (
    <div className="dsc">
      <header className="dsc-hero"><h2>{t("dsc_title")}</h2><p>{t("dsc_sub")}</p>
        <label className="dsc-search"><Search size={18} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("dsc_find")} aria-label={t("dsc_find")} autoComplete="off" spellCheck={false} />{q && <IconBtn label={t("close")} tip={false} className="small" onClick={() => setQ("")}><X size={16} /></IconBtn>}</label>
        {words.length > 0 && <div className="dsc-words">{words.map((w) => <button key={w} type="button" aria-pressed={x === w} onClick={() => setQ(x === w ? "" : w)}>{w}</button>)}</div>}</header>
      <div className="dsc-tabs" role="tablist">{TABS.filter(([k]) => k === "all" || !all || kinds.has(k)).map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{tab === k && <motion.i layoutId="dsc-tab" transition={TAB} />}<span>{t(l)}</span></button>)}</div>
      {!all ? <div className="dsc-grid" aria-hidden="true">{Array.from({ length: 6 }, (_, i) => <i key={i} className="sk" style={{ height: 212 }} />)}</div> : <>
        {top.length > 0 && <><h4>{t("dsc_top")}</h4><div className="dsc-top">{top.map((i) => <One key={i.key} i={i} big />)}</div></>}
        {(x || top.length > 0) && rest.length > 0 && <h4>{x ? t("dsc_results", { q: q.trim() }) : t("dsc_more")}</h4>}
        {rest.length > 0 && <div className="dsc-grid">{rest.map((i) => <One key={i.key} i={i} />)}</div>}
        {!found.length && <Empty icon={<Compass size={28} />} title={x ? t("dsc_none", { q: q.trim() }) : t("discover_empty")} sub={t("dsc_yours")} />}
        <div className="dsc-make"><Bot size={26} /><span><b>{t("bt_own")}</b><small>{t("bt_intro")}</small></span><button type="button" className="btn small" onClick={() => openDialog({ kind: "bot" })}>{t("new_bot")}</button></div></>}
    </div>
  );
}
function One({ i, big }: { i: Item; big?: boolean }) {
  const t = useT(), has = useStore((s) => (i.kind === "server" ? s.servers.some((x) => x.id === i.id) : i.kind !== "bot" && s.chats.some((c) => c.id === i.id))), [busy, setBusy] = useState(false), [bad, setBad] = useState(false), Icon = ICON[i.kind], now = Date.now(), n = i.members ? plural(i.members, "members_one", "members_few", "members_many") : t(NAME[i.kind]);
  const open = async () => {
    if (busy) return; if (i.kind === "bot") return go("/app/dm/" + i.id); if (has) return go(i.kind === "server" ? i.link || "/app/s/" + i.id : "/app/g/" + i.id);
    await asAdult(!!i.nsfw, async () => {
      setBusy(true);
      if (i.kind === "server") { try { const r = await api<{ link: string }>(`/api/v2/servers/${i.id}/join`, {}); loadServers(); go(r.link); } catch (e) { fail(e); } } else if (await act(api(`/api/groups/${i.id}/join`, {}))) go("/app/g/" + i.id);
      setBusy(false);
    });
  };
  return (
    <article className={cx("dsc-item", big && "big")} style={{ "--h": hue(i.name) } as React.CSSProperties}>
      <span className="dsc-ban">{i.banner && !bad && <img src={i.banner} alt="" loading="lazy" onError={() => setBad(true)} />}<em><Icon size={12} />{t(NAME[i.kind])}</em></span>
      <Avatar server={i.kind === "server" ? i.id : undefined} group={i.kind === "group" || i.kind === "channel" ? i.id : undefined} channel={i.kind === "channel"} login={i.kind === "bot" ? i.id : undefined} name={i.name} size={big ? 64 : 52} />
      <b>{i.name}{i.nsfw && <Adult />}</b><p>{i.about || n}</p>
      <span className="dsc-meta"><small>{n}</small>{!!i.online && <small>{t("online_n", { n: i.online })}</small>}{i.active > now - DAY && <em className="live"><i />{t("dsc_active")}</em>}{i.created > now - 7 * DAY && <em className="new">{t("dsc_new")}</em>}{i.mini && <button type="button" className="dsc-mini" onClick={() => void openMiniApp({ url: i.mini!, name: i.name, login: i.id })}>{t("mapp_open")}</button>}</span>
      <button type="button" className="dsc-act" data-join={(!has && i.kind !== "bot") || undefined} aria-label={`${t(i.kind === "bot" ? "message" : has ? "open" : "join")}: ${i.name}`} onClick={() => void open()}>{busy ? <Spinner /> : t(i.kind === "bot" ? "message" : has ? "open" : "join")}</button>
    </article>
  );
}
