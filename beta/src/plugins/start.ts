// Starts the plugins of whoever is signed in, a moment after the app is up. Always loaded, so it does as little as it can.
// Two ways back in if a plugin breaks the app: Ctrl+Alt+Shift+P (or ?noplugins=1) turns all of them off, and after two starts
// that ended within seconds they stay off by themselves.
import { NATIVE } from "../lib/api";
import { on, toast, useStore } from "../lib/store";
import { go } from "../lib/router";
import { t } from "../lib/i18n";
import { anyFor, useInstalled, wipeData } from "./store";

export const canInstall = NATIVE;
const TRY = "dialog_plugins_try";
export const engine = () => import("./engine");
export function setMaster(v: boolean) { if (v) localStorage.removeItem("dialog_plugins_off"); else localStorage.setItem("dialog_plugins_off", "1"); localStorage.removeItem(TRY); useInstalled.setState({ master: v }); if (!v && !useInstalled.getState().ready) return; void engine().then((e) => (v ? e.startAll() : e.stopAll())); }
if (/[?&]noplugins=1/.test(location.search)) { localStorage.setItem("dialog_plugins_off", "1"); useInstalled.setState({ master: false }); }

let who = "";
useStore.subscribe((s) => {
  const l = s.phase === "ready" ? s.me!.login : ""; if (l === who) return; const was = who; who = l;
  if (!l) { if (was) { void wipeData(was).catch(() => {}); if (useInstalled.getState().ready) void engine().then((e) => e.leave()); } return; }
  if (!anyFor(l)) return;
  const n = Number(localStorage.getItem(TRY)) || 0; if (n >= 2) { localStorage.setItem("dialog_plugins_off", "1"); localStorage.removeItem(TRY); useInstalled.setState({ master: false }); toast({ kind: "error", title: t("pl_safe"), body: t("pl_safe_d"), action: { label: t("plugins"), run: () => go("/app/plugins/installed") } }, 12000); }
  localStorage.setItem(TRY, String(n + 1)); setTimeout(() => localStorage.removeItem(TRY), 9000);
  setTimeout(() => { if (who === l) void engine().then((e) => e.begin(l)).catch(() => {}); }, 300);
});
addEventListener("keydown", (e) => { if (e.ctrlKey && e.altKey && e.shiftKey && e.code === "KeyP") { e.preventDefault(); e.stopImmediatePropagation(); if (useInstalled.getState().master) { setMaster(false); toast({ kind: "info", title: t("pl_all_off") }); } } }, true);
on("plugin-state", () => { if (useInstalled.getState().ready) void engine().then((e) => e.check()); });
