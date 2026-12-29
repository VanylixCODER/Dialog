// A song, playlist, podcast or video in a chat. Until somebody presses play it is a picture and a title from our server.
import { useEffect, useRef, useState } from "react";
import { ExternalLink, Play, X } from "lucide-react";
import { api } from "../lib/api";
import { playerOf, usePlay, type Embed } from "../lib/embed";
import { useT, type Key } from "../lib/i18n";

export type Info = { key?: string; title?: string; by?: string; pic?: string };
const asked = new Map<string, Promise<Info>>();
export const aboutEmbed = (key: string) => { let p = asked.get(key); if (!p) asked.set(key, (p = api<Info>("/api/v2/embed?key=" + encodeURIComponent(key)).catch(() => { asked.delete(key); return {}; }))); return p; };
const KIND: Record<string, Key> = { track: "em_track", album: "em_album", playlist: "em_list", episode: "em_episode", show: "em_show", artist: "em_artist", v: "em_video", l: "em_list" };

export function EmbedCard({ e, i, url, id }: { e: Embed; i: Info; url: string; id: number }) {
  const t = useT(), me = id + " " + url, on = usePlay((s) => s.on === me), key = i.key || e.key, [k, kind] = key.split(":"), music = url.includes("music.youtube.com"), site = k === "sp" ? "Spotify" : music ? "YouTube Music" : "YouTube";
  const frame = useRef<HTMLIFrameElement>(null), [bad, setBad] = useState(false);
  useEffect(() => () => { if (usePlay.getState().on === me) usePlay.setState({ on: "" }); }, [me]);
  // Spotify's player waits for a second press unless it is told to start.
  useEffect(() => {
    if (!on || k !== "sp") return; let done = false;
    const f = (x: MessageEvent) => { if (done || x.origin !== "https://open.spotify.com" || x.source !== frame.current?.contentWindow || x.data?.type !== "ready") return; done = true; frame.current?.contentWindow?.postMessage({ command: "load_complete_ack" }, "https://open.spotify.com"); frame.current?.contentWindow?.postMessage({ command: "toggle" }, "https://open.spotify.com"); };
    addEventListener("message", f); return () => removeEventListener("message", f);
  }, [on, k]);
  const tall = k === "sp" ? (kind === "track" ? 152 : kind === "episode" ? 232 : 352) : 0;
  return (
    <div className="embed" data-site={k === "sp" ? "sp" : "yt"} data-kind={kind} data-on={on || undefined}>
      {on ? <iframe ref={frame} src={playerOf(key, e.at)} title={i.title} style={tall ? { height: tall } : undefined} allow="autoplay; encrypted-media; fullscreen; picture-in-picture; clipboard-write" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
        : <button type="button" className="embed-pic" aria-label={`${t("em_play")}: ${i.title}`} onClick={() => usePlay.setState({ on: me })}>{i.pic && !bad && <img src={i.pic} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setBad(true)} />}<i><Play size={22} fill="currentColor" /></i></button>}
      <span className="embed-text"><small>{t(KIND[kind])} · {site}</small><b dir="auto">{i.title}</b>{i.by && <span dir="auto">{i.by}</span>}</span>
      <span className="embed-do">{on && <button type="button" className="ib" aria-label={t("em_close")} data-tip={t("em_close")} onClick={() => usePlay.setState({ on: "" })}><X size={18} /></button>}<a className="ib" href={url} target="_blank" rel="noopener noreferrer" aria-label={t("em_open", { name: site })} data-tip={t("em_open", { name: site })}><ExternalLink size={18} /></a></span>
    </div>
  );
}
