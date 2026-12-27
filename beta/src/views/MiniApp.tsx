// A bot's mini app: its maker's web page in a window over the chat. The page talks to us through
// public/js/dialog-web-app.js: it gets the person's name and username and the theme's colours, and can
// close itself, open a link, or send a text to the bot.
import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { send, useStore } from "../lib/store";
import { go } from "../lib/router";
import { android } from "../lib/native";
import { t as t0, useT } from "../lib/i18n";
import { confirm, Sheet, Spinner } from "../ui/ui";

type App = { url: string; name: string; login: string };
const useApp = create<{ app: App | null; keep: App | null }>(() => ({ app: null, keep: null }));
const shut = () => useApp.setState({ app: null });
const okKey = () => "dialog_miniapps_" + useStore.getState().me!.login;
export async function openMiniApp(app: App, mine?: boolean) {
  // In the Android app a page inside ours could call the app's own functions, so it opens in the browser.
  if (android) { window.open(app.url, "_blank", "noopener"); return; }
  let ok: string[] = []; try { ok = JSON.parse(localStorage.getItem(okKey()) || "[]"); } catch { /* asked again */ }
  if (!mine && !ok.includes(app.login)) { if (!(await confirm(t0("mapp_ask", { name: app.name }), t0("open"), false))) return; localStorage.setItem(okKey(), JSON.stringify([...ok, app.login])); }
  useApp.setState({ app, keep: app });
}
function colours() {
  const cs = getComputedStyle(document.body), v = (n: string) => cs.getPropertyValue(n).trim();
  return { bg_color: v("--bg-1"), text_color: v("--text-strong"), hint_color: v("--text-dim"), button_color: v("--accent-400"), button_text_color: v("--on-accent"), link_color: v("--accent-400") };
}
export function MiniApp() { const { app, keep } = useApp(); return <Sheet open={!!app} onClose={shut} title={keep?.name || ""} className="mapp">{keep && <Frame app={keep} />}</Sheet>; }
function Frame({ app }: { app: App }) {
  const t = useT(), ref = useRef<HTMLIFrameElement>(null), [busy, setBusy] = useState(true);
  const site = new URL(app.url).origin, ours = site === location.origin;   // our own example runs without our rights
  const hello = () => { const me = useStore.getState().me!; ref.current?.contentWindow?.postMessage({ __dialogapp: 1, type: "init", user: { login: me.login, name: me.name }, theme: colours() }, ours ? "*" : site); };
  useEffect(() => {
    const f = (e: MessageEvent) => {
      const d = e.data; if (!d || d.__dialogapp !== 1 || !ref.current || e.source !== ref.current.contentWindow) return;
      if (d.type === "requestInit") hello();
      else if (d.type === "close") shut();
      else if (d.type === "sendData") { const text = String(d.data ?? "").trim().slice(0, 4000); shut(); if (text) { send("@dm:" + [useStore.getState().me!.login, app.login].sort().join("~"), { text }); go("/app/dm/" + app.login); } }
      else if (d.type === "openLink" && /^https?:\/\//i.test(d.url)) window.open(d.url, "_blank", "noopener");
    };
    addEventListener("message", f); return () => removeEventListener("message", f);
  }, [app]);
  return <>{busy && <span className="mapp-wait"><Spinner /></span>}<iframe ref={ref} src={app.url} title={t("mapp")} onLoad={() => { setBusy(false); hello(); }} referrerPolicy="no-referrer" allow="clipboard-write; fullscreen; autoplay" sandbox={"allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals" + (ours ? "" : " allow-same-origin")} /></>;
}
