// The little window Android keeps on screen when you leave the app during a call. It shows the call and nothing else: somebody's
// screen, or the picture of whoever speaks, or faces. No buttons: the window only knows Android's own (MainActivity.kt).
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";
import { MicOff, PhoneOff } from "lucide-react";
import { useStore } from "../lib/store";
import { useT } from "../lib/i18n";
import { dur } from "../lib/format";
import { camOf, level, screenTrackOf } from "../call/engine";
import { useCall } from "../call/state";
import { Avatar, cx, useTick } from "../ui/ui";

export const usePip = create<{ on: boolean }>(() => ({ on: false }));
(window as any).__dialogPip = (on: boolean) => { usePip.setState({ on: !!on }); document.body.toggleAttribute("data-pip", !!on); };
// The window takes the shape of what it shows (Android app from 1.9).
if (window.Android?.callShape) {
  let was = ""; const tell = () => {
    const s = useCall.getState(); if (s.phase === "idle") { was = ""; return; }
    const scr = s.peers.map((p) => p.screen && screenTrackOf(p.login)).find(Boolean), v = (scr || s.peers.map((p) => camOf(p.login)).find(Boolean) || null) as MediaStreamTrack | null, x = v?.getSettings(), [w, h] = x?.width && x.height ? [x.width, x.height] : scr ? [16, 9] : [3, 4], k = (w / h).toFixed(2);
    if (k !== was) { was = k; window.Android!.callShape!(w, h); }
  };
  useCall.subscribe(tell); setInterval(tell, 3000);   // a phone that is turned changes its picture without a word
}
export function MiniCall() { const on = usePip((s) => s.on); return on ? createPortal(<Mini />, document.body) : null; }

function Film({ track, mirror, whole }: { track: MediaStreamTrack; mirror?: boolean; whole?: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => { const v = ref.current!; v.srcObject = new MediaStream([track]); void v.play().catch(() => {}); return () => { v.srcObject = null; }; }, [track]);
  return <video ref={ref} autoPlay playsInline muted data-mirror={mirror || undefined} data-whole={whole || undefined} />;
}
function Mini() {
  const t = useT(), s = useCall(), me = useStore((x) => x.me!), [talk, setTalk] = useState(""), quiet = useRef(0), peers = s.peers;
  // Whoever speaks stays in the picture for a moment after the last word, so it doesn't jump at every breath.
  useEffect(() => { const i = setInterval(() => { const l = peers.map((p) => ({ l: p.login, v: p.mic ? level(p.login) : 0 })).sort((a, b) => b.v - a.v)[0]; if (l && l.v > 0.12) { quiet.current = 0; setTalk(l.l); } else if (++quiet.current > 6) setTalk(""); }, 250); return () => clearInterval(i); }, [peers]);
  const last = useRef(""); if (talk) last.current = talk; useTick(1000, s.phase === "active");
  const screen = peers.find((p) => p.screen && screenTrackOf(p.login)), cams = peers.filter((p) => camOf(p.login)), main = screen || cams.find((p) => p.login === last.current) || cams[0], track = screen ? screenTrackOf(screen.login) : main ? camOf(main.login) : null, own = s.cam ? camOf(me.login) : null;
  const faces = (s.kind === "dm" || peers.length < 2 ? peers.slice(0, 1) : [...peers].sort((a, b) => Number(b.login === last.current) - Number(a.login === last.current)).slice(0, 4).sort((a, b) => peers.indexOf(a) - peers.indexOf(b))), rest = peers.length - faces.length;
  if (s.phase === "idle") return <div className="pip"><span className="pip-end"><PhoneOff /></span><b>{t("call_over")}</b></div>;
  const time = s.phase === "joining" ? t("connecting") : !s.answeredAt ? t(s.kind === "dm" ? "calling" : "call_alone") : peers.length && !peers.some((p) => p.conn === "connected") ? t("connecting") : dur((Date.now() - s.answeredAt) / 1000);
  return (
    <div className={cx("pip", !!track && "film")}>
      {track ? <Film key={track.id} track={track} whole={!!screen} /> : <div className="pip-faces" data-n={faces.length || 1}>{faces.length ? faces.map((p) => <span key={p.login} data-talk={talk === p.login || undefined}><Avatar login={p.login} name={p.name} size={96} /></span>) : <span><Avatar login={s.kind === "dm" ? useStore.getState().chats.find((c) => c.room === s.room)?.login : undefined} group={s.kind === "group" ? s.room.slice(5) : undefined} name={s.title} size={96} /></span>}</div>}
      {own && <i className="pip-me"><Film track={own} mirror /></i>}
      <footer><b>{track && main ? main.name : s.kind === "dm" || faces.length !== 1 ? s.title : faces[0].name}{!track && rest > 0 && ` +${rest}`}</b><small>{!s.mic && <MicOff aria-label={t("mic_off")} />}{time}</small></footer>
    </div>
  );
}
