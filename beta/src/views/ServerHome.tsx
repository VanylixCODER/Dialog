// A server's own page: what you see when you walk in. Its banner behind, its picture in the middle, who is talking right now,
// and for those who look after it the things to do first. On a phone the list of channels carries this on top (ServerList.tsx).
import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { ArrowRight, Hash, ImageIcon, LayoutList, Podcast, Settings as Cog, Shield, UserPlus, Volume2 } from "lucide-react";
import { loadServers, useStore } from "../lib/store";
import { go } from "../lib/router";
import { plural, useT, type Key } from "../lib/i18n";
import { can, lastOf, runs, hue } from "../lib/servers";
import { Avatar, Empty } from "../ui/ui";
import { OPEN } from "../ui/Glide";
import { SkPage } from "../ui/Skeleton";
import { openDialog } from "./Dialogs";
import { Adult, Banner, joinVoice } from "./ServerList";

const rise = (i: number) => ({ initial: { opacity: 0, y: 22 }, animate: { opacity: 1, y: 0 }, transition: { ...OPEN, delay: 0.03 + i * 0.035 } });
export function ServerHome({ id }: { id: string }) {
  const t = useT(), s = useStore((x) => x.servers.find((y) => y.id === id)), [late, setLate] = useState(false);
  // Just joined: the list is on its way.
  useEffect(() => { if (s) return; loadServers(); const i = setTimeout(() => setLate(true), 4000); return () => clearTimeout(i); }, [!s]);
  if (!s) return late ? <Empty icon={<Hash size={26} />} title={t("nothing_found")}><button type="button" className="btn" onClick={() => go("/app", { replace: true })}>{t("back")}</button></Empty> : <SkPage />;
  const last = lastOf(s), live = s.channels.filter((c) => c.voice && c.people.length), sets: [Key, typeof Cog, boolean, () => void][] = [
    ["sv_do_look", ImageIcon, can(s, "manage"), () => openDialog({ kind: "svset", id, tab: "general" })], ["sv_do_ch", LayoutList, can(s, "channels"), () => openDialog({ kind: "svset", id, tab: "channels" })],
    ["sv_do_roles", Shield, can(s, "roles"), () => openDialog({ kind: "svset", id, tab: "roles" })], ["sv_do_people", UserPlus, can(s, "invite"), () => openDialog({ kind: "svinvite", id })]];
  return (
    <section className="page panel sv-home" data-banner={s.banner || undefined}>
      <div className="sv-hero" style={{ "--h": hue(s.name) } as React.CSSProperties}>{s.banner && <Banner id={s.id} />}</div>
      <div className="sv-hi">
        <motion.span className="sv-face" initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={OPEN}><Avatar server={s.id} name={s.name} size={116} /></motion.span>
        <motion.h1 {...rise(1)}>{t("sv_welcome", { name: s.name })}{s.nsfw && <Adult />}</motion.h1>
        {s.about && <motion.p {...rise(2)}>{s.about}</motion.p>}
        <motion.p className="sv-count" {...rise(3)}><span>{plural(s.members, "members_one", "members_few", "members_many")}</span><span><i className="st in" data-st="online" />{t("online_n", { n: s.online || 1 })}</span></motion.p>
        <motion.div className="row" {...rise(4)}>{last && <button type="button" className="btn primary" onClick={() => go(last.link)}>{t("sv_go_on", { name: last.name })}<ArrowRight size={17} /></button>}{can(s, "invite") && <button type="button" className="btn" onClick={() => openDialog({ kind: "svinvite", id })}><UserPlus size={17} />{t("sv_invite")}</button>}{runs(s) && <button type="button" className="btn" onClick={() => openDialog({ kind: "svset", id })}><Cog size={17} />{t("sv_settings")}</button>}</motion.div>
        {live.length > 0 && <motion.div className="sv-live" {...rise(5)}><h4>{t("sv_live")}</h4>{live.map((c) => { const Icon = c.stage ? Podcast : Volume2; return <button key={c.id} type="button" disabled={!c.join} onClick={() => joinVoice(s, c)}><Icon size={18} /><b>{c.name}</b><span className="sv-faces">{c.people.slice(0, 5).map((p) => <Avatar key={p.login} login={p.login} name={p.name} size={28} />)}</span><small>{c.people.length}</small></button>; })}</motion.div>}
        {s.owner && s.members < 3 && <motion.div className="sv-todo" {...rise(6)}><h4>{t("sv_do")}</h4><div>{sets.filter((x) => x[2]).map(([k, Icon, , run]) => <button key={k} type="button" onClick={run}><Icon size={20} /><b>{t(k)}</b><small>{t((k + "_d") as Key)}</small></button>)}</div></motion.div>}
      </div>
    </section>
  );
}
