// Links that play right in the chat: Spotify, YouTube and YouTube Music. A link becomes a key ("sp:track:…", "yt:v:…",
// "yt:l:…"); the server says what it is called (outside.js), and the player is loaded only when somebody presses play.
import { create } from "zustand";
export type Embed = { key: string; at?: number };
const SP = /^\/(?:intl-[\w-]+\/)?(?:embed\/)?(track|album|playlist|episode|show|artist)\/([A-Za-z0-9]{22})\/?$/, LIST = /^(?:PL|OL|RD|UU|FL|LL|VL)[\w-]{8,64}$/, VID = /^[\w-]{11}$/;
const secs = (v: string | null) => { const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(v || ""); return m ? +(m[1] || 0) * 3600 + +(m[2] || 0) * 60 + +(m[3] || 0) : 0; };
export function embedOf(url: string): Embed | null {
  let u: URL; try { u = new URL(url); } catch { return null; } const h = u.hostname.replace(/^(www|m)\./, ""), p = u.pathname;
  if (h === "open.spotify.com") { const m = SP.exec(p); return m && { key: `sp:${m[1]}:${m[2]}` }; }
  if (h === "spotify.link") { const m = /^\/([A-Za-z0-9]{6,20})\/?$/.exec(p); return m && { key: "sl:" + m[1] }; }
  if (!["youtube.com", "music.youtube.com", "youtu.be", "youtube-nocookie.com"].includes(h)) return null;
  const v = h === "youtu.be" ? p.slice(1, 12) : /^\/(?:shorts|live|embed|v)\/([\w-]{11})/.exec(p)?.[1] || (p === "/watch" ? u.searchParams.get("v") || "" : ""), l = u.searchParams.get("list") || "";
  if (VID.test(v)) { const at = secs(u.searchParams.get("t") || u.searchParams.get("start")); return { key: "yt:v:" + v, ...(at && { at }) }; }
  return p === "/playlist" && LIST.test(l) ? { key: "yt:l:" + l } : null;
}
// YouTube's own player without cookies until it plays ("nocookie"); Spotify's in its dark look.
export function playerOf(key: string, at = 0) {
  const [k, a, b] = key.split(":");
  if (k === "sp") return `https://open.spotify.com/embed/${a}/${b}?theme=0`;
  const q = "autoplay=1&playsinline=1&rel=0&iv_load_policy=3"; return a === "l" ? `https://www.youtube-nocookie.com/embed/videoseries?list=${b}&${q}` : `https://www.youtube-nocookie.com/embed/${b}?${q}${at ? "&start=" + at : ""}`;
}
// One at a time: starting the next one closes the last.
export const usePlay = create<{ on: string }>(() => ({ on: "" }));
