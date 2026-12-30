import { useEffect, useState } from "react";
import { Command } from "cmdk";
import { Bot, CircleHelp, Bell, Hash, Megaphone, Moon, Network, Volume2, Palette as Pal, Puzzle, Search, Settings as Cog, UserRound, Users, UsersRound } from "lucide-react";
import { callBuddy } from "./buddy-open";
import { setStatus, useStore } from "../lib/store";
import { api } from "../lib/api";
import { go } from "../lib/router";
import { useT, type Key } from "../lib/i18n";
import { applyTheme, THEMES } from "../lib/theme";
import type { Person } from "../lib/types";
import { Avatar, Sheet } from "../ui/ui";
import { openDialog } from "./Dialogs";
import { useSorted } from "./Sidebar";
import { joinVoice } from "./ServerList";
import { shutPalette as shut, usePalette } from "./palette-open";

export function Palette() { const t = useT(), open = usePalette((s) => s.open); return <Sheet open={open} onClose={shut} title={t("search")} className="pal"><Body /></Sheet>; }
function Body() {
  const t = useT(), chats = useSorted(), friends = useStore((s) => s.people.friends), servers = useStore((s) => s.servers), [q, setQ] = useState(""), [found, setFound] = useState<Person[]>([]);
  useEffect(() => { if (q.trim().length < 2) return setFound([]); let on = true; const i = setTimeout(() => api<{ users: Person[] }>("/api/users/search?q=" + encodeURIComponent(q.trim().replace(/^@/, ""))).then((r) => on && setFound(r.users), () => {}), 180); return () => { on = false; clearTimeout(i); }; }, [q]);
  const have = new Set(chats.map((c) => c.login)), extra = friends.filter((f) => !have.has(f.login)), known = new Set([...have, ...friends.map((f) => f.login)]), run = (f: () => void) => () => { shut(); f(); };
  const pages: [string, Key, typeof Cog][] = [["people", "people", Users], ...(useStore.getState().push.alerts !== false ? [["alerts", "alerts", Bell] as [string, Key, typeof Cog]] : []), ["plugins", "plugins", Puzzle], ["plugins/create", "pl_make", Puzzle], ["settings/general", "tab_general", Cog], ["settings/profile", "tab_profile", UserRound], ["settings/account", "tab_account", Cog], ["settings/look", "tab_look", Pal], ["settings/look-studio", "studio", Pal], ["settings/sound", "tab_sound", Cog], ["settings/notifications", "tab_notifications", Cog], ["settings/privacy", "tab_privacy", Cog], ["settings/devices", "tab_devices", Cog], ["settings/feedback", "tab_feedback", Cog], ...(useStore.getState().me?.admin ? [["admin", "admin", Cog] as [string, Key, typeof Cog]] : [])];
  return (
    <Command label={t("search")} loop>
      <div className="find-in"><Search size={17} /><Command.Input autoFocus value={q} onValueChange={setQ} placeholder={t("search_ph")} /></div>
      <Command.List>
        <Command.Empty>{t("nothing_found")}</Command.Empty>
        <Command.Group heading={t("chats")}>{chats.map((c) => <Command.Item key={c.room} value={`${c.name} ${c.login || ""} ${c.room}`} onSelect={run(() => go(c.link))}><Avatar login={c.login} group={c.id} channel={c.kind === "channel"} name={c.name} size={28} /><span>{c.name}</span>{c.unread > 0 && <b className="badge">{c.unread}</b>}</Command.Item>)}</Command.Group>
        {servers.some((s) => s.channels.length) && <Command.Group heading={t("servers")}>{servers.flatMap((s) => s.channels.map((c) => <Command.Item key={c.room} value={`${c.name} ${s.name} ${c.room}`} onSelect={run(() => (c.voice && c.join ? joinVoice(s, c) : go(c.link)))}>{c.voice ? <Volume2 size={17} /> : <Hash size={17} />}<span>{c.name}</span><small>{s.name}</small>{c.pings > 0 && <b className="badge">{c.pings}</b>}</Command.Item>))}</Command.Group>}
        {(extra.length > 0 || found.some((p) => !known.has(p.login))) && <Command.Group heading={t("people")}>{[...extra, ...found.filter((p) => !known.has(p.login))].map((p) => <Command.Item key={p.login} value={`${p.name} ${p.login}`} onSelect={run(() => go("/app/dm/" + p.login))}><Avatar login={p.login} name={p.name} size={28} /><span>{p.name}</span><small>&lrm;@{p.login}</small></Command.Item>)}</Command.Group>}
        <Command.Group heading={t("settings")}>
          {pages.map(([to, k, Icon]) => <Command.Item key={to} value={`${t(k)} ${to}`} onSelect={run(() => go("/app/" + to))}><Icon size={17} /><span>{t(k)}</span></Command.Item>)}
          <Command.Item value={t("new_group")} onSelect={run(() => openDialog({ kind: "create", channel: false }))}><UsersRound size={17} /><span>{t("new_group")}</span></Command.Item><Command.Item value={t("new_channel")} onSelect={run(() => openDialog({ kind: "create", channel: true }))}><Megaphone size={17} /><span>{t("new_channel")}</span></Command.Item><Command.Item value={t("sv_new")} onSelect={run(() => openDialog({ kind: "server" }))}><Network size={17} /><span>{t("sv_new")}</span></Command.Item><Command.Item value={t("new_bot")} onSelect={run(() => openDialog({ kind: "bot" }))}><Bot size={17} /><span>{t("new_bot")}</span></Command.Item>
          <Command.Item value={t("k_buddy") + " help"} onSelect={run(callBuddy)}><CircleHelp size={17} /><span>{t("k_buddy")}</span></Command.Item>
          <Command.Item value={t("dnd")} onSelect={run(() => { setStatus(useStore.getState().me!.status === "dnd" ? "online" : "dnd"); })}><Moon size={17} /><span>{t("dnd")}</span></Command.Item>
          {THEMES.map((x) => <Command.Item key={x.key} value={`${t("theme")} ${t(x.name)}`} onSelect={run(() => applyTheme(x.key, null, true))}><i className="sw3" style={{ background: `linear-gradient(135deg, ${x.swatch[0]} 50%, ${x.swatch[1]} 50%)` }} /><span>{t("theme")}: {t(x.name)}</span></Command.Item>)}
        </Command.Group>
      </Command.List>
    </Command>
  );
}
