// Buddy: Ctrl+B calls him, he answers questions from a fixed list (the help page's own: public/help.json
// and public/locales/help/), and he can be thrown. How he falls and searches: public/js/buddy.js.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, ArrowUpRight, X } from "lucide-react";
import { look, search, throwable, type Answers } from "../../../public/js/buddy.js";
import { getLang, useT, type Key } from "../lib/i18n";
import { getRoute, go, useRoute } from "../lib/router";
import { motionOff, zoom } from "../lib/theme";
import { ui } from "../lib/sound";
import { useCall } from "../call/state";
import { cx, IconBtn } from "../ui/ui";
import { sendBuddyAway, useBuddy } from "./buddy-open";

type Help = { q: Answers; none: string; show: string };
const files = new Map<string, Promise<Help>>(), links: { p?: Promise<Record<string, string>> } = {};
const json = (u: string) => fetch(u).then((r) => { if (!r.ok) throw new Error(u); return r.json(); });
const helpFor = (l: string): Promise<Help> => { let p = files.get(l); if (!p) { p = json(`/locales/help/${l}.json`).catch((e) => { files.delete(l); if (l === "en") throw e; return helpFor("en"); }); files.set(l, p!); } return p!; };
const linksOf = () => (links.p ||= json("/help.json").then((g: Record<string, [string, string][]>) => Object.fromEntries(Object.values(g).flat())).catch((e) => { links.p = undefined; throw e; }));

// What he offers first depends on where you are.
function first(view: string, calling: boolean) {
  if (calling) return ["screen", "mic", "connect", "old"];
  if (view === "settings") return ["theme", "notif", "password", "old"];
  if (view === "chat") return ["edit", "files", "secret", "call"];
  return ["friends", "group", "call", "notif"];
}
// He stands on what is at the bottom of the screen: the message box, the row of buttons.
function floor(x: number) {
  const z = zoom(), H = innerHeight / z; let y = H - 6;
  for (const e of document.querySelectorAll(".comp-box, .dock")) { const r = e.getBoundingClientRect(); if (r.height && x > r.left / z && x < r.right / z && r.top / z > H * 0.45) y = Math.min(y, r.top / z + 3); }
  return y;
}

export function Buddy() {
  const t = useT(), lang = getLang(), r = useRoute(), calling = useCall((s) => s.phase !== "idle"), talk = useBuddy((s) => s.talk);
  const [help, setHelp] = useState<Help | null>(null), [to, setTo] = useState<Record<string, string>>({}), [q, setQ] = useState(""), [id, setId] = useState(""), [word, setWord] = useState(0), [bad, setBad] = useState(false);
  const me = useRef<HTMLButtonElement>(null), box = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null), body = useRef<ReturnType<typeof throwable> | null>(null);

  useEffect(() => { let on = true; setBad(false); Promise.all([helpFor(lang), linksOf()]).then(([h, l]) => { if (on) { setHelp(h); setTo(l); } }, () => on && setBad(true)); return () => { on = false; }; }, [lang]);

  // His window follows him, and stays on the screen.
  const follow = () => {
    const b = box.current, s = body.current?.at, m = me.current; if (!b || !s || !m) return;
    const z = zoom(), W = innerWidth / z, H = innerHeight / z, w = b.offsetWidth, h = b.offsetHeight, size = m.offsetWidth, mid = s.x + size / 2;
    const above = s.y - h - 12 > 8, x = Math.max(8, Math.min(W - w - 8, mid - w * 0.72)), y = above ? s.y - h - 12 : Math.max(8, Math.min(H - h - 8, s.y - h * 0.4)), side = above ? x : mid > W / 2 ? s.x - w - 12 : s.x + size + 12;
    b.dataset.at = above ? "top" : "side"; b.style.transform = `translate(${Math.max(8, Math.min(W - w - 8, side))}px, ${y}px)`; b.style.setProperty("--tail", Math.max(18, Math.min(w - 18, mid - x)) + "px");
  };
  useEffect(() => {
    const el = me.current!; let said = 0, i = 0, thrown = false;
    const say = (n: number) => { if (performance.now() - said < 700) return; said = performance.now(); setWord(n); clearTimeout(i); i = window.setTimeout(() => setWord(0), 1300); };
    const th = body.current = throwable(el, {
      still: motionOff(), zoom, room: () => ({ w: innerWidth / zoom(), h: innerHeight / zoom(), floor }), onMove: follow,
      onTap: () => { useBuddy.setState((s) => ({ talk: !s.talk })); th.hop(); }, onHold: (held) => { if (!held) { thrown = true; if (Math.hypot(th.at.vx, th.at.vy) > 1100) say(1); } }, onHit: (v) => { if (v > 1000 && thrown) { ui("off"); say(Math.random() < 0.5 ? 2 : 3); } else if (v > 300) ui("tab"); },
    });
    const start = () => { const z = zoom(); th.place(innerWidth / z - el.offsetWidth - Math.min(60, innerWidth / z * 0.06), motionOff() ? 0 : innerHeight / z * 0.35); }; start();
    // What he stands on may have moved: another chat, a taller message box, a resized window.
    const again = setInterval(() => { const s = th.at, f = floor(s.x + el.offsetWidth / 2) - el.offsetWidth; if (Math.abs(f - s.y) > 1 || s.x + el.offsetWidth > innerWidth / zoom()) th.wake(); }, 400);
    const eyes = (e: PointerEvent) => { if (!motionOff()) look(el, e.clientX, e.clientY); }; addEventListener("pointermove", eyes);
    return () => { th.stop(); clearInterval(again); clearTimeout(i); removeEventListener("pointermove", eyes); body.current = null; };
  }, []);
  useEffect(follow);
  useEffect(() => { if (!talk) return; ui("open"); const before = document.activeElement as HTMLElement | null, el = box.current; if (matchMedia("(hover: hover)").matches) input.current?.focus({ preventScroll: true }); return () => { if (el?.contains(document.activeElement) || document.activeElement === document.body) { const sheet = [...document.querySelectorAll<HTMLElement>(".sheet")].at(-1); (sheet && !sheet.contains(before) ? sheet : before)?.focus?.({ preventScroll: true }); } }; }, [talk]);

  const close = () => useBuddy.setState({ talk: false }), typed = q.trim(), found = help && typed ? search(help.q, typed).slice(0, 4) : [], list = typed ? found : first(r.view, calling), hit = help?.q[id];
  const show = () => { const l = to[id]; if (!l.startsWith("/app")) return void window.open(l, "_blank", "noopener"); if (matchMedia("(max-width: 760px)").matches) close(); if (getRoute().view !== "settings" || !l.includes("settings")) go(l); else go(l, { replace: true }); };
  return createPortal(
    <>
      <button ref={me} type="button" className="buddy" data-up={word || undefined} aria-label="Buddy" aria-expanded={talk} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); useBuddy.setState({ talk: !talk }); body.current?.hop(); } else if (e.key === "Escape") sendBuddyAway(); }}><img src="/src/site/buddy.webp" alt="" draggable={false} /><i /><i /><i /></button>
      {(talk || word > 0) && <div ref={box} className={cx("buddy-say", word > 0 && "short")} role="dialog" aria-label="Buddy" onKeyDown={(e) => { if (e.key !== "Escape") return; e.stopPropagation(); if (id) setId(""); else if (q) setQ(""); else close(); }}>
        {word > 0 && <b>{t(("buddy_w" + word) as Key)}</b>}
        <div hidden={word > 0}>
          <header>{hit ? <button type="button" onClick={() => { setId(""); input.current?.focus(); }}><ArrowLeft size={15} />{t("buddy_back")}</button> : <b>{t("buddy_hi")}</b>}<IconBtn label={t("close")} tip={false} className="small" onClick={sendBuddyAway}><X size={15} /></IconBtn></header>
          <input ref={input} hidden={!!hit} value={q} maxLength={120} placeholder={t("buddy_ph")} aria-label={t("buddy_ph")} autoComplete="off" onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && found[0]) setId(found[0]); }} />
          {hit ? <section aria-live="polite"><h3>{hit.q}</h3><p>{hit.a}</p>{to[id] && <button type="button" className="btn small primary" onClick={show}>{help!.show}</button>}</section>
            : bad ? <p>{t("e_network")}</p> : help && (list.length ? <ul>{list.map((k) => <li key={k}><button type="button" onClick={() => setId(k)}>{help.q[k].q}</button></li>)}</ul> : <p role="status">{help.none}</p>)}
          <a href={"/help" + (id ? "#" + id : "")} target="_blank" rel="noopener">{t("buddy_more")}<ArrowUpRight size={14} /></a>
        </div>
      </div>}
    </>, document.body);
}
