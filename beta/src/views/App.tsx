import { lazy, Suspense, useEffect, useState } from "react";
import { MiniApp } from "./MiniApp";
import { AnimatePresence } from "framer-motion";
import { MessageCircle, WifiOff } from "lucide-react";
import { act, boot, leaveRoom, maybeRead, openPath, useStore } from "../lib/store";
import { go, useRoute, useUnder } from "../lib/router";
import { t as t0, useT } from "../lib/i18n";
import { bindTo, shareKeys } from "../lib/binds";
import { KEY_NAME } from "./Keys";
import { api } from "../lib/api";
import { Confirm, cx, Empty, MenuHost, Sheet, usePhone, useWin } from "../ui/ui";
import { SkApp, SkPage } from "../ui/Skeleton";
import { Toasts } from "../bencho/Toasts";
import { Auth } from "./Auth";
import { Dock, Sidebar, sorted } from "./Sidebar";
import { ChatView } from "./Chat";
import { CallBar, CallPanel, CallWindow, DropZones, Incoming, useCallMode } from "./CallPanel";
import { useSide } from "../call/state";
import { Grip, useWidth } from "./Grip";
import { usePalette } from "./palette-open";
import { useBuddy } from "./buddy-open";
import { Dialogs } from "./Dialogs";
import { Lightbox } from "./Lightbox";
import { OnceViewer } from "./Once";
import { MiniCall } from "./MiniCall";
import { useStudio } from "../edit/open";
import { Viewer } from "./Viewer";
import { UpdateAsk } from "./Update";
import { ActAsk } from "./Activity";
import { AddTorrent } from "./AddTorrent";
import { publishKey } from "../lib/e2e";
import { PlugLayer } from "../plugins/Slot";

// The chat screen comes first; the rest is fetched right after, before anyone clicks.
const parts = { People: () => import("./People"), Alerts: () => import("./Alerts"), Downloads: () => import("./Downloads"), Settings: () => import("./Settings"), Palette: () => import("./Palette"), Buddy: () => import("./Buddy"), Admin: () => import("./Admin"), Plugins: () => import("./Plugins"), Home: () => import("./ServerHome") };
const Plugins = lazy(() => parts.Plugins().then((m) => ({ default: m.Plugins }))), ServerHome = lazy(() => parts.Home().then((m) => ({ default: m.ServerHome }))), People = lazy(() => parts.People().then((m) => ({ default: m.People }))), Alerts = lazy(() => parts.Alerts().then((m) => ({ default: m.Alerts }))), Downloads = lazy(() => parts.Downloads().then((m) => ({ default: m.Downloads }))), Settings = lazy(() => parts.Settings().then((m) => ({ default: m.Settings }))), SettingsWindow = lazy(() => parts.Settings().then((m) => ({ default: m.SettingsWindow }))), Buddy = lazy(() => parts.Buddy().then((m) => ({ default: m.Buddy }))), Admin = lazy(() => parts.Admin().then((m) => ({ default: m.Admin }))), Palette = lazy(() => parts.Palette().then((m) => ({ default: m.Palette })));
setTimeout(() => { for (const [k, f] of Object.entries(parts)) if (k !== "Admin" && k !== "Buddy" && k !== "Plugins") void f().catch(() => {}); void parts.Palette().then(() => usePalette.setState({ used: true })).catch(() => {}); }, 1200);   // mounted ahead, so Ctrl+K takes the very first keystroke

export function App() {
  const phase = useStore((s) => s.phase), r = useRoute(), t = useT(), phone = usePhone();
  useEffect(() => {
    if (phase === "ready" && r.view === "auth") go(r.next || "/app", { replace: true });
    if (phase === "ready" && r.view === "lost") go("/app", { replace: true });
  }, [phase, r]);
  return (
    <>
      {phase === "auth" ? <Auth /> : phase === "ready" ? <Shell /> : phase === "down" ? <div className="splash"><img src="/src/lil_dialog.webp" alt="Dialog" width={72} height={72} /><p>{t("e_network")}</p></div> : <SkApp phone={phone} />}
      <Toasts /><MenuHost /><Confirm />
    </>
  );
}

// Loaded with the first picture that is edited, and then kept for the closing animation.
const Studio = lazy(() => import("../edit/Studio").then((m) => ({ default: m.Studio })));
function useUsed() { const on = useStudio((s) => !!s.job), [used, set] = useState(on); useEffect(() => { if (on) set(true); }, [on]); return used; }
function Shell() {
  const now = useRoute(), below = useUnder(), t = useT(), phone = usePhone(), over = !phone && now.view === "settings", r = over ? below : now, live = useStore((s) => s.live), was = useStore((s) => s.everLive || s.stale), pal = usePalette((s) => s.used), buddy = useBuddy((s) => s.here), studio = useUsed(), mode = useCallMode(), win = useWin(), [side, setSide] = useWidth("side", Math.min(372, Math.max(290, win.w * 0.26)), 250, Math.min(520, win.w * 0.4)), [call, setCall] = useWidth("call", Math.min(460, win.w * 0.27), 330, Math.max(330, win.w - side - 380)), [tall, setTall] = useWidth("calltop", Math.min(400, win.h * 0.42), 230, Math.max(230, win.h - 320)), at = useSide((s) => s.at), dock = mode === "dock", top = dock && at === "top";
  const key = r.view === "chat" ? r.key : "", path = r.view === "chat" ? r.path : "";
  useEffect(() => { if (path) void openPath(path, key); else leaveRoom(); }, [path, key]);
  // This device's public key, once per visit: without it nobody could switch encryption on with this person.
  useEffect(() => { const i = setTimeout(() => void publishKey().catch(() => {}), 2500); return () => clearTimeout(i); }, []);
  useEffect(() => { if (!over) maybeRead(); }, [over]);   // messages that came while settings covered the chat
  useEffect(() => {
    const step = (n: number) => { const l = sorted(useStore.getState().chats), at = l.findIndex((c) => location.pathname.startsWith(c.link)), c = l[at < 0 ? 0 : (at + n + l.length) % l.length]; if (c) go(c.link); };
    bindTo("settings", () => go("/app/settings")); bindTo("next", () => step(1), { when: () => !document.querySelector(".scrim") }); bindTo("prev", () => step(-1), { when: () => !document.querySelector(".scrim") }); shareKeys((a) => t0(KEY_NAME[a]));
  }, []);
  const main = r.view === "chat" ? <ChatView key={r.key} link={r.key} wantCall={r.call} /> : r.view === "server" ? (phone ? null : <ServerHome key={r.id} id={r.id} />) : r.view === "people" ? <People tab={r.tab} /> : r.view === "alerts" ? <Alerts /> : r.view === "downloads" ? <Downloads /> : r.view === "plugins" ? <Plugins tab={r.tab} /> : r.view === "settings" ? <Settings tab={r.tab} /> : r.view === "admin" ? <Admin tab={r.tab} /> : null;
  // On a phone the list and the open screen are two layers; on a wide window they sit side by side.
  return (
    <div className={cx("app", phone && "phone")} data-view={r.view} data-call={mode || undefined} data-at={dock ? at : undefined} data-under={(top && r.view === "chat") || undefined} style={{ "--side": side + "px", "--call": call + "px", "--tall": tall + "px" } as React.CSSProperties}>
      <AnimatePresence>{phone && (mode === "mini" || mode === "window") && <CallBar />}</AnimatePresence>
      <Offline show={!live} soon={was} />
      {(!phone || r.view === "home" || r.view === "server") && <Sidebar />}
      {!phone && <Grip col={1} w={side} set={setSide} />}
      {(mode === "dock" || mode === "full") && <CallPanel mode={mode} />}{dock && (top ? <Grip col="2 / 5" side="top" w={tall} set={setTall} /> : <Grip col={at === "right" ? 4 : 2} side={at} w={call} set={setCall} />)}<CallWindow /><DropZones />
      {(!phone || main) && <main className="main" key={phone ? (r.view === "chat" ? key : r.view) : "main"}><Suspense fallback={<SkPage />}>{main || <Blank />}</Suspense></main>}
      {phone && r.view !== "chat" && !(r.view === "settings" && r.tab) && <Dock />}
      <Incoming />{!phone && <Suspense fallback={null}><SettingsWindow open={over} tab={now.view === "settings" ? now.tab : ""} /></Suspense>}<Suspense fallback={null}>{pal && <Palette />}</Suspense><Suspense fallback={null}>{buddy && <Buddy />}</Suspense><Dialogs /><Lightbox /><OnceViewer /><MiniCall /><Suspense fallback={null}>{studio && <Studio />}</Suspense><Viewer /><Warning /><UpdateAsk /><ActAsk /><AddTorrent /><MiniApp /><PlugLayer />
      <span className="sr" aria-live="polite">{was && !live ? t("offline_banner") : ""}</span>
    </div>
  );
}
function Blank() {
  const t = useT(), any = useStore((s) => s.chats.length > 0), k = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘K" : "Ctrl K", [a, b] = t("empty_sub").split("{k}");
  return <Empty icon={<MessageCircle size={28} />} title={any ? t("empty_title") : t("no_chats")} sub={any ? <>{a}<kbd>{k}</kbd>{b}</> : t("no_chats_sub")}>{!any && <button type="button" className="btn primary" onClick={() => go("/app/people")}>{t("find_people")}</button>}</Empty>;
}
// The strip at the very top while there is no connection. A blink of a second or two isn't worth moving everything.
function Offline({ show, soon }: { show: boolean; soon: boolean }) {
  const t = useT(), [on, setOn] = useState(false);
  useEffect(() => { if (!show) return setOn(false); const i = setTimeout(() => setOn(true), soon ? 1200 : 4000); return () => clearTimeout(i); }, [show, soon]);
  return on ? <div className="offline"><WifiOff size={14} /><b>{t("offl")}</b><span>{t("offl_wait")}</span></div> : null;
}
// Moderator warnings must be acknowledged, as in the classic app.
function Warning() {
  const w = useStore((s) => s.warnings[0]), t = useT(), ok = async () => { if (await act(api(`/api/warnings/${w.id}/ack`, {}))) void boot(); };
  return <Sheet open={!!w} onClose={() => {}} title={t("warning_title")}><p className="pre">{w?.text}</p><div className="row end"><button type="button" data-autofocus className="btn primary" onClick={ok}>{t("understood")}</button></div></Sheet>;
}
