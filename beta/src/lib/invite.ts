// /login?invite=<code> is where the invite page and the apps send somebody. The code waits here
// until they are signed in, then we ask before joining.
import { api } from "./api";
import { t } from "./i18n";
import { openLink } from "./router";
import { fail, toast, useStore } from "./store";
import { confirm } from "../ui/ui";

const KEY = "dialog_inv", u = new URL(location.href), code = u.searchParams.get("invite");   // same key as the old design
if (code) { sessionStorage.setItem(KEY, code); u.searchParams.delete("invite"); history.replaceState(history.state, "", u.pathname + u.search); }

async function use() {
  const c = sessionStorage.getItem(KEY); if (!c) return; sessionStorage.removeItem(KEY);
  try {
    const d = await api<{ ok: boolean; group: { id: number | string; name: string } }>("/api/invite/" + encodeURIComponent(c)); if (!d.ok) return toast({ kind: "error", title: t("inv_bad") });
    const st = useStore.getState(); if (!st.chats.some((x) => x.id === String(d.group.id)) && !st.servers.some((x) => "s" + x.id === d.group.id) && !(await confirm(t("inv_q", { name: d.group.name }), t("join"), false))) return;
    const r = await api<{ ok: boolean; group?: number; link?: string }>("/api/groups/redeem", { code: c }); if (r.ok) void openLink(r.link || "/go/g/" + r.group); else toast({ kind: "error", title: t("inv_bad") });
  } catch (e) { fail(e); }
}
useStore.subscribe((s, o) => { if (s.phase === "ready" && o.phase !== "ready") void use(); });

// Once, for people who knew the old design.
const known = !!localStorage.getItem("dialog_accounts") && !localStorage.getItem("dialog_met_new"); localStorage.setItem("dialog_met_new", "1");
if (known) { const off = useStore.subscribe((s) => { if (s.phase !== "ready") return; off(); setTimeout(() => toast({ kind: "info", title: t("new_here"), body: t("new_here_d"), action: { label: t("settings"), run: () => void openLink("/app/settings/general") } }, 12000), 1500); }); }
